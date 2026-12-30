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
    const out = openSync(scratch, 'wx', 0o600);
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
