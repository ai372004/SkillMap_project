// The community: anyone can read the posts and comments; signed-in students
// and supervisors post projects and questions, like, comment and upload
// images and files. Writers edit their own posts; supervisors can remove any.
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import * as community from '../db/community.js';
import * as reports from '../db/reports.js';
import { isTrack } from '../content/index.js';
import { parseId } from '../utils/ids.js';
import { badRequest, forbidden, notFound } from '../utils/httpError.js';

const router = Router();

export const POST_KINDS = ['project', 'question', 'post'];
const PAGE_SIZE = 10;
const MAX_POST_FILES = 6;
const MAX_COMMENT_FILES = 2;
const MAX_TAGS = 8;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

// Writing limits per person, so nobody can flood the community.
const perUser = (minutes, limit) =>
  rateLimit({
    windowMs: minutes * 60 * 1000,
    limit,
    keyGenerator: (req) => `user:${req.user.id}`,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests, please slow down' } },
  });
const postLimiter = perUser(60, 15);
const commentLimiter = perUser(10, 40);
const uploadLimiter = perUser(60, 30);
const reportLimiter = perUser(60, 20);
const likeLimiter = perUser(1, 120);

// ---------- Checking what the browser sends ----------

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

// Letters (any language), digits and a few signs used in names like C#, C++,
// Node.js and UI/UX.
const TAG_RE = /^[\p{L}\p{N}][\p{L}\p{N} .#+\-_/]{0,29}$/u;

function readTags(value, fields) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    fields.push('tags');
    return [];
  }
  const tags = [];
  for (const raw of value) {
    const tag = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!tag) continue;
    if (!TAG_RE.test(tag)) {
      fields.push('tags');
      return [];
    }
    if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase())) tags.push(tag);
  }
  if (tags.length > MAX_TAGS) fields.push('tags');
  return tags;
}

function readIds(value, max, fields, name) {
  if (value === undefined) return [];
  const ids = Array.isArray(value) ? value.map(Number) : [NaN];
  if (ids.length > max || ids.some((id) => !Number.isInteger(id) || id < 1 || id > 2_000_000_000)) {
    fields.push(name);
    return [];
  }
  return [...new Set(ids)];
}

function readUrl(value, name, fields) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (text.length > 500 || !isHttpUrl(text)) fields.push(name);
  return text;
}

/** A post as sent by the composer, checked and trimmed. */
function readPost(body = {}) {
  const fields = [];
  const kind = body.kind;
  if (!POST_KINDS.includes(kind)) fields.push('kind');
  const title = String(body.title ?? '').trim();
  if (title.length < 3 || title.length > 120) fields.push('title');
  const text = String(body.body ?? '').trim();
  if (text.length > 5000) fields.push('body');
  const track = body.track || null;
  if (track && !isTrack(track)) fields.push('track');
  const post = {
    kind,
    title,
    body: text,
    track,
    tags: readTags(body.tags, fields),
    projectUrl: readUrl(body.projectUrl, 'projectUrl', fields),
    repoUrl: readUrl(body.repoUrl, 'repoUrl', fields),
    attachments: readIds(body.attachments, MAX_POST_FILES, fields, 'attachments'),
  };
  if (fields.length) throw badRequest('VALIDATION', 'Invalid data', { fields: [...new Set(fields)] });
  return post;
}

function readComment(body = {}) {
  const fields = [];
  const text = String(body.body ?? '').trim();
  if (!text || text.length > 2000) fields.push('body');
  const parentId = body.parentId == null ? null : Number(body.parentId);
  if (parentId !== null && (!Number.isInteger(parentId) || parentId < 1)) fields.push('parentId');
  const attachments = readIds(body.attachments, MAX_COMMENT_FILES, fields, 'attachments');
  if (fields.length) throw badRequest('VALIDATION', 'Invalid data', { fields });
  return { body: text, parentId, attachments };
}

async function findPost(rawId) {
  const post = await community.postInfo(parseId(rawId));
  if (!post) throw notFound('UNKNOWN_POST', 'Post not found');
  return post;
}

async function findComment(rawId) {
  const comment = await community.commentInfo(parseId(rawId));
  if (!comment) throw notFound('UNKNOWN_COMMENT', 'Comment not found');
  return comment;
}

const notYours = () => forbidden('NOT_YOURS', 'Only its writer can do this');

// ---------- Uploaded images and files ----------

// The first bytes of each image type. The browser's word for the type is not
// enough: a file is accepted as an image only if its bytes really are one.
const IMAGE_SIGNATURES = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/gif': (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};

// Files that can be shared: documents, archives and source code. They are
// always downloaded, never opened inside the site.
const FILE_EXTENSIONS = new Set(
  'pdf zip txt md html htm css js jsx ts tsx json py java c cpp h cs php sql csv ipynb docx pptx xlsx fig'.split(' ')
);

function cleanFileName(value) {
  const base = String(value ?? '')
    .split(/[/\\]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f"<>|*?:]/g, '')
    .trim();
  return (base || 'file').slice(-120);
}

const smallInt = (value) => {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 && n <= 30000 ? n : null;
};

router.post(
  '/uploads',
  requireAuth,
  uploadLimiter,
  express.raw({ type: () => true, limit: MAX_FILE_BYTES }),
  async (req, res) => {
    const data = req.body;
    if (!Buffer.isBuffer(data) || !data.length) throw badRequest('EMPTY_FILE', 'The file is empty');
    const name = cleanFileName(req.query.name);
    const mimeType = String(req.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    let kind = 'file';
    let storedType = 'application/octet-stream';
    if (IMAGE_SIGNATURES[mimeType]?.(data)) {
      if (data.length > MAX_IMAGE_BYTES) throw badRequest('FILE_TOO_LARGE', 'Images can be up to 3 MB', { max: MAX_IMAGE_BYTES });
      kind = 'image';
      storedType = mimeType;
    } else {
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      if (!FILE_EXTENSIONS.has(ext)) throw badRequest('FILE_TYPE', 'This kind of file cannot be shared');
    }

    const attachment = await community.saveUpload(req.user.id, {
      kind,
      name,
      mimeType: storedType,
      data,
      width: kind === 'image' ? smallInt(req.query.width) : null,
      height: kind === 'image' ? smallInt(req.query.height) : null,
    });
    res.status(201).json({ attachment });
  }
);

router.delete('/uploads/:id', requireAuth, async (req, res) => {
  if (!(await community.deleteUpload(parseId(req.params.id), req.user.id))) throw notFound('UNKNOWN_FILE', 'File not found');
  res.status(204).end();
});

// Images open in the page; every other file is downloaded (never run as a page).
router.get('/files/:id', async (req, res) => {
  const file = await community.getFile(parseId(req.params.id));
  if (!file) throw notFound('UNKNOWN_FILE', 'File not found');
  const ascii = file.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const disposition = file.kind === 'image' ? 'inline' : 'attachment';
  res.set({
    'Content-Type': file.kind === 'image' ? file.mimeType : 'application/octet-stream',
    'Content-Disposition': `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    'Cache-Control': 'public, max-age=86400',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  res.send(file.data);
});

// ---------- Posts ----------

router.get('/posts', optionalAuth, async (req, res) => {
  const page = Math.min(10_000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
  const { posts, total } = await community.listPosts({
    viewerId: req.user?.id ?? null,
    kind: POST_KINDS.includes(req.query.kind) ? req.query.kind : null,
    tag: String(req.query.tag || '').trim().slice(0, 30) || null,
    q: String(req.query.q || '').trim().slice(0, 100) || null,
    author: req.query.author ? parseId(req.query.author) : null,
    track: isTrack(req.query.track) ? req.query.track : null,
    sort: req.query.sort === 'top' ? 'top' : 'new',
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  res.json({ posts, page, pageSize: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
});

router.get('/tags', async (_req, res) => {
  res.json({ tags: await community.popularTags() });
});

router.get('/posts/:id', optionalAuth, async (req, res) => {
  const id = parseId(req.params.id);
  const post = await community.getPost(id, req.user?.id ?? null);
  if (!post) throw notFound('UNKNOWN_POST', 'Post not found');
  res.json({ post, comments: await community.listComments(id) });
});

router.post('/posts', requireAuth, postLimiter, async (req, res) => {
  const post = await community.createPost(req.user.id, readPost(req.body));
  res.status(201).json({ post });
});

router.patch('/posts/:id', requireAuth, async (req, res) => {
  const info = await findPost(req.params.id);
  if (info.userId !== req.user.id) throw notYours();
  res.json({ post: await community.updatePost(info.id, req.user.id, readPost(req.body)) });
});

router.delete('/posts/:id', requireAuth, async (req, res) => {
  const info = await findPost(req.params.id);
  if (info.userId !== req.user.id && req.user.role !== 'admin') throw notYours();
  await community.deletePost(info.id, req.user.id);
  res.status(204).end();
});

router.put('/posts/:id/like', requireAuth, likeLimiter, async (req, res) => {
  const info = await findPost(req.params.id);
  const liked = req.body?.liked;
  if (typeof liked !== 'boolean') throw badRequest('VALIDATION', 'liked must be true or false');
  res.json({ liked, likeCount: await community.setLike(info.id, req.user.id, liked) });
});

// On a question, its writer marks the comment that solved it (null clears it).
router.put('/posts/:id/answer', requireAuth, async (req, res) => {
  const info = await findPost(req.params.id);
  if (info.userId !== req.user.id) throw notYours();
  if (info.kind !== 'question') throw badRequest('NOT_A_QUESTION', 'Only a question has an answer');
  const commentId = req.body?.commentId == null ? null : parseId(req.body.commentId);
  await community.setAnswer(info.id, commentId, req.user.id);
  res.json({ commentId });
});

// ---------- Comments ----------

router.post('/posts/:id/comments', requireAuth, commentLimiter, async (req, res) => {
  const info = await findPost(req.params.id);
  const comment = await community.createComment(info.id, req.user.id, readComment(req.body));
  res.status(201).json({ comment });
});

router.patch('/comments/:id', requireAuth, async (req, res) => {
  const info = await findComment(req.params.id);
  if (info.userId !== req.user.id) throw notYours();
  const { body } = readComment({ body: req.body?.body });
  res.json({ comment: await community.updateComment(info.id, body) });
});

// The comment's writer, the post's writer or a supervisor can remove a comment.
router.delete('/comments/:id', requireAuth, async (req, res) => {
  const info = await findComment(req.params.id);
  const allowed = info.userId === req.user.id || info.postUserId === req.user.id || req.user.role === 'admin';
  if (!allowed) throw notYours();
  await community.deleteComment(info.id, req.user.id);
  res.status(204).end();
});

// ---------- Reports ----------

// A member tells the supervisors about a post or comment that doesn't belong here.
const REASONS = ['spam', 'rude', 'copied', 'other'];
function readReport(body) {
  if (!REASONS.includes(body?.reason)) throw badRequest('VALIDATION', 'Invalid reason', { fields: ['reason'] });
  return { reason: body.reason, note: String(body.note ?? '').trim().slice(0, 500) };
}

router.post('/posts/:id/report', requireAuth, reportLimiter, async (req, res) => {
  const info = await findPost(req.params.id);
  if (info.userId === req.user.id) throw badRequest('OWN_CONTENT', 'You can edit or delete your own post');
  await reports.addContentReport(req.user.id, { postId: info.id, ...readReport(req.body) });
  res.status(201).json({ ok: true });
});

router.post('/comments/:id/report', requireAuth, reportLimiter, async (req, res) => {
  const info = await findComment(req.params.id);
  if (info.userId === req.user.id) throw badRequest('OWN_CONTENT', 'You can edit or delete your own comment');
  await reports.addContentReport(req.user.id, { postId: info.postId, commentId: info.id, ...readReport(req.body) });
  res.status(201).json({ ok: true });
});

export default router;
