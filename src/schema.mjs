import { z } from 'zod/v4';

const words = (max) => z.string().trim().min(1).max(max)
  .refine(s => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s), 'Unexpected control character');
export const idSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
const key = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/);
const revision = z.string().regex(/^[a-f0-9]{7,64}$/i);
const number = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const position = z.number().min(0).max(1);
const url = z.string().max(2048).url().refine(value => {
  const target = new URL(value);
  if (target.username || target.password) return false;
  return target.protocol === 'https:' ||
    (target.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname));
}, 'Use HTTPS or a local HTTP address without credentials');

export const projectSchema = z.strictObject({
  id: idSchema,
  name: words(80),
  root: words(2048),
  url: url.optional(),
  repo: url.optional(),
});

const media = words(512).refine(value => {
  if (/[\\:*?"<>|\u0000-\u001f]/.test(value)) return false;
  const parts = value.split('/');
  return parts.every((p,i) => p.length && (!p.startsWith('.') || (i === 0 && p === '.shots')) && !/[. ]$/.test(p) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p)) &&
    /\.(png|jpe?g|webp|webm|mp4)$/i.test(value);
}, 'Supply a relative media path below the registered folder using forward slashes');

const study = z.strictObject({
  after: media.describe('Current PNG, JPEG, WebP, MP4 or WebM in the project folder'),
  before: media.optional().describe('Earlier frame at the same camera or matching clip'),
  beforeRevision: revision.optional(),
  beforeNote: words(800).optional(),
  camera: words(300).optional(),
  frame: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
}).refine(x => x.before || !(x.beforeRevision || x.beforeNote), 'Missing earlier view');

export const progressSchema = z.strictObject({
  key: key.describe('Stable retry key for this submission. Use a new key for a new update.'),
  stream: idSchema.describe('A short workstream identifier, reused across updates'),
  title: words(128),
  summary: words(2400),
  actor: words(72).describe('Contributor name or role'),
  status: z.enum(['working', 'review', 'blocked', 'done']),
  revision: revision.optional().describe('Commit hash for the change, if committed'),
  question: words(600).optional().describe('One decision for the reviewer'),
  stage: z.enum(['local', 'preview', 'published']).optional(),
  buildUrl: url.optional().describe('A link a reviewer can open to play this particular build'),
  study: study.optional().describe('One still, matched pair or motion study'),
});

export const inboxSchema = z.strictObject({
  stream: idSchema.optional(),
  state: z.enum(['open', 'seen', 'resolved', 'all']).optional(),
  afterId: z.number().int().nonnegative().optional(),
  limit: number.max(100).optional(),
});

export const ackSchema = z.strictObject({
  id: number,
  note: words(800).optional(),
});

// An anchor belongs to a single revision and image. Coordinates exclude the letterbox.
export const commentSchema = z.strictObject({
  entryId: number,
  body: words(2400),
  side: z.enum(['before', 'after']).optional(),
  x: position.optional(),
  y: position.optional(),
  seconds: z.number().finite().min(0).max(86400).optional(),
}).refine(input => (input.x === undefined) === (input.y === undefined) &&
  (input.side || (input.x === undefined && input.seconds === undefined)), 'Incomplete frame anchor');

export const resolutionSchema = z.strictObject({ id: number, resolved: z.boolean() });
