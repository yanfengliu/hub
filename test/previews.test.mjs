import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { fit, generatePreviews } from '../bin/previews.mjs';
import { formats } from '../src/media.mjs';

// These tests exercise storage and scheduling. The injected renderer only needs
// JPEG envelope bytes. The optional command exercises the actual browser codecs.
const jpeg = Buffer.from('ffd8ffe000040001ffd9', 'hex');
const noBrowser = () => assert.fail('No decoder should be needed');

function fixture(t) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'hub-previews-')));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  const media = join(home, 'media'), previews = join(home, 'previews');
  mkdirSync(media);
  function asset(ext, value = ext) {
    const data = Buffer.from(value);
    const id = createHash('sha256').update(data).digest('hex') + '.' + ext;
    writeFileSync(join(media, id), data);
    return { id, type: formats[ext], bytes: data.length };
  }
  return { home, media, previews, asset };
}

test('fits a complete frame within 256 by 156, without cropping or upscaling', () => {
  assert.deepEqual(fit(2560, 1440), [256, 144]);
  assert.deepEqual(fit(5120, 2560), [256, 128]);
  assert.deepEqual(fit(1920, 1350), [222, 156]);
  assert.deepEqual(fit(512, 1024), [78, 156]);
  assert.deepEqual(fit(1, 640), [1, 156]);
  assert.deepEqual(fit(32, 16), [32, 16]);
  for (const size of [[0, 20], [NaN, 20], [10000, 10000]]) assert.throws(() => fit(...size));
});

test('empty libraries and text entries need neither a cache nor a browser', async t => {
  const { home, previews } = fixture(t);
  const report = await generatePreviews(home, [{ id: 1 }], noBrowser);
  assert.deepEqual(report, { created: 0, reused: 0, duplicates: 0, errors: [] });
  assert(!existsSync(previews));
});

test('renders each distinct side once in a single serial session and reuses immutable JPEGs', async t => {
  const { home, media, previews, asset } = fixture(t);
  const a = asset('png'), b = asset('jpg'), c = asset('webm'), d = asset('mp4');
  const entries = [
    { id: 1, study: { after: a, before: b } },
    { id: 2, study: { after: b } },
    { id: 3, study: { after: c, before: d } },
  ];
  const seen = [];
  let starts = 0, closes = 0, busy = false;
  const report = await generatePreviews(home, entries, async () => {
    starts++;
    return {
      async render(path, type) {
        assert(!busy);
        busy = true;
        await setImmediate();
        seen.push([path, type]);
        busy = false;
        return jpeg;
      },
      close() { closes++; },
    };
  });
  assert.deepEqual(report, { created: 4, reused: 0, duplicates: 1, errors: [] });
  assert.deepEqual([starts, closes], [1, 1]);
  const unique = [a, b, c, d];
  assert.deepEqual(seen, unique.map(x => [join(media, x.id), x.type]));
  assert.deepEqual(readdirSync(previews).sort(), unique.map(x => x.id + '.jpg').sort());
  for (const x of unique) assert.deepEqual(readFileSync(join(previews, x.id + '.jpg')), jpeg);
  assert.equal(readFileSync(join(media, b.id), 'utf8'), 'jpg');
  const retry = await generatePreviews(home, entries, noBrowser);
  assert.deepEqual(retry, { created: 0, reused: 4, duplicates: 1, errors: [] });
});

test('bad paths, changed originals, decoder errors and broken output do not block later entries', async t => {
  const { home, previews, media, asset } = fixture(t);
  const changed = asset('png'), undecodable = asset('webp'), broken = asset('webm'), ok = asset('jpg');
  writeFileSync(join(media, changed.id), 'bad'); // Same byte count, different hash.
  const entries = [
    { id: 1, study: { after: { ...ok, id: '../' + ok.id }, before: changed } },
    { id: 2, study: { after: undecodable, before: broken } },
    { id: 3, study: { after: { ...ok, type: 'text/html' } } },
    { id: 4, study: { after: ok } },
  ];
  let closed = false;
  const report = await generatePreviews(home, entries, async () => ({
    render(path, type) {
      if (type === 'image/webp') throw new Error('private path ' + path);
      return type === 'video/webm' ? jpeg.subarray(0, -1) : jpeg;
    },
    close() { closed = true; },
  }));
  assert(closed);
  assert.equal(report.created, 1);
  assert.deepEqual(report.errors.map(x => [x.entryId, x.side]), [
    [1, 'after'], [1, 'before'], [2, 'after'], [2, 'before'], [3, 'after'],
  ]);
  assert(!JSON.stringify(report).includes('private path'));
  assert.deepEqual(readdirSync(previews), [ok.id + '.jpg']);
});

test('a completed concurrent preview wins and no partial file remains', async t => {
  const { home, previews, asset } = fixture(t);
  const after = asset('png'), winner = Buffer.from('ffd8ffe000040002ffd9', 'hex');
  const target = join(previews, after.id + '.jpg');
  const report = await generatePreviews(home, [{ id: 9, study: { after } }], async () => ({
    render() { writeFileSync(target, winner, { flag: 'wx' }); return jpeg; },
    close() {},
  }));
  assert.deepEqual(report, { created: 0, reused: 1, duplicates: 0, errors: [] });
  assert.deepEqual(readdirSync(previews), [after.id + '.jpg']);
  assert.deepEqual(readFileSync(target), winner);
});

test('never follows a preview folder junction', async t => {
  const { home, previews, asset } = fixture(t);
  const after = asset('png'), entries = [{ id: 8, study: { after } }];
  const elsewhere = join(home, 'other');
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, previews, 'junction');
  assert.equal((await generatePreviews(home, entries, noBrowser)).errors.length, 1);
  assert.deepEqual(readdirSync(elsewhere), []);
});

test('rejects a redirected media folder even with a matching filename and hash', async t => {
  const { home, media, asset } = fixture(t);
  const after = asset('png'), redirected = join(home, 'other');
  renameSync(media, redirected);
  symlinkSync(redirected, media, 'junction');
  const result = await generatePreviews(home, [{ id: 6, study: { after } }], noBrowser);
  assert.equal(result.errors.length, 1);
  assert.equal(result.created, 0);
});

test('a broken cache entry is reported and left untouched', async t => {
  const { home, previews, asset } = fixture(t);
  const after = asset('png'), entries = [{ id: 8, study: { after } }];
  mkdirSync(previews);
  const target = join(previews, after.id + '.jpg');
  writeFileSync(target, 'invalid');
  assert.equal((await generatePreviews(home, entries, noBrowser)).errors.length, 1);
  assert.equal(readFileSync(target, 'utf8'), 'invalid');
});
