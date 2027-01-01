import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import { directory, ReviewError, stageStudy } from './media.mjs';
import { order, retire, visualWindow } from './retention.mjs';
import {
  ackSchema, commentSchema, idSchema, inboxSchema, progressSchema, projectSchema, resolutionSchema,
} from './schema.mjs';

export { ReviewError };
export const defaultHome = () => resolve(process.env.HUB_HOME || fileURLToPath(new URL('../.hub/', import.meta.url)));
const setup = `
  CREATE TABLE IF NOT EXISTS project (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, root TEXT NOT NULL UNIQUE, url TEXT, repo TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS entry (
    id INTEGER PRIMARY KEY, project TEXT NOT NULL REFERENCES project(id),
    token TEXT NOT NULL, stream TEXT NOT NULL, created TEXT NOT NULL,
    imported INTEGER NOT NULL, observed TEXT, record TEXT NOT NULL,
    UNIQUE(project,token)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS entries_by_project ON entry(project,stream,id);
  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY, entryId INTEGER NOT NULL REFERENCES entry(id),
    body TEXT NOT NULL, created TEXT NOT NULL, side TEXT,
    x REAL, y REAL, seconds REAL,
    state TEXT NOT NULL DEFAULT 'open', note TEXT, seen TEXT, resolved TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS by_entry ON feedback(entryId,id);
  PRAGMA user_version=1;
`;

function check(schema, input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0].path.join('.');
    throw new ReviewError(field ? 'Invalid value for ' + field + '.' : 'Invalid request.');
  }
  return parsed.data;
}

function contains(root, path) {
  const part = relative(root, path);
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}
const overlaps = (a, b) => contains(a, b) || contains(b, a);

function entry(row, outside) {
  const { record, imported, ...header } = row;
  const result = { ...header, imported: Boolean(imported), ...JSON.parse(record) };
  if (outside.has(row.id)) {
    if (outside.get(row.id)) result.feedbackOnly = true;
    else {
      delete result.study;
      result.visualRetired = true;
    }
  }
  return result;
}

function publicProject(row) {
  return { id: row.id, name: row.name, url: row.url, repo: row.repo };
}

const recordFields = 'id,project,created,imported,observed,record';
const feedbackFields = `f.*,e.project,e.stream,e.token AS key,
  json_extract(e.record,'$.title') AS title, json_extract(e.record,'$.revision') AS revision,
  json_extract(e.record,'$.study.camera') AS camera, json_extract(e.record,'$.study.frame') AS frame,
  json_extract(e.record,'$.study.beforeRevision') AS beforeRevision,
  json_extract(e.record,'$.study.seed') AS seed,
  json_extract(e.record,'$.study.after.id') AS afterAsset,
  json_extract(e.record,'$.study.before.id') AS beforeAsset`;

export class Library {
  #db;
  #home;

  constructor(home = defaultHome()) {
    this.#home = resolve(home);
    mkdirSync(this.#home, { recursive: true, mode: 0o700 });
    this.#home = directory(this.#home);
    this.#db = new DatabaseSync(join(this.#home, 'reviews.sqlite'), { timeout: 8000, enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA busy_timeout=8000; PRAGMA journal_mode=WAL; PRAGMA trusted_schema=OFF;');
      const { user_version: version } = this.#db.prepare('PRAGMA user_version').get();
      if (version > 1) throw new ReviewError('Update Hub to open this library.');
      if (version === 0) this.#write(() => this.#db.exec(setup));
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close() { this.#db.close(); }

  #write(action, onFailure) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      try { onFailure?.(); } finally { this.#db.exec('ROLLBACK'); }
      throw error;
    }
  }

  #project(id) {
    const row = this.#db.prepare('SELECT * FROM project WHERE id=?').get(check(idSchema, id));
    if (!row) throw new ReviewError('Unknown project. Register it in Hub first.');
    return row;
  }

  register(options) {
    const project = check(projectSchema, options);
    return this.#write(() => this.#register(project, directory(project.root)));
  }

  onboard(folder) {
    const base = directory(folder);
    return this.#write(() => {
      const existing = this.#db.prepare('SELECT * FROM project WHERE root=?').get(base);
      if (existing) return publicProject(existing);
      const name = basename(base).replace(/[-_]+/g, ' ').trim();
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (!idSchema.safeParse(id).success) throw new ReviewError('Use register with an explicit project ID.');
      return this.#register(check(projectSchema, { id, name, root: base }), base);
    });
  }

  #register({ id, name, url, repo }, base) {
    const prior = this.#db.prepare('SELECT id,root FROM project').all();
    if (overlaps(base, this.#home)) throw new ReviewError('Keep the project separate from the review library.');
    if (prior.some(p => p.id === id ? p.root !== base : overlaps(p.root, base))) {
      throw new ReviewError('The project or its folder is already assigned.');
    }
    this.#db.prepare(`INSERT INTO project(id,name,root,url,repo) VALUES(?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,url=coalesce(excluded.url,project.url),
      repo=coalesce(excluded.repo,project.repo)`).run(id, name, base, url ?? null, repo ?? null);
    return publicProject(this.#project(id));
  }

  submit(project, input) {
    return this.#record(project, input);
  }

  // Explicit local imports may read a gallery outside the project. This route
  // is private to the command line. It never grants the agent another root.
  import(project, input, root, observedAt) {
    const observed = observedAt ? new Date(observedAt).toISOString() : null;
    return this.#record(project, input, { root: directory(root), observed });
  }

  #record(project, input, snapshot) {
    const registration = this.#project(project);
    const { study, ...info } = check(progressSchema, input);
    const media = stageStudy(this.#home, snapshot?.root ?? registration.root, study);
    try {
      const record = JSON.stringify({ ...info, study: media.saved });
      const receipt = this.#write(() => {
        const existing = this.#db.prepare('SELECT id,record FROM entry WHERE project=? AND token=?').get(project, info.key);
        if (existing) {
          if (record !== existing.record) throw new ReviewError('Key already used for another update. Choose a new key.');
          return { entryId: existing.id, duplicate: true };
        }
        media.publish();
        const now = new Date().toISOString();
        const result = this.#db.prepare(`INSERT INTO entry(project,token,stream,created,imported,observed,record)
          VALUES(?,?,?,?,?,?,?)`).run(project, info.key, info.stream, now, snapshot ? 1 : 0, snapshot?.observed ?? null, record);
        return { entryId: result.lastInsertRowid, duplicate: false };
      }, media.undo);
      if (study) {
        try {
          const report = this.retention(project, { apply: true });
          if (report.skipped) receipt.cleanupPending = true;
        } catch {
          // Ingestion is already durable. Do not invite a duplicate submission.
          receipt.cleanupPending = true;
        }
      }
      return receipt;
    } finally {
      media.discard();
    }
  }

  retention(project, { apply = false } = {}) {
    this.#project(project);
    return this.#write(() => retire(this.#db, this.#home, project, apply === true));
  }

  #entry(project, id) {
    const row = this.#db.prepare('SELECT ' + recordFields + ' FROM entry WHERE project=? AND id=?').get(project, id);
    if (!row) throw new ReviewError('Update not found in this project.');
    return entry(row, visualWindow(this.#db, project).outside);
  }

  summary(project) {
    const info = publicProject(this.#project(project));
    const { outside } = visualWindow(this.#db, project);
    const streams = this.#db.prepare(`SELECT ${recordFields} FROM (
      SELECT *, row_number() OVER(PARTITION BY stream ORDER BY ${order}) AS r FROM entry WHERE project=?
    ) WHERE r=1 ORDER BY ${order}`).all(project).map(row => entry(row, outside));
    const { count } = this.#db.prepare(`SELECT count(*) AS count FROM feedback f JOIN entry e ON f.entryId=e.id
      WHERE e.project=? AND f.state='open'`).get(project);
    return { project: info, streams, unread: count };
  }

  // Thumbnails are a disposable local cache. A library copied without it
  // continues to serve every original and retain all its feedback.
  #previews() {
    const dir = join(this.#home, 'previews');
    try {
      if (relative(dir, directory(dir))) return new Set();
      return new Set(readdirSync(dir, { withFileTypes: true })
        .filter(f => f.isFile() && f.name.endsWith('.jpg'))
        .map(f => f.name.slice(0, -4)));
    } catch {
      return new Set();
    }
  }

  desk({ previews = false } = {}) {
    this.#db.exec('BEGIN');
    try {
      const projects = this.#db.prepare('SELECT id,name,url,repo FROM project ORDER BY rowid').all();
      const { outside } = visualWindow(this.#db);
      const entries = this.#db.prepare('SELECT ' + recordFields + ' FROM entry ORDER BY ' + order).all().map(row => entry(row, outside));
      const feedback = this.#db.prepare('SELECT f.*,e.project,e.stream FROM feedback f JOIN entry e ON f.entryId=e.id ORDER BY f.id DESC').all();
      if (previews) {
        const available = this.#previews();
        for (const item of entries) for (const side of ['before', 'after']) {
          const frame = item.study?.[side];
          if (frame && available.has(frame.id)) frame.preview = true;
        }
      }
      const version = createHash('sha256').update(JSON.stringify([projects, entries, feedback])).digest('hex');
      return { projects, entries, feedback, version };
    } finally {
      this.#db.exec('COMMIT');
    }
  }

  media(project, id, side, preview = false) {
    if (!['before', 'after'].includes(side)) throw new ReviewError('Unknown side.');
    const asset = this.#entry(project, id).study?.[side];
    if (!asset || !/^[a-f0-9]{64}\.(png|jpg|webp|webm|mp4)$/.test(asset.id)) throw new ReviewError('Unknown media.');
    if (preview) {
      const path = join(this.#home, 'previews', asset.id + '.jpg');
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.size < 6 || stat.size > 256 * 1024 || relative(path, realpathSync.native(path))) return;
      return { id: asset.id, type: 'image/jpeg', path, bytes: stat.size };
    }
    return { ...asset, path: join(this.#home, 'media', asset.id) };
  }

  comment(project, input) {
    const { entryId, body, side, x, y, seconds } = check(commentSchema, input);
    return this.#write(() => {
      const item = this.#entry(project, entryId);
      if (item.visualRetired) throw new ReviewError('This visual update has retired. Select a current study.');
      const media = item.study?.[side];
      if (side && !media) throw new ReviewError('Select a frame from this update.');
      if (seconds != null && !media?.type.startsWith('video/')) throw new ReviewError('Time only applies to a clip.');
      const result = this.#db.prepare(`INSERT INTO feedback(entryId,body,created,side,x,y,seconds)
        VALUES(?,?,?,?,?,?,?)`).run(entryId, body, new Date().toISOString(), side ?? null, x ?? null, y ?? null, seconds ?? null);
      return this.#feedback(project, result.lastInsertRowid);
    });
  }

  #feedback(project, id) {
    const row = this.#db.prepare(`SELECT ${feedbackFields} FROM feedback f
      JOIN entry e ON f.entryId=e.id WHERE e.project=? AND f.id=?`).get(project, id);
    if (!row) throw new ReviewError('Feedback not found in this project.');
    return { ...row };
  }

  feedback(project, filter = {}) {
    this.#project(project);
    const { stream, state, afterId, limit } = check(inboxSchema, filter);
    const where = ['e.project=?', 'f.id>?'];
    const args = [project, afterId ?? 0];
    if (stream) { where.push('e.stream=?'); args.push(stream); }
    if (!state) where.push("f.state<>'resolved'");
    else if (state !== 'all') { where.push('f.state=?'); args.push(state); }
    const count = limit ?? 50;
    const rows = this.#db.prepare(`SELECT ${feedbackFields} FROM feedback f JOIN entry e ON f.entryId=e.id
      WHERE ${where.join(' AND ')} ORDER BY f.id ASC LIMIT ?`).all(...args, count + 1);
    return { items: rows.slice(0, count).map(row => ({ ...row })), more: rows.length > count };
  }

  acknowledge(project, input) {
    const { id, note } = check(ackSchema, input);
    return this.#write(() => {
      const item = this.#feedback(project, id);
      if (item.state === 'resolved') throw new ReviewError('The reviewer already resolved this note.');
      this.#db.prepare(`UPDATE feedback SET state='seen',seen=coalesce(seen,?),note=coalesce(?,note)
        WHERE id=?`).run(new Date().toISOString(), note ?? null, id);
      return this.#feedback(project, id);
    });
  }

  resolve(project, input) {
    const { id, resolved } = check(resolutionSchema, input);
    return this.#write(() => {
      this.#feedback(project, id);
      this.#db.prepare(`UPDATE feedback SET state=?,resolved=? WHERE id=?`).run(
        resolved ? 'resolved' : 'open', resolved ? new Date().toISOString() : null, id);
      return this.#feedback(project, id);
    });
  }
}
