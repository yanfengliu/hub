import {
  closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, renameSync,
  realpathSync, statSync, unlinkSync, writeSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export class ReviewError extends Error {}

export function directory(path) {
  try {
    if (isAbsolute(path) && statSync(path).isDirectory()) return realpathSync.native(path);
  } catch {
    // Filesystem errors include the local path. Keep them inside this process.
  }
  throw new ReviewError('Choose an existing absolute folder.');
}

export const formats = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm',
};

function format(head) {
  if (head.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (head.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg';
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (head.toString('latin1', 4, 8) === 'ftyp') return 'mp4';
  if (head.subarray(0, 4).toString('hex') === '1a45dfa3') return 'webm';
  throw new ReviewError('Unsupported evidence format.');
}

function complete(ok) {
  if (!ok) throw new ReviewError('Incomplete or malformed evidence. Retry after the capture finishes.');
}

function png(read, size) {
  const head = read(8, 16);
  complete(head.readUInt32BE() === 13 && head.toString('latin1', 4, 8) === 'IHDR' &&
    head.readUInt32BE(8) && head.readUInt32BE(12));
  let data = false;
  for (let at = 33; at < size;) {
    const header = read(at, 8), length = header.readUInt32BE(), type = header.toString('latin1', 4);
    at += 12 + length; // length, type, payload and CRC
    if (type === 'IDAT' && length) data = true;
    if (type === 'IEND') return data && !length && at === size && read(at - 4, 4).readUInt32BE() === 0xae426082;
  }
  return false;
}

function jpg(read, size) {
  let frame = false;
  for (let at = 2; at < size;) {
    const marker = read(at, 2).readUInt16BE();
    if (marker === 0xffff) { at++; continue; }
    const length = read(at + 2, 2).readUInt16BE();
    complete(marker > 0xff00 && length >= 2);
    at += 2 + length;
    if (marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker)) {
      frame = length >= 11;
    }
    if (marker !== 0xffda) continue;
    // Search after the scan header so an EXIF thumbnail's EOI cannot pass.
    // Some cameras add metadata after the full image.
    complete(frame && length >= 8);
    const end = Buffer.from([0xff, 0xd9]);
    for (let pos = at + 1; pos < size - 1; pos += 65535) {
      if (read(pos, Math.min(65536, size - pos)).includes(end)) return true;
    }
    return false;
  }
  return false;
}

function webp(read, size) {
  complete(read(4, 4).readUInt32LE() + 8 === size);
  let image = false;
  for (let at = 12; at < size;) {
    const header = read(at, 8), type = header.toString('latin1', 0, 4), length = header.readUInt32LE(4);
    at += 8 + length + (length & 1); // RIFF chunks are word-aligned
    complete(at <= size);
    if ((type === 'VP8 ' && length > 10) || (type === 'VP8L' && length > 5) ||
      (type === 'ANMF' && length > 24)) image = true;
  }
  return image;
}

function mp4(read, size) {
  let movie = false, data = false;
  for (let at = 0; at < size;) {
    const box = read(at, 8), type = box.toString('latin1', 4), length = box.readUInt32BE();
    const bytes = length === 1 ? Number(read(at + 8, 8).readBigUInt64BE()) : length || size - at;
    const payload = bytes - (length === 1 ? 16 : 8);
    complete(payload >= 0 && at + bytes <= size);
    if (type === 'ftyp') complete(payload >= 8);
    if (type === 'moov' && payload >= 8) movie = true;
    if (type === 'mdat' && payload) data = true;
    at += bytes;
  }
  return movie && data;
}

function webm(read, size) {
  // EBML lengths use a marker bit. All remaining bits set means unknown size,
  // common for the Segment and Clusters emitted by MediaRecorder.
  function field(at, id) {
    const lead = read(at, 1)[0], count = Math.clz32(lead) - 23;
    complete(count <= (id ? 4 : 8));
    const bytes = read(at, count), marker = 0x80 >> (count - 1);
    let value = id ? lead : lead ^ marker, unknown = value === marker - 1;
    for (let i = 1; i < count; i++) {
      value = value * 256 + bytes[i];
      unknown &&= bytes[i] === 255;
    }
    return [!id && unknown ? null : value, at + count];
  }
  function* elements(at, end) {
    while (at < end) {
      const [id, offset] = field(at, true), [length, start] = field(offset, false);
      if (length === null) complete(id === 0x18538067 || id === 0x1f43b675);
      const stop = length === null ? end : start + length;
      complete(start <= stop && stop <= end);
      yield { id, start, stop };
      at = stop;
    }
  }
  let doc = false, tracks = false, data = false;
  for (const top of elements(0, size)) {
    if (top.id === 0x1a45dfa3) {
      for (const { id, start, stop } of elements(top.start, top.stop)) {
        if (id === 0x4282 && stop - start === 4) doc = read(start, 4).toString('latin1') === 'webm';
      }
    }
    if (top.id !== 0x18538067) continue;
    for (const item of elements(top.start, top.stop)) {
      if (item.id === 0x1654ae6b && item.stop > item.start) tracks = true;
      if (item.id !== 0x1f43b675) continue;
      for (const { id, start, stop } of elements(item.start, item.stop)) {
        if ((id === 0xa3 || id === 0xa0) && stop - start > 4) data = true; // SimpleBlock or BlockGroup
      }
    }
  }
  return doc && tracks && data;
}

// Check container boundaries on the immutable copy, reusing the copy buffer.
// This is not a codec check. The viewer also handles playback/decode errors.
function inspect(fd, size, ext, buffer) {
  let from = 0, to = 0, budget = 2_000_000;
  function read(at, length) {
    complete(--budget >= 0 && at >= 0 && at + length <= size && length <= buffer.length);
    if (at < from || at + length > to) {
      from = at;
      to = at;
      while (to < at + length) {
        const n = readSync(fd, buffer, to - at, Math.min(buffer.length, size - at) - (to - at), to);
        complete(n > 0);
        to += n;
      }
    }
    return buffer.subarray(at - from, at - from + length);
  }
  complete(({ png, jpg, webp, mp4, webm })[ext](read, size));
}

function openEvidence(root, file) {
  const path = resolve(root, file);
  const base = relative(root, path);
  if (!base || isAbsolute(base) || base.split(sep).includes('..')) throw new ReviewError('Outside the project folder.');
  let parent = root;
  for (const part of base.split(sep)) {
    parent = join(parent, part);
    if (lstatSync(parent).isSymbolicLink()) throw new ReviewError('Use a file without symbolic links.');
  }
  const before = statSync(path);
  if (!before.isFile() || relative(path, realpathSync.native(path)) !== '') {
    throw new ReviewError('A regular file in the project is required.');
  }
  if (!before.size || before.size > 128 * 1024 * 1024) throw new ReviewError('Evidence must be between 1 byte and 128 MiB.');
  const input = openSync(path, 'r');
  try {
    const source = fstatSync(input);
    if (source.ino !== before.ino || source.dev !== before.dev || !source.isFile() ||
        relative(path, realpathSync.native(path)) !== '') throw new ReviewError('The evidence moved. Retry.');
    return { input, path, before };
  } catch (error) {
    closeSync(input);
    throw error;
  }
}

// The temporary copy stays on the same volume as the final, immutable object.
// A publisher may overwrite the original file as soon as the submission returns.
function stage(root, file, folder, staged) {
  const { input, before, path } = openEvidence(root, file);
  const scratch = join(folder, randomUUID() + '.partial');
  try {
    const out = openSync(scratch, 'wx+', 0o600);
    let digest, ext;
    try {
      const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(Math.min(before.size, 256 * 1024));
      for (let offset = 0; offset < before.size;) {
        const count = readSync(input, buffer, 0, Math.min(before.size - offset, buffer.length), offset);
        if (!count) throw new ReviewError('The evidence changed. Retry after capture finishes.');
        const bytes = buffer.subarray(0, count);
        if (!offset) {
          ext = format(bytes);
          if (file.split('.').at(-1).toLowerCase().replace('jpeg', 'jpg') !== ext) {
            throw new ReviewError('The file extension does not match its content.');
          }
        }
        hash.update(bytes);
        for (let n = 0; n < count;) {
          const written = writeSync(out, bytes, n, count - n);
          if (written < 1) throw new ReviewError('Could not store the complete frame.');
          n += written;
        }
        offset += count;
      }
      inspect(out, before.size, ext, buffer);
      const now = statSync(path);
      if (['mtimeMs', 'size', 'ino', 'dev'].some(key => now[key] !== before[key])) {
        throw new ReviewError('The evidence changed. Retry after capture finishes.');
      }
      digest = hash.digest('hex');
    } finally {
      closeSync(out);
    }
    const id = digest + '.' + ext;
    staged.push({ scratch, target: join(folder, id) });
    return { id, bytes: before.size, type: formats[ext] };
  } catch (error) {
    if (existsSync(scratch)) unlinkSync(scratch);
    throw error;
  } finally {
    closeSync(input);
  }
}

export function stageStudy(home, root, study) {
  const folder = join(home, 'media');
  const staged = [], linked = [];
  function discard() {
    for (const entry of staged) if (existsSync(entry.scratch)) unlinkSync(entry.scratch);
  }
  try {
    let saved;
    if (study) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const { before, after, ...meta } = study;
      const current = stage(root, after, folder, staged);
      const prior = before ? stage(root, before, folder, staged) : undefined;
      if (prior && current.type.split('/')[0] !== prior.type.split('/')[0]) {
        throw new ReviewError('Compare two pictures or two clips.');
      }
      saved = { ...meta, after: current, ...(prior ? { before: prior } : {}) };
    }
    return {
      saved,
      // These run under a SQLite write transaction, including the rollback.
      publish() {
        for (const { scratch, target } of staged) {
          if (existsSync(target)) continue;
          renameSync(scratch, target);
          linked.push(target);
        }
      },
      undo() { for (const target of linked) unlinkSync(target); },
      discard,
    };
  } catch (error) {
    discard();
    if (error instanceof ReviewError) throw error;
    throw new ReviewError('Could not read this media. Check the project folder, path and available space.');
  }
}
