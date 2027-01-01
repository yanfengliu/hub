import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { start } from '../src/http.mjs';

const command = fileURLToPath(new URL('../bin/hub.mjs', import.meta.url));
const before = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const after = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII=', 'base64');
const update = {
  key: 'light-1', stream: 'lighting', title: 'Adjust lamp height', summary: 'Compare the glow.',
  actor: 'Lighting artist', status: 'review', revision: 'bead123',
};
const study = {
  before: 'local-source-b.png', after: 'local-source-a.png', beforeRevision: 'abc1234',
  camera: 'Bridge', seed: 58, frame: 9,
};

function reviewTest(name, check) {
  test(name, async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'hub-http-'));
    const home = join(cwd, 'library'), root = join(cwd, 'game');
    let server;
    try {
      mkdirSync(root);
      writeFileSync(join(root, study.before), before);
      writeFileSync(join(root, study.after), after);
      server = await start({ home, port: 0 });
      assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/);

      function publicOutput(text) {
        assert.equal(text.includes(basename(cwd)), false, 'Private workspace path in a response');
        assert.doesNotMatch(text, /local-source-|file:\/\/|\n\s+at /);
      }
      function cli(args, { input, fail = false } = {}) {
        const result = spawnSync(process.execPath, [command, ...args], {
          cwd, env: { HUB_HOME: home }, encoding: 'utf8', windowsHide: true,
          input: input ? JSON.stringify(input) : '', timeout: 15_000,
        });
        assert.ifError(result.error);
        publicOutput(result.stdout + result.stderr);
        assert.equal(result.status, fail ? 1 : 0, result.stderr);
        if (fail) {
          assert.equal(result.stdout, '');
          return result.stderr;
        }
        return JSON.parse(result.stdout);
      }

      // Use a direct loopback connection even when checking a mismatched Host.
      async function send(path, { method = 'GET', headers, body, status = 200 } = {}) {
        const req = request(server.url + path, {
          method, headers, agent: false, signal: AbortSignal.timeout(5000),
        });
        const reply = once(req, 'response');
        req.end(body);
        const [res] = await reply;
        const bytes = await buffer(res);
        assert.equal(res.statusCode, status, method + ' ' + path);
        publicOutput(JSON.stringify(res.headers));
        let data;
        if (bytes.length && res.headers['content-type']?.startsWith('application/json')) {
          publicOutput(bytes.toString());
          data = JSON.parse(bytes);
        }
        if (status >= 400 && status !== 416) assert.ok(data?.error);
        return { data, bytes, headers: res.headers };
      }
      async function desk(tag, status = 200) {
        const headers = { 'X-Hub': '1' };
        if (tag) headers['If-None-Match'] = tag;
        const result = await send('/api/desk', { headers, status });
        if (status === 304) {
          assert.equal(result.headers.etag, tag);
          assert.equal(result.bytes.length, 0);
          return;
        }
        assert.equal(result.headers.etag, '"' + result.data.version + '"');
        assert.notEqual(result.headers.etag, tag);
        return { ...result.data, tag: result.headers.etag };
      }
      const writeHeaders = { 'X-Hub': '1', Origin: server.url, 'Content-Type': 'application/json' };
      const post = async (route, value) => (await send('/api/lights/' + route, {
        method: 'POST', headers: writeHeaders, body: JSON.stringify(value),
      })).data;
      const project = cli(['register', 'lights', 'Lamp Study', 'game']);
      assert.equal(project.id, 'lights');
      assert.equal(project.name, 'Lamp Study');
      const saved = cli(['submit', 'lights', '-'], { input: { ...update, study } });
      assert.equal(saved.duplicate, false);
      await check({ cwd, root, cli, desk, send, post, writeHeaders, entryId: saved.entryId });
    } finally {
      try {
        await server?.close();
      } finally {
        rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
      }
    }
  });
}

reviewTest('onboarding reuses a folder and never reassigns another project', async ({ cwd, cli, desk }) => {
  assert.equal(cli(['onboard', 'game']).id, 'lights');
  assert.equal(cli(['onboard', 'game']).name, 'Lamp Study');
  mkdirSync(join(cwd, 'Bay_View'));
  const bay = cli(['onboard', 'Bay_View']);
  assert.equal(bay.id, 'bay-view');
  assert.deepEqual(cli(['onboard', 'Bay_View']), bay);
  mkdirSync(join(cwd, 'bay-view'));
  assert.match(cli(['onboard', 'bay-view'], { fail: true }), /already assigned/);
  assert.match(cli(['onboard', 'library'], { fail: true }), /separate/);
  assert.equal((await desk()).projects.length, 2);
});

reviewTest('an interrupted CLI import resumes once and leaves the live stream first', async ({ cwd, cli, desk, entryId }) => {
  const initial = await desk();
  assert.deepEqual(initial.projects.map(p => p.id), ['lights']);
  assert.deepEqual(initial.entries.map(e => e.id), [entryId]);
  await desk(initial.tag, 304);

  const archive = join(cwd, 'old gallery');
  mkdirSync(archive);
  const rows = [1, 2].map(i => ({
    observedAt: '2024-01-0' + i + 'T09:30:00+02:00',
    input: { ...update, key: 'old-' + i, study: { after: 'local-source-old-' + i + '.png' } },
  }));
  writeFileSync(join(cwd, 'list.json'), JSON.stringify(rows));
  writeFileSync(join(archive, rows[0].input.study.after), before);
  const args = ['import', 'lights', 'list.json'];
  assert.match(cli(args, { fail: true }), /--from/);
  await desk(initial.tag, 304);
  args.push('--from', 'old gallery');
  assert.match(cli(args, { fail: true }), /row 2/i);
  const interrupted = await desk(initial.tag);
  assert.deepEqual(interrupted.entries.map(e => e.key), ['light-1', 'old-1']);
  writeFileSync(join(archive, rows[1].input.study.after), after);
  assert.deepEqual(cli(args), { project: 'lights', added: 1, unchanged: 1 });
  const complete = await desk(interrupted.tag);
  assert.deepEqual(complete.entries.map(e => [e.key, e.imported, e.observed]), [
    ['light-1', false, null], ['old-2', true, '2024-01-02T07:30:00.000Z'], ['old-1', true, '2024-01-01T07:30:00.000Z'],
  ]);
  assert.deepEqual(cli(args), { project: 'lights', added: 0, unchanged: 2 });
  await desk(complete.tag, 304);
  assert.deepEqual(cli(['summary', 'lights']).streams, [initial.entries[0]]);
});

reviewTest('immutable media supports complete, single-byte, suffix and open-ended reads', async ({ root, desk, send }) => {
  const [entry] = (await desk()).entries;
  const path = side => '/media/lights/' + entry.id + '/' + side + '/' + entry.study[side].id;
  writeFileSync(join(root, study.after), before);
  assert.deepEqual((await send(path('before'))).bytes, before);
  const full = await send(path('after'));
  assert.equal(full.headers['content-type'], 'image/png');
  assert.equal(full.headers['accept-ranges'], 'bytes');
  assert.deepEqual(full.bytes, after);
  const n = after.length;
  const head = await send(path('after'), { method: 'HEAD' });
  assert.equal(head.headers['content-length'], String(n));
  assert.equal(head.bytes.length, 0);

  for (const [range, first, last] of [
    ['0-0', 0, 0], ['3-16', 3, 16], ['-7', n - 7, n - 1], ['12-', 12, n - 1], ['42-999', 42, n - 1],
  ]) {
    const { bytes, headers } = await send(path('after'), { headers: { Range: 'bytes=' + range }, status: 206 });
    assert.equal(headers['content-range'], 'bytes ' + first + '-' + last + '/' + n);
    assert.equal(headers['content-length'], String(last - first + 1));
    assert.deepEqual(bytes, after.subarray(first, last + 1));
  }
  for (const range of ['bytes=-0', 'bytes=8-2', 'bytes=' + n + '-', 'bytes=0-2,7-8']) {
    const { bytes, headers } = await send(path('after'), { headers: { Range: range }, status: 416 });
    assert.equal(headers['content-range'], 'bytes */' + n);
    assert.equal(bytes.length, 0);
  }
  await send(path('before').replace('/before/', '/after/'), { status: 404 });
});

reviewTest('disposable previews refresh in place without changing the original or its other side', async ({ cwd, desk, send }) => {
  const initial = await desk();
  const [entry] = initial.entries;
  const key = entry.study.after.id;
  const dir = join(cwd, 'library', 'previews');
  const path = '/preview/lights/' + entry.id + '/after/' + key;
  assert.equal(entry.study.after.preview, undefined);
  await send(path, { status: 404 });
  mkdirSync(dir);
  const jpeg = Buffer.from('ffd8ffe000040001ffd9', 'hex');
  writeFileSync(join(dir, key + '.jpg'), jpeg);
  const fresh = await desk(initial.tag);
  assert.equal(fresh.entries[0].study.after.preview, true);
  assert.equal(fresh.entries[0].study.before.preview, undefined);
  await desk(fresh.tag, 304);
  const small = await send(path);
  assert.equal(small.headers['content-type'], 'image/jpeg');
  assert.deepEqual(small.bytes, jpeg);
  assert.deepEqual((await send(path.replace('/preview/', '/media/'))).bytes, after);
  await send(path.replace('/after/', '/before/'), { status: 404 });
  writeFileSync(join(dir, key + '.jpg'), Buffer.alloc(256 * 1024 + 1));
  await send(path, { status: 404 });
  rmSync(join(dir, key + '.jpg'));
  const restored = await desk(fresh.tag);
  assert.equal(restored.tag, initial.tag);
});

reviewTest('feedback stays on the original frame through a later submission, reply and resolution',
  async ({ cwd, cli, desk, post, entryId }) => {
    const initial = await desk();
    const anchor = { entryId, body: 'Keep this reflection.', side: 'before', x: 0, y: 0.625 };
    const comment = await post('feedback', anchor);
    const opened = await desk(initial.tag);
    assert.equal(opened.feedback.length, 1);
    assert.equal(cli(['summary', 'lights']).unread, 1);
    const later = { ...update, key: 'light-2', revision: 'fed0987' };
    writeFileSync(join(cwd, 'next.json'), JSON.stringify(later));
    cli(['submit', 'lights', 'next.json']);
    const { items } = cli(['feedback', 'lights', '--stream', 'lighting', '--state', 'open']);
    assert.deepEqual(items, [comment]);
    assert.equal(comment.beforeRevision, study.beforeRevision);
    assert.equal(comment.revision, update.revision);
    assert.equal(comment.beforeAsset, initial.entries[0].study.before.id);
    assert.equal(comment.afterAsset, initial.entries[0].study.after.id);
    assert.equal(comment.camera, study.camera);
    assert.equal(comment.frame, study.frame);
    const newer = await desk(opened.tag);
    assert.equal(newer.entries[0].revision, later.revision);
    const note = 'Kept in the next pass.';
    const seen = cli(['acknowledge', 'lights', String(comment.id), '--note', note]);
    assert.equal(seen.state, 'seen');
    const replied = await desk(newer.tag);
    assert.equal(replied.feedback[0].note, note);
    const resolved = await post('resolve', { id: comment.id, resolved: true });
    assert.equal(resolved.state, 'resolved');
    const final = await desk(replied.tag);
    assert.deepEqual(final.entries, newer.entries);
    const [saved] = final.feedback;
    for (const [field, value] of Object.entries(anchor)) assert.equal(saved[field], value);
    assert.equal(saved.state, 'resolved');
    assert.equal(saved.note, note);
    assert.deepEqual(cli(['feedback', 'lights']).items, []);
    await desk(final.tag, 304);
  });

reviewTest('local review requires the matching host and headers and rejects incomplete feedback',
  async ({ desk, send, writeHeaders, entryId }) => {
    const initial = await desk();
    const host = 'localhost:' + new URL(writeHeaders.Origin).port;
    const origin = 'http://' + host;
    for (const headers of [{}, { 'X-Hub': '1', Host: host }, { 'X-Hub': '1', Origin: origin }]) {
      await send('/api/desk', { headers, status: 403 });
    }
    const body = JSON.stringify({ entryId, body: 'Check the bridge.' });
    for (const headers of [
      { ...writeHeaders, Host: host }, { ...writeHeaders, Origin: origin },
      { 'X-Hub': '1', 'Content-Type': 'application/json' },
      { Origin: writeHeaders.Origin, 'Content-Type': 'application/json' },
      { ...writeHeaders, 'Content-Type': 'text/plain' },
    ]) {
      await send('/api/lights/feedback', { method: 'POST', headers, body, status: 403 });
    }
    for (const invalid of ['{', JSON.stringify({ entryId, body: 'Pin', side: 'before', x: 0.5 })]) {
      await send('/api/lights/feedback', { method: 'POST', headers: writeHeaders, body: invalid, status: 400 });
    }
    await desk(initial.tag, 304);
  });
