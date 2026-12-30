#!/usr/bin/env node
// Explicit, offline cache fill. Only cache misses start a headless browser.
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readSync,
  realpathSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { directory, formats } from '../src/media.mjs';
import { defaultHome, Library, ReviewError } from '../src/store.mjs';

const maxPreview = 256 * 1024;
const assetName = /^([a-f0-9]{64})\.(png|jpg|webp|webm|mp4)$/;

function regular(path, max) {
  const stat = lstatSync(path);
  if (!stat.isFile() || !stat.size || stat.size > max || relative(path, realpathSync.native(path))) {
    throw new ReviewError('Expected a regular file in the library.');
  }
  return stat;
}

// Check the immutable copy, never a submitted pathname or a project folder.
function original(home, asset) {
  const path = join(home, 'media', asset.id);
  const stat = regular(path, 128 * 1024 * 1024);
  if (stat.size !== asset.bytes) throw new ReviewError('Original size changed.');
  const fd = openSync(path, 'r');
  try {
    const actual = fstatSync(fd);
    if (actual.ino !== stat.ino || actual.dev !== stat.dev) throw new ReviewError('Original moved.');
    const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(256 * 1024);
    for (let at = 0; at < stat.size;) {
      const n = readSync(fd, buffer, 0, Math.min(buffer.length, stat.size - at), at);
      if (!n) throw new ReviewError('Incomplete original.');
      hash.update(buffer.subarray(0, n));
      at += n;
    }
    if (hash.digest('hex') !== asset.id.slice(0, 64)) throw new ReviewError('Original hash changed.');
    const current = regular(path, stat.size);
    if (['ino', 'dev', 'mtimeMs', 'size'].some(key => stat[key] !== current[key])) {
      throw new ReviewError('Original changed while reading.');
    }
  } finally {
    closeSync(fd);
  }
  return path;
}

function checkJPEG(data) {
  if (!Buffer.isBuffer(data) || data.length < 6 || data.length > maxPreview ||
      data.readUIntBE(0, 3) !== 0xffd8ff || data.readUInt16BE(data.length - 2) !== 0xffd9) {
    throw new ReviewError('Invalid preview JPEG.');
  }
}

function cached(path) {
  if (!lstatSync(path, { throwIfNoEntry: false })) return false;
  regular(path, maxPreview);
  checkJPEG(readFileSync(path));
  return true;
}

// Publish complete bytes without overwriting a concurrent generator's result.
function publish(folder, target, data) {
  checkJPEG(data);
  if (relative(folder, directory(folder))) throw new ReviewError('Preview directory moved.');
  const temp = join(folder, randomUUID() + '.partial');
  const fd = openSync(temp, 'wx', 0o600);
  try {
    try { writeFileSync(fd, data); } finally { closeSync(fd); }
    try { linkSync(temp, target); }
    catch (error) {
      if (error.code === 'EEXIST' && cached(target)) return false;
      throw error;
    }
    return true;
  } finally {
    unlinkSync(temp);
  }
}

export function fit(width, height) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) || width * height > 64_000_000) {
    throw new ReviewError('Unsupported frame size.');
  }
  const scale = Math.min(1, 256 / width, 156 / height);
  return [width, height].map(n => Math.max(1, Math.round(n * scale)));
}

async function render(context, path, type) {
  // A fresh blank document releases the original, decoder and blob URL on close.
  const page = await context.newPage();
  try {
    page.setDefaultTimeout(15_000);
    await page.setContent('<input type="file">');
    const input = page.locator('input');
    await input.setInputFiles(path);
    const media = await input.evaluateHandle((field, video) => new Promise((resolve, reject) => {
      const frame = document.createElement(video ? 'video' : 'img');
      const timer = setTimeout(() => reject(new Error('Decode timeout')), 15_000);
      frame.onerror = () => { clearTimeout(timer); reject(new Error('Decode failed')); };
      frame[video ? 'onloadeddata' : 'onload'] = () => { clearTimeout(timer); resolve(frame); };
      if (video) { frame.preload = 'auto'; frame.muted = true; }
      frame.src = URL.createObjectURL(field.files[0]);
    }), type.startsWith('video/'));
    const size = await media.evaluate(el => [el.naturalWidth || el.videoWidth, el.naturalHeight || el.videoHeight]);
    const encoded = await media.evaluate((el, [width, height]) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#edede9';
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(el, 0, 0, width, height);
      return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
    }, fit(...size));
    return Buffer.from(encoded, 'base64');
  } finally {
    await page.close();
  }
}

async function openChrome() {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--hub-previews=' + process.pid] });
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    return {
      render: (path, type) => render(context, path, type),
      async close() {
        try { await context.close(); } finally { await browser.close(); }
      },
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export async function generatePreviews(home, entries, start = openChrome) {
  const root = directory(home), folder = join(root, 'previews'), seen = new Set();
  const result = { created: 0, reused: 0, duplicates: 0, errors: [] };
  let session;
  try {
    for (const entry of entries) {
      for (const side of ['after', 'before']) {
        const asset = entry.study?.[side];
        if (!asset) continue;
        const fail = (error, phase) => {
          const reason = error instanceof ReviewError ? error.message : phase;
          result.errors.push({ entryId: entry.id, side, reason });
        };
        let path, target, phase = 'Cannot access the preview cache.';
        try {
          const match = typeof asset.id === 'string' && assetName.exec(asset.id);
          if (!match || asset.type !== formats[match[2]] ||
              !Number.isSafeInteger(asset.bytes) || asset.bytes < 1 || asset.bytes > 128 * 1024 * 1024) {
            throw new ReviewError('Invalid asset record.');
          }
          if (seen.has(asset.id)) { result.duplicates++; continue; }
          seen.add(asset.id);
          mkdirSync(folder, { recursive: true, mode: 0o700 });
          if (relative(folder, directory(folder))) throw new ReviewError('Invalid preview directory.');
          target = join(folder, asset.id + '.jpg');
          if (cached(target)) { result.reused++; continue; }
          phase = 'Cannot read the original.';
          path = original(root, asset);
        } catch (error) {
          fail(error, phase);
          continue;
        }
        // Browser startup is shared. A failed launch should fail the command once.
        session ??= await start();
        try {
          phase = 'Cannot decode this asset.';
          const jpeg = await session.render(path, asset.type);
          phase = 'Cannot publish the preview.';
          if (publish(folder, target, jpeg)) result.created++;
          else result.reused++;
        } catch (error) {
          fail(error, phase);
        }
      }
    }
  } finally {
    await session?.close();
  }
  return result;
}

async function main(args) {
  if (args.length) throw new ReviewError('Usage: node bin/previews.mjs');
  const home = directory(defaultHome());
  regular(join(home, 'reviews.sqlite'), Number.MAX_SAFE_INTEGER);
  const library = new Library(home);
  let entries;
  try { entries = library.desk().entries; } finally { library.close(); }
  const report = await generatePreviews(home, entries);
  console.log(JSON.stringify(report, null, 2));
  if (report.errors.length) process.exitCode = 1;
}

if (import.meta.main) {
  try { await main(process.argv.slice(2)); }
  catch (error) {
    console.error(error instanceof ReviewError ? error.message : 'Could not generate previews. Check the library and Chrome.');
    process.exitCode = 1;
  }
}
