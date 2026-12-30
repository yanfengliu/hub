import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { Library, ReviewError } from '../src/store.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const update = {
  key: 'w1', actor: 'Lighting', stream: 'sky', title: 'Clouds at dawn', summary: 'Compare the shadows.',
  status: 'review', revision: '1234567', question: 'Keep this morning light?',
};
const pair = { after: 'a.png', before: 'b.png', beforeRevision: 'abc9876', seed: 103, camera: 'Roof', frame: 35 };

function setup(t) {
  const parent = mkdtempSync(join(tmpdir(), 'hub-case-'));
  const root = join(parent, 'play'), other = join(parent, 'other'), home = join(parent, 'library');
  for (const dir of [root, other]) mkdirSync(dir);
  const lib = new Library(home);
  t.after(() => { lib.close(); rmSync(parent, { recursive: true, force: true, maxRetries: 3 }); });
  lib.register({ id: 'a', name: 'Clouds', root });
  lib.register({ id: 'b', name: 'Lake', root: other, url: 'https://example.org/lake/' });
  writeFileSync(join(root, 'a.png'), png);
  writeFileSync(join(root, 'b.png'), png);
  return { parent, root, other, home, lib };
}

test('one immutable study survives new updates, duplicate submissions and a deleted source', t => {
  const { root, home, lib } = setup(t);
  const first = { ...update, study: pair };
  assert.deepEqual(lib.submit('a', first), { entryId: 1, duplicate: false });
  assert.deepEqual(lib.submit('a', first), { entryId: 1, duplicate: true });
  assert.equal(readdirSync(join(home, 'media')).length, 1);
  assert.throws(() => lib.submit('a', { ...first, title: 'Overwritten' }), /Key already/);
  writeFileSync(join(root, 'a.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII=', 'base64'));
  assert.throws(() => lib.submit('a', first), /Key already/);
  assert.equal(readdirSync(join(home, 'media')).length, 1);
  const one = lib.comment('a', { entryId: 1, body: 'Look here', side: 'before', x: 0, y: 0.98 });
  assert.equal(one.beforeRevision, pair.beforeRevision);
  assert.equal(one.revision, first.revision);
  assert.equal(one.camera, pair.camera);
  assert.equal(one.seed, pair.seed);
  assert.equal(one.beforeAsset, lib.media('a', 1, 'before').id);
  lib.submit('a', { ...first, key: 'w2', revision: '7654321' });
  rmSync(join(root, 'a.png'));
  assert.deepEqual(readFileSync(lib.media('a', 1, 'after').path), png);
  assert.notDeepEqual(readFileSync(lib.media('a', 2, 'after').path), png);
  assert.equal(lib.desk().entries.length, 2);
  assert.equal(lib.summary('a').streams[0].id, 2);
  assert.equal(lib.feedback('a').items[0].entryId, 1);
  assert.ok(!JSON.stringify(lib.desk()).includes('a.png'));
  assert.ok(!JSON.stringify(lib.desk()).includes(root.split('hub-case-')[1].split(/[\\/]/)[0]));
});

test('archive history can never take priority over an active stream or change the registered folder', t => {
  const { lib, other } = setup(t);
  lib.submit('a', update);
  writeFileSync(join(other, 'old.png'), png);
  const input = { ...update, key: 'archive', study: { after: 'old.png' } };
  lib.import('a', input, other, '2020-02-01T14:10:00Z');
  assert.equal(lib.desk().entries[1].observed, '2020-02-01T14:10:00.000Z');
  assert.equal(lib.summary('a').streams[0].id, 1);
  assert.throws(() => lib.submit('a', { ...input, key: 'leak' }), ReviewError);
  assert.throws(() => lib.register({ id: 'a', name: 'Moved', root: other }), ReviewError);
});

test('feedback is scoped, paginated and only closed by the reviewer', t => {
  const { lib } = setup(t);
  lib.submit('a', update);
  lib.submit('b', update);
  const id = lib.comment('a', { entryId: 1, body: 'First' }).id;
  lib.comment('a', { entryId: 1, body: 'Second' });
  assert.equal(lib.summary('a').unread, 2);
  const query = lib.feedback('a', { limit: 1 });
  assert.equal(query.items.length, 1);
  assert.ok(query.more);
  assert.equal(lib.feedback('a', { afterId: id }).items[0].body, 'Second');
  assert.equal(lib.feedback('b').items.length, 0);
  assert.throws(() => lib.acknowledge('b', { id }), ReviewError);
  assert.throws(() => lib.comment('b', { entryId: 1, body: 'Cross' }), ReviewError);
  assert.throws(() => lib.comment('a', { entryId: 1, body: 'No frame', side: 'after' }), ReviewError);
  const prior = lib.desk().version;
  const seen = lib.acknowledge('a', { id, note: 'Checking.' });
  assert.equal(seen.state, 'seen');
  assert.notEqual(lib.desk().version, prior);
  assert.equal(lib.summary('a').unread, 1);
  lib.resolve('a', { id, resolved: true });
  assert.throws(() => lib.acknowledge('a', { id }), ReviewError);
  assert.equal(lib.feedback('a').items.length, 1);
  assert.equal(lib.feedback('a', { state: 'resolved' }).items[0].note, 'Checking.');
  lib.resolve('a', { id, resolved: false });
  assert.equal(lib.summary('a').unread, 2);
});

test('rejects incomplete pairs, unrecognised files, symlink escapes and unsafe links without publishing', t => {
  const { root, other, lib, home } = setup(t);
  writeFileSync(join(other, 'hidden.png'), png);
  symlinkSync(other, join(root, 'link'), 'junction');
  writeFileSync(join(root, 'html.png'), '<html>not a picture</html>');
  for (const before of ['../other/hidden.png', 'link/hidden.png', 'a.png:stream', 'html.png',
    'missing.png', '/a.png', 'x\\a.png', 'CON.png', '.git/a.png', 'https://example.org/a.png']) {
    assert.throws(() => lib.submit('a', { ...update, study: { after: 'a.png', before } }), ReviewError);
  }
  for (const buildUrl of ['javascript:alert(1)', 'file:///a', 'https://user@example.org', 'http://example.org']) {
    assert.throws(() => lib.submit('a', { ...update, buildUrl }), ReviewError);
  }
  assert.equal(lib.desk().entries.length, 0);
  assert.equal(readdirSync(join(home, 'media')).length, 0);
});

test('concurrent writers publish one revision for one retry key', async t => {
  const { lib, home } = setup(t);
  const module = new URL('../src/store.mjs', import.meta.url).href;
  const submit = () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(`
      import { workerData, parentPort } from 'node:worker_threads';
      import { Library } from '${module}';
      const db = new Library(workerData.home);
      try { parentPort.postMessage(db.submit('a', workerData.input)); } finally { db.close(); }
    `)), { workerData: { home, input: { ...update, study: pair } } });
    let result;
    worker.on('message', msg => { result = msg; });
    worker.on('error', reject);
    worker.on('exit', code => code === 0 ? resolve(result) : reject(new Error('Worker failed')));
  });
  const receipts = await Promise.all([submit(), submit(), submit(), submit()]);
  assert.equal(receipts.filter(r => !r.duplicate).length, 1);
  assert.ok(receipts.every(r => r.entryId === 1));
  assert.equal(lib.desk().entries.length, 1);
  assert.equal(readdirSync(join(home, 'media')).length, 1);
});

test('a team may use its own capture folder but never enclose another team or the library', t => {
  const { lib, parent, root, home } = setup(t);
  const child = join(root, '.shots');
  mkdirSync(child);
  writeFileSync(join(child, 'street.png'), png);
  lib.submit('a', { ...update, study: { after: '.shots/street.png' } });
  for (const folder of [child, home, join(home, 'media'), parent]) {
    assert.throws(() => lib.register({ id: 'c', name: 'Wrong', root: folder }), ReviewError);
  }
  const base = join(parent, 'games'), nested = join(base, 'game');
  mkdirSync(nested, { recursive: true });
  lib.register({ id: 'nested', name: 'Nested', root: nested });
  assert.throws(() => lib.register({ id: 'parent', name: 'Parent', root: base }), ReviewError);
  assert.throws(() => lib.register({ id: 'a', name: 'Moved', root: nested }), ReviewError);
  assert.equal(lib.register({ id: 'a', name: 'Updated', root }).name, 'Updated');
});

test('older backfills do not displace the most recent original observation', t => {
  const { lib, root } = setup(t);
  lib.import('a', update, root, '2024-03-04T20:04:00-04:00');
  lib.import('a', { ...update, key: 'older' }, root, '2024-03-04T22:00:00Z');
  lib.import('a', { ...update, key: 'unknown' }, root);
  assert.equal(lib.summary('a').streams[0].id, 1);
  assert.deepEqual(lib.desk().entries.map(e => e.id), [1, 2, 3]);
  lib.submit('a', { ...update, key: 'live' });
  assert.deepEqual(lib.desk().entries.map(e => e.id), [4, 1, 2, 3]);
});
