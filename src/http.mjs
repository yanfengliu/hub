import { createServer } from 'node:http';
import { createReadStream, readFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Library, ReviewError } from './store.mjs';

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/hub.css', ['hub.css', 'text/css']],
  ['/desk.js', ['desk.js', 'text/javascript']],
  ['/review.js', ['review.js', 'text/javascript']],
  ['/media.js', ['media.js', 'text/javascript']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
]);

function send(response, status, body, type = 'application/json') {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  response.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Content-Length': raw.length });
  response.end(raw);
}

async function read(request) {
  const buffers = [];
  let size = 0;
  for await (const bytes of request) {
    size += bytes.length;
    if (size > 16384) throw new ReviewError('Comment too long.');
    buffers.push(bytes);
  }
  try { return JSON.parse(Buffer.concat(buffers).toString()); }
  catch { throw new ReviewError('Expected a JSON object.'); }
}

function interval(header, bytes) {
  if (!header) return { start: 0, end: bytes - 1 };
  const parts = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!parts || !(parts[1] || parts[2])) return null;
  const from = parts[1] ? Number(parts[1]) : Math.max(0, bytes - Number(parts[2]));
  const to = parts[1] && parts[2] ? Math.min(bytes - 1, Number(parts[2])) : bytes - 1;
  return from <= to ? { start: from, end: to } : null;
}

async function stream(req, res, asset) {
  const range = interval(req.headers.range, asset.bytes);
  res.setHeader('Accept-Ranges', 'bytes');
  if (!range) {
    res.writeHead(416, { 'Content-Range': 'bytes */' + asset.bytes });
    res.end();
    return;
  }
  const { start, end } = range;
  if (req.headers.range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + asset.bytes);
  res.writeHead(req.headers.range ? 206 : 200, {
    'Cache-Control': 'private, max-age=86400, immutable',
    'Content-Type': asset.type,
    'Content-Length': end - start + 1,
  });
  if (req.method === 'HEAD') res.end();
  else await pipeline(createReadStream(asset.path, range), res);
}

function respond(lib, req, res) {
  const host = '127.0.0.1:' + req.socket.localPort;
  const origin = 'http://' + host;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'");
  const { headers, method, url } = req;
  if (headers.host !== host || (headers.origin && headers.origin !== origin)) return send(res, 403, { error: 'Local access only.' });
  const path = url.split('?')[0];
  if (method === 'POST') {
    if (headers.origin !== origin || headers['x-hub'] !== '1' || headers['content-type'] !== 'application/json') {
      return send(res, 403, { error: 'Use the local reviewer.' });
    }
    const write = /^\/api\/([a-z0-9-]{1,63})\/(feedback|resolve)$/.exec(path);
    if (write) return read(req).then(body => {
      const [, project, route] = write;
      const data = route === 'resolve' ? lib.resolve(project, body) : lib.comment(project, body);
      send(res, 200, data);
    });
  } else if (method === 'GET' || method === 'HEAD') {
    if (files.has(path)) {
      const [name, type] = files.get(path);
      return send(res, 200, readFileSync(new URL('../web/' + name, import.meta.url)), type);
    }
    if (path === '/api/desk') {
      if (headers['x-hub'] !== '1') return send(res, 403, { error: 'Use the local reviewer.' });
      const data = lib.desk({ previews: true });
      const tag = '"' + data.version + '"';
      res.setHeader('ETag', tag);
      if (headers['if-none-match'] === tag) {
        res.writeHead(304);
        res.end();
        return;
      }
      return send(res, 200, data);
    }
    const frame = /^\/(media|preview)\/([a-z0-9-]{1,63})\/(\d+)\/(before|after)\/([a-f0-9]{64}\.\w+)$/.exec(path);
    if (frame) {
      const [, kind, project, id, side, key] = frame;
      const asset = lib.media(project, Number(id), side, kind === 'preview');
      if (asset?.id === key) return stream(req, res, asset);
    }
  }
  send(res, 404, { error: 'Not found.' });
}

// No route can register a project, submit a file, start a process or forward
// a request. A project can publish only via its local CLI or stdio transport.
export async function start({ home, port = 0 } = {}) {
  const lib = new Library(home);
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    try { await respond(lib, req, res); }
    catch (error) {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (error instanceof ReviewError) return send(res, 400, { error: error.message });
      send(res, 500, { error: 'Could not load the review. Check the local library.' });
    }
  });
  try {
    await new Promise((done, fail) => {
      server.once('error', fail);
      server.listen(port, '127.0.0.1', () => { server.off('error', fail); done(); });
    });
  } catch (error) {
    lib.close();
    throw error;
  }
  let closing;
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    close() {
      return closing ??= new Promise(done => {
        server.close(() => { lib.close(); done(); });
        server.closeAllConnections();
      });
    },
  };
}
