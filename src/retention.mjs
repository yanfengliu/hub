import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, unlinkSync } from 'node:fs';
import { join, relative } from 'node:path';

export const order = 'imported ASC,observed DESC,id DESC';
export const visualLimit = 100;

// Use the same order as the desk, before filtering by stream or search.
// Keep immutable records for retry keys, feedback links and activity history.
export function visualWindow(db, project, collect = false) {
  const outside = new Map(), candidates = new Map(), keep = new Set();
  const rows = db.prepare(`SELECT id,project,json_extract(record,'$.study') AS study,
    EXISTS(SELECT 1 FROM feedback f WHERE f.entryId=e.id) AS annotated
    FROM entry e WHERE json_type(record,'$.study')='object'
    ${project && !collect ? 'AND project=?' : ''} ORDER BY project,${order}`);
  let last, count = 0, protectedCount = 0, current = 0;
  for (const row of rows.iterate(...(project && !collect ? [project] : []))) {
    if (row.project !== last) {
      last = row.project;
      count = 0;
    }
    const old = ++count > visualLimit;
    const selected = !project || row.project === project;
    if (selected) {
      if (old) outside.set(row.id, Boolean(row.annotated));
      else current++;
      if (old && row.annotated) protectedCount++;
    }
    if (!collect) continue;
    const study = JSON.parse(row.study);
    for (const frame of [study.before, study.after]) {
      if (!frame) continue;
      // A shared file can retire once its last live reference ages out.
      if (!old || row.annotated) keep.add(frame.id);
      else if (selected) candidates.set(frame.id, frame);
    }
  }
  for (const id of keep) candidates.delete(id);
  return { outside, candidates, current, protectedCount };
}

// Never enumerate or sweep the library. Only inspect a recorded hash and
// its derived preview. A changed file or a redirected directory stays put.
function inspect(home, frame, preview) {
  if (typeof frame.id !== 'string' || !/^[a-f0-9]{64}\.(png|jpg|webp|mp4|webm)$/.test(frame.id)) {
    throw new Error('Unexpected asset name');
  }
  const dir = join(home, preview ? 'previews' : 'media');
  const parent = lstatSync(dir, { throwIfNoEntry: false });
  if (!parent) return;
  if (!parent.isDirectory() || parent.isSymbolicLink() || relative(dir, realpathSync.native(dir))) {
    throw new Error('Unexpected folder');
  }
  const path = join(dir, frame.id + (preview ? '.jpg' : ''));
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1 || relative(path, realpathSync.native(path)) ||
      !info.size || info.size > (preview ? 256 * 1024 : 128 * 1024 * 1024)) throw new Error('Unexpected media');
  const bytes = readFileSync(path);
  if (preview) {
    if (bytes.length < 6 || bytes.readUIntBE(0, 3) !== 0xffd8ff || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) {
      throw new Error('Unexpected preview');
    }
  } else if (info.size !== frame.bytes || createHash('sha256').update(bytes).digest('hex') !== frame.id.slice(0, 64)) {
    throw new Error('Original changed');
  }
  const now = lstatSync(path);
  if (['dev', 'ino', 'size', 'mtimeMs', 'nlink'].some(k => now[k] !== info[k]) ||
      !now.isFile() || relative(path, realpathSync.native(path))) throw new Error('Asset moved');
  return { path, bytes: info.size };
}

// Called with the SQLite writer lock *after* the new entry has committed.
// A crash or busy file leaves an extra copy that a subsequent pass can retry.
export function retire(db, home, project, apply) {
  const { outside, candidates, current, protectedCount } = visualWindow(db, project, true);
  const report = { project, limit: visualLimit, current, outside: outside.size, protectedCount,
    files: 0, bytes: 0, removed: 0, removedBytes: 0, skipped: 0 };
  for (const frame of candidates.values()) {
    for (const preview of [false, true]) {
      try {
        const file = inspect(home, frame, preview);
        if (!file) continue;
        report.files++;
        report.bytes += file.bytes;
        if (apply) {
          unlinkSync(file.path);
          report.removed++;
          report.removedBytes += file.bytes;
        }
      } catch {
        report.skipped++;
      }
    }
  }
  return report;
}
