// The community: posts (projects, questions and general posts), their
// technologies, likes, comments and the images and files added to them.
import { query, transaction } from './pool.js';
import { notify } from './notifications.js';
import { HttpError } from '../utils/httpError.js';

// Who wrote a post or a comment, as the community shows them: the name, the
// role, and the level they reached in the track they chose (latest test).
const AUTHOR_COLUMNS = `u.name AS author_name, u.role AS author_role, u.chosen_track AS author_track, lr.level AS author_level`;
const AUTHOR_JOIN = (alias) => `JOIN users u ON u.id = ${alias}.user_id
  LEFT JOIN latest_level_results lr ON lr.user_id = u.id AND lr.track_id = u.chosen_track`;

const toAuthor = (row) => ({
  id: row.user_id,
  name: row.author_name,
  role: row.author_role,
  track: row.author_track,
  level: row.author_level ?? null,
});

export function toAttachment(row) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.file_name,
    mimeType: row.mime_type,
    size: row.size_bytes,
    width: row.width,
    height: row.height,
  };
}

function toPost(row, attachments = []) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    track: row.track_id,
    projectUrl: row.project_url,
    repoUrl: row.repo_url,
    tags: row.tags,
    author: toAuthor(row),
    likeCount: row.like_count,
    commentCount: row.comment_count,
    liked: row.liked,
    solved: row.solved,
    attachments,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toComment(row, attachments = []) {
  return {
    id: row.id,
    postId: row.post_id,
    parentId: row.parent_id,
    body: row.body,
    accepted: row.is_accepted,
    author: toAuthor(row),
    attachments,
    createdAt: row.created_at,
    editedAt: row.edited_at,
  };
}

// Files of several posts or comments at once, grouped by owner id.
async function attachmentsOf(column, ids) {
  const groups = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return groups;
  const { rows } = await query(
    `SELECT id, ${column}, kind, file_name, mime_type, size_bytes, width, height
     FROM attachments WHERE ${column} = ANY($1) ORDER BY id`,
    [ids]
  );
  for (const row of rows) groups.get(row[column]).push(toAttachment(row));
  return groups;
}

// ---------- Reading ----------

// The columns of a post with its counts; $1 is the visitor (null for a guest),
// so `liked` says whether they liked it.
const POST_SELECT = `
  SELECT p.*, ${AUTHOR_COLUMNS},
         (SELECT count(*) FROM post_likes l WHERE l.post_id = p.id)::int AS like_count,
         (SELECT count(*) FROM comments c WHERE c.post_id = p.id)::int AS comment_count,
         EXISTS (SELECT 1 FROM post_likes l WHERE l.post_id = p.id AND l.user_id = $1) AS liked,
         EXISTS (SELECT 1 FROM comments c WHERE c.post_id = p.id AND c.is_accepted) AS solved,
         ARRAY(SELECT t.tag FROM post_tags t WHERE t.post_id = p.id ORDER BY lower(t.tag), t.tag) AS tags
  FROM posts p ${AUTHOR_JOIN('p')}`;

// A search word inside LIKE: % and _ are matched as plain characters.
const likePattern = (text) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// The WHERE part of a feed query. Each value goes into `params` and is
// referred to by its number, never written into the SQL text.
function feedFilters({ kind, tag, q, author, track }, params) {
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };
  const where = [];
  if (kind) where.push(`p.kind = ${add(kind)}`);
  if (track) where.push(`p.track_id = ${add(track)}`);
  if (author) where.push(`p.user_id = ${add(author)}`);
  if (tag) where.push(`EXISTS (SELECT 1 FROM post_tags t WHERE t.post_id = p.id AND lower(t.tag) = lower(${add(tag)}))`);
  if (q) {
    const pattern = add(likePattern(q));
    where.push(`(p.title ILIKE ${pattern} OR p.body ILIKE ${pattern})`);
  }
  return where.length ? `WHERE ${where.join(' AND ')}` : '';
}

/**
 * One page of the feed, newest first (or most liked with sort 'top').
 * Filters: kind, a technology (tag), a word in the title or text (q), an
 * author and a track.
 */
export async function listPosts({ viewerId = null, sort = 'new', limit, offset, ...filters }) {
  const params = [viewerId];
  const where = feedFilters(filters, params);
  const countParams = [];
  const countWhere = feedFilters(filters, countParams);
  const order = sort === 'top' ? 'like_count DESC, comment_count DESC, p.created_at DESC, p.id DESC' : 'p.created_at DESC, p.id DESC';
  const n = params.length;

  const [page, count] = await Promise.all([
    query(`${POST_SELECT} ${where} ORDER BY ${order} LIMIT $${n + 1} OFFSET $${n + 2}`, [...params, limit, offset]),
    query(`SELECT count(*)::int AS total FROM posts p ${countWhere}`, countParams),
  ]);
  const files = await attachmentsOf('post_id', page.rows.map((r) => r.id));
  return { posts: page.rows.map((row) => toPost(row, files.get(row.id))), total: count.rows[0].total };
}

export async function getPost(id, viewerId = null) {
  const { rows } = await query(`${POST_SELECT} WHERE p.id = $2`, [viewerId, id]);
  if (!rows.length) return null;
  const files = await attachmentsOf('post_id', [id]);
  return toPost(rows[0], files.get(id));
}

/** Every comment of a post, oldest first; the page nests the replies. */
export async function listComments(postId) {
  const { rows } = await query(
    `SELECT c.*, ${AUTHOR_COLUMNS} FROM comments c ${AUTHOR_JOIN('c')}
     WHERE c.post_id = $1 ORDER BY c.created_at, c.id`,
    [postId]
  );
  const files = await attachmentsOf('comment_id', rows.map((r) => r.id));
  return rows.map((row) => toComment(row, files.get(row.id)));
}

export async function getComment(id) {
  const { rows } = await query(
    `SELECT c.*, ${AUTHOR_COLUMNS} FROM comments c ${AUTHOR_JOIN('c')} WHERE c.id = $1`,
    [id]
  );
  if (!rows.length) return null;
  const files = await attachmentsOf('comment_id', [id]);
  return toComment(rows[0], files.get(id));
}

/** Who owns a post, for the permission checks. */
export async function postInfo(id) {
  const { rows } = await query('SELECT id, user_id, kind FROM posts WHERE id = $1', [id]);
  return rows[0] ? { id: rows[0].id, userId: rows[0].user_id, kind: rows[0].kind } : null;
}

/** Who owns a comment and its post, for the permission checks. */
export async function commentInfo(id) {
  const { rows } = await query(
    `SELECT c.id, c.post_id, c.user_id, p.user_id AS post_user_id
     FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = $1`,
    [id]
  );
  const r = rows[0];
  return r ? { id: r.id, postId: r.post_id, userId: r.user_id, postUserId: r.post_user_id } : null;
}

/** The technologies used most often, for the filter chips above the feed. */
export async function popularTags(limit = 12) {
  const { rows } = await query(
    `SELECT min(tag COLLATE "C") AS tag, count(*)::int AS n FROM post_tags
     GROUP BY lower(tag) ORDER BY n DESC, lower(tag) LIMIT $1`,
    [limit]
  );
  return rows.map((r) => ({ tag: r.tag, count: r.n }));
}

// ---------- Writing ----------

async function setTags(db, postId, tags) {
  await db.query('DELETE FROM post_tags WHERE post_id = $1', [postId]);
  if (tags.length) {
    await db.query('INSERT INTO post_tags (post_id, tag) SELECT $1::int, unnest($2::text[])', [postId, tags]);
  }
}

// Attaches uploads to a post or a comment. Only the writer's own uploads that
// are not attached anywhere yet can be used.
async function attachUploads(db, { userId, postId = null, commentId = null, ids }) {
  if (!ids.length) return;
  const { rowCount } = await db.query(
    `UPDATE attachments SET post_id = $2, comment_id = $3
     WHERE id = ANY($1) AND user_id = $4 AND post_id IS NULL AND comment_id IS NULL`,
    [ids, postId, commentId, userId]
  );
  if (rowCount !== ids.length) throw new HttpError(400, 'INVALID_ATTACHMENT', 'A file could not be attached; upload it again');
}

/** Publishes a post (already checked by the route) with its tags and files. */
export async function createPost(userId, post) {
  const id = await transaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO posts (user_id, kind, track_id, title, body, project_url, repo_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [userId, post.kind, post.track, post.title, post.body, post.projectUrl, post.repoUrl]
    );
    await setTags(db, rows[0].id, post.tags);
    await attachUploads(db, { userId, postId: rows[0].id, ids: post.attachments });
    return rows[0].id;
  });
  return getPost(id, userId);
}

/**
 * Saves the writer's changes. `attachments` is the full list to keep: files
 * left out are deleted and new uploads are attached.
 */
export async function updatePost(id, userId, post) {
  await transaction(async (db) => {
    await db.query(
      `UPDATE posts SET kind = $2, track_id = $3, title = $4, body = $5, project_url = $6, repo_url = $7
       WHERE id = $1`,
      [id, post.kind, post.track, post.title, post.body, post.projectUrl, post.repoUrl]
    );
    // Only a question has an accepted answer.
    if (post.kind !== 'question') await db.query('UPDATE comments SET is_accepted = FALSE WHERE post_id = $1 AND is_accepted', [id]);
    await setTags(db, id, post.tags);
    const { rows } = await db.query('SELECT id FROM attachments WHERE post_id = $1', [id]);
    const current = rows.map((r) => r.id);
    await db.query('DELETE FROM attachments WHERE post_id = $1 AND NOT (id = ANY($2))', [id, post.attachments]);
    await attachUploads(db, { userId, postId: id, ids: post.attachments.filter((a) => !current.includes(a)) });
  });
  return getPost(id, userId);
}

/** Deletes a post with everything on it. When a supervisor does it, its writer is told. */
export async function deletePost(id, actorId) {
  await transaction(async (db) => {
    const { rows } = await db.query('DELETE FROM posts WHERE id = $1 RETURNING user_id, title', [id]);
    if (rows[0]) await notify(db, { userId: rows[0].user_id, actorId, kind: 'post_removed', text: rows[0].title });
  });
}

/** Likes or unlikes a post; returns the new number of likes. */
export async function setLike(postId, userId, liked) {
  await transaction(async (db) => {
    if (!liked) {
      await db.query('DELETE FROM post_likes WHERE post_id = $1 AND user_id = $2', [postId, userId]);
      return;
    }
    const { rowCount } = await db.query('INSERT INTO post_likes (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [postId, userId]);
    // The writer hears about each person's like once, even if it is undone and given again.
    const { rows } = await db.query(
      `SELECT p.user_id, EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'like' AND n.post_id = p.id AND n.actor_id = $2) AS told
       FROM posts p WHERE p.id = $1`,
      [postId, userId]
    );
    if (rowCount && !rows[0].told) await notify(db, { userId: rows[0].user_id, actorId: userId, kind: 'like', postId });
  });
  const { rows } = await query('SELECT count(*)::int AS n FROM post_likes WHERE post_id = $1', [postId]);
  return rows[0].n;
}

/**
 * Adds a comment. A reply to a reply is attached to the first comment of the
 * thread, so the conversation stays one level deep.
 */
export async function createComment(postId, userId, { body, parentId, attachments }) {
  const id = await transaction(async (db) => {
    let parent = null;
    let repliedTo = null; // whose comment this answers
    if (parentId) {
      const { rows } = await db.query('SELECT id, post_id, parent_id, user_id FROM comments WHERE id = $1', [parentId]);
      if (!rows.length || rows[0].post_id !== postId) throw new HttpError(404, 'UNKNOWN_COMMENT', 'Comment not found');
      parent = rows[0].parent_id ?? rows[0].id;
      repliedTo = rows[0].user_id;
    }
    const { rows } = await db.query(
      'INSERT INTO comments (post_id, user_id, parent_id, body) VALUES ($1, $2, $3, $4) RETURNING id',
      [postId, userId, parent, body]
    );
    const commentId = rows[0].id;
    await attachUploads(db, { userId, commentId, ids: attachments });
    // Tell the person replied to, and the post's writer (once, if they are the same).
    const post = await db.query('SELECT user_id FROM posts WHERE id = $1', [postId]);
    const owner = post.rows[0].user_id;
    await notify(db, { userId: repliedTo, actorId: userId, kind: 'reply', postId, commentId });
    if (owner !== repliedTo) await notify(db, { userId: owner, actorId: userId, kind: 'comment', postId, commentId });
    return commentId;
  });
  return getComment(id);
}

export async function updateComment(id, body) {
  await query('UPDATE comments SET body = $2, edited_at = now() WHERE id = $1', [id, body]);
  return getComment(id);
}

/** Deletes a comment and its replies. When someone else does it, its writer is told. */
export async function deleteComment(id, actorId) {
  await transaction(async (db) => {
    const { rows } = await db.query('DELETE FROM comments WHERE id = $1 RETURNING user_id, post_id, body', [id]);
    if (rows[0]) {
      await notify(db, { userId: rows[0].user_id, actorId, kind: 'comment_removed', postId: rows[0].post_id, text: rows[0].body.slice(0, 120) });
    }
  });
}

/** Marks one comment as the answer to a question (null clears it). */
export async function setAnswer(postId, commentId, actorId) {
  await transaction(async (db) => {
    await db.query('UPDATE comments SET is_accepted = FALSE WHERE post_id = $1 AND is_accepted', [postId]);
    if (commentId) {
      const { rows } = await db.query('UPDATE comments SET is_accepted = TRUE WHERE id = $1 AND post_id = $2 RETURNING user_id', [commentId, postId]);
      if (!rows.length) throw new HttpError(404, 'UNKNOWN_COMMENT', 'Comment not found');
      await notify(db, { userId: rows[0].user_id, actorId, kind: 'answer', postId, commentId });
    }
  });
}

// ---------- Uploaded files ----------

const MB = 1024 * 1024;
// Files live in the database, and a free database is small (Neon: 512 MB), so
// there is a limit per person and one for the whole site.
export const UPLOAD_LIMITS = {
  perPerson: 40 * MB, // more than the files of one full post
  site: (Number(process.env.UPLOADS_MAX_MB) || 300) * MB,
};
const UPLOAD_LOCK = 727003; // one upload is measured and saved at a time

/** Deletes uploads that were never published. */
export async function clearOldUploads(db = { query }) {
  await db.query(
    `DELETE FROM attachments
     WHERE post_id IS NULL AND comment_id IS NULL AND created_at < now() - interval '1 day'`
  );
}

async function spaceUsed(db, userId) {
  const { rows } = await db.query(
    `SELECT COALESCE(sum(size_bytes), 0)::float8 AS site,
            COALESCE(sum(size_bytes) FILTER (WHERE user_id = $1), 0)::float8 AS mine
     FROM attachments`,
    [userId]
  );
  return rows[0];
}

/** Saves an uploaded image or file (not attached yet), if there is room for it. */
export async function saveUpload(userId, file) {
  return transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [UPLOAD_LOCK]);
    await clearOldUploads(db);
    const size = file.data.length;
    let used = await spaceUsed(db, userId);
    if (used.mine + size > UPLOAD_LIMITS.perPerson) {
      // Files of a post the person started and left don't count against the
      // one they are writing now.
      await db.query(
        `DELETE FROM attachments
         WHERE user_id = $1 AND post_id IS NULL AND comment_id IS NULL AND created_at < now() - interval '1 hour'`,
        [userId]
      );
      used = await spaceUsed(db, userId);
    }
    if (used.mine + size > UPLOAD_LIMITS.perPerson) {
      throw new HttpError(413, 'UPLOADS_FULL', 'You reached the space for your files; delete some first', { max: UPLOAD_LIMITS.perPerson });
    }
    if (used.site + size > UPLOAD_LIMITS.site) throw new HttpError(507, 'STORAGE_FULL', 'The site has no more space for files');
    const { rows } = await db.query(
      `INSERT INTO attachments (user_id, kind, file_name, mime_type, size_bytes, width, height, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, kind, file_name, mime_type, size_bytes, width, height`,
      [userId, file.kind, file.name, file.mimeType, size, file.width, file.height, file.data]
    );
    return toAttachment(rows[0]);
  });
}

/** Removes an upload its owner no longer wants, before it is published. */
export async function deleteUpload(id, userId) {
  const { rowCount } = await query(
    'DELETE FROM attachments WHERE id = $1 AND user_id = $2 AND post_id IS NULL AND comment_id IS NULL',
    [id, userId]
  );
  return rowCount > 0;
}

/** A published file with its bytes (uploads not attached yet stay private). */
export async function getFile(id) {
  const { rows } = await query(
    `SELECT kind, file_name, mime_type, size_bytes, data FROM attachments
     WHERE id = $1 AND (post_id IS NOT NULL OR comment_id IS NOT NULL)`,
    [id]
  );
  const r = rows[0];
  return r ? { kind: r.kind, name: r.file_name, mimeType: r.mime_type, size: r.size_bytes, data: r.data } : null;
}

/** Numbers for the supervisor's dashboard. */
export async function stats() {
  const { rows } = await query(
    `SELECT (SELECT count(*) FROM posts)::int AS posts,
            (SELECT count(*) FROM posts WHERE kind = 'project')::int AS projects,
            (SELECT count(*) FROM posts WHERE kind = 'question')::int AS questions,
            (SELECT count(*) FROM comments)::int AS comments,
            (SELECT count(*) FROM post_likes)::int AS likes,
            (SELECT count(*) FROM posts WHERE created_at >= now() - interval '7 days')::int AS posts_this_week`
  );
  const r = rows[0];
  return {
    posts: r.posts,
    projects: r.projects,
    questions: r.questions,
    comments: r.comments,
    likes: r.likes,
    postsThisWeek: r.posts_this_week,
  };
}
