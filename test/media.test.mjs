import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { ReviewError, stageStudy } from '../src/media.mjs';

const hex = value => Buffer.from(value, 'hex');
const bytes = (...parts) => Buffer.concat(parts.map(part => typeof part === 'string' ? Buffer.from(part) : part));
function word(n, little = false) {
  const b = Buffer.alloc(4);
  if (little) b.writeUInt32LE(n);
  else b.writeUInt32BE(n);
  return b;
}

// Generated single-pixel images. The JPEG contains a thumbnail marker in APP1
// to distinguish it from the EOI following the actual scan.
function chunk(type, data) {
  return bytes(word(data.length), type, data, word(crc32(bytes(type, data))));
}
const pngHead = bytes(hex('89504e470d0a1a0a'), chunk('IHDR', hex('00000001000000010800000000')));
const pngEnd = chunk('IEND', Buffer.alloc(0));
const png = bytes(pngHead, chunk('IDAT', deflateSync(hex('0000'))), pngEnd);
const huffman = bytes(hex('01000000000000000000000000000000'), hex('00'));
const jpeg = bytes(hex('ffd8ffe10006ffd8ffd9ffdb004300'), Buffer.alloc(64, 1),
  hex('ffc0000b080001000101011100ffc4002600'), huffman, hex('10'), huffman,
  hex('ffda0008010100003f003fffd9'));
const webp = bytes('RIFF', word(20, true), 'WEBPVP8L', word(8, true), hex('2f00000000888808'));

// Synthetic container boundaries only. Browser tests exercise real codecs.
const box = (type, data) => bytes(word(8 + data.length), type, data);
const ftyp = box('ftyp', bytes('isom', word(0)));
const movie = box('moov', box('mvhd', word(0)));
const data = box('mdat', hex('01020304'));
const mp4 = bytes(ftyp, data, movie);
const ebml = bytes(hex('1a45dfa387428284'), 'webm');
const segment = hex('1853806701ffffffffffffff');
const tracks = hex('1654ae6b83ae8101');
const block = hex('a3858100008000');
const webm = bytes(ebml, segment, tracks, hex('1f43b67587'), block);

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'hub-media-'));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }));
  const home = join(base, 'library'), root = join(base, 'project'), folder = join(home, 'media');
  mkdirSync(root);
  writeFileSync(join(root, 'current.png'), png);
  writeFileSync(join(root, 'current.mp4'), mp4);
  function capture(ext, content, pair = false) {
    const file = 'review.' + ext;
    writeFileSync(join(root, file), content);
    const after = ['webm', 'mp4'].includes(ext) ? 'current.mp4' : 'current.png';
    return stageStudy(home, root, pair ? { after, before: file } : { after: file });
  }
  return { folder, capture };
}

test('stores complete stills and containers byte for byte, including metadata after media', t => {
  const { folder, capture } = fixture(t);
  const cases = [
    ['png', png], ['jpeg', jpeg], ['webp', webp], ['mp4', mp4], ['webm', webm],
    ['jpg', bytes(jpeg, 'metadata')],
    ['mp4', bytes(ftyp, movie, word(0), 'mdat', hex('0102'))],
    ['mp4', bytes(ftyp, word(1), 'mdat', word(0), word(300016), Buffer.alloc(300000), movie)],
    ['webm', bytes(ebml, segment, tracks, hex('1f43b675ff'), block)],
  ];
  for (const [ext, contents] of cases) {
    const staged = capture(ext, contents);
    try {
      staged.publish();
      assert.deepEqual(readFileSync(join(folder, staged.saved.after.id)), contents);
    } finally {
      staged.discard();
    }
  }
  assert.equal(readdirSync(folder).length, cases.length);
});

test('rejects cut-off headers and payloads without retaining either side of the study', t => {
  const { folder, capture } = fixture(t);
  const cases = [
    ['png', bytes(pngHead, pngEnd)], ['png', bytes(png, 'trailing')],
    ['jpg', bytes(hex('ffd8ffe10006ffd8ffd9'), hex('ffd9'))],
    ['webp', bytes('RIFF', word(22, true), 'WEBPVP8X', word(10, true), Buffer.alloc(10))],
    ['mp4', bytes(ftyp, movie)], ['mp4', bytes(ftyp, data)],
    ['mp4', bytes(ftyp, movie, word(1), 'mdat', word(0), word(8))],
    ['webm', bytes(ebml, segment, tracks)], ['webm', bytes(ebml, segment, tracks, hex('1f43b675ff'), block.subarray(0, -1))],
  ];
  for (const [ext, file] of Object.entries({ png, jpeg, webp, mp4, webm })) {
    cases.push([ext, file.subarray(0, 12)], [ext, file.subarray(0, -1)]);
  }
  for (const [ext, contents] of cases) {
    assert.throws(() => capture(ext, contents, true), error =>
      error instanceof ReviewError && /^Incomplete or malformed evidence\./.test(error.message), ext);
    assert.deepEqual(readdirSync(folder), []);
  }
});
