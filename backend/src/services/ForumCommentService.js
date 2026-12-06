/**
 * Forum comments: threaded reads (paged top level, three nested levels inline
 * with `more_children`, `GET /comments/:id/replies` for the rest), write,
 * edit, delete, like and pin.
 *
 * Top-level comments have depth 0; replies stop at C.MAX_COMMENT_DEPTH (6).
 * Likes are votes (value 1, UNIQUE per user and comment) recounted under a row
 * lock like post votes. Removed and deleted comments keep their place in the
 * thread as `{ status: 'deleted', body: null, author: null }` placeholders;
 * only forum admins and the community's moderators see a removed body.
 */
const { Op } = require('sequelize');
const db = require('../models');
const Common = require('./ForumCommon');
const Shapes = require('./ForumShapes');
const Posts = require('./ForumPostService');
const { ForumError } = require('../utils/forumError');
const C = require('../utils/forumConstants');
const Paging = require('../utils/forumPaging');
const { validateComment } = require('../utils/forumValidation');
const { evaluateContent } = require('../utils/forumSpam');

const D = (field, type, dir = 'DESC') => ({ field, dir, type });
const SORTS = {
  best: [D('like_count', 'number'), D('created_at', 'date', 'ASC'), D('id', 'uuid', 'ASC')],
  new: [D('created_at', 'date'), D('id', 'uuid')],
  old: [D('created_at', 'date', 'ASC'), D('id', 'uuid', 'ASC')],
};
const isUuid = (v) => typeof v === 'string' && C.UUID_RE.test(v);
const need = (cond, status, message, code) => { if (!cond) throw new ForumError(status, message, code); };

const sortOf = (q) => {
  if (q.sort !== undefined) need(Object.prototype.hasOwnProperty.call(SORTS, q.sort), 400, 'Unknown sort');
  return q.sort || 'best';
};

/** Loads a comment and its readable post; 404 for anything the viewer may not see. */
async function loadComment(viewer, id) {
  need(isUuid(id), 404, 'Comment not found');
  const comment = await db.ForumComment.findByPk(id);
  need(comment, 404, 'Comment not found');
  const { post, community } = await Common.loadReadablePost(viewer, { id: comment.post_id });
  return { comment, post, community };
}

// ---- shapes -----------------------------------------------------------------------
async function commentDeco(rows, viewer, post) {
  const ids = rows.map((r) => r.id);
  const [authors, likes, access] = await Promise.all([
    Common.loadAuthors(rows.map((r) => r.author_id)),
    viewer && ids.length ? db.ForumVote.findAll({ where: { user_id: viewer.id, target_type: 'comment', target_id: { [Op.in]: ids } } }) : [],
    viewer ? Common.communityAccess(viewer, post.community_id) : null,
  ]);
  return {
    viewer,
    authors,
    liked: new Set(likes.map((l) => String(l.target_id))),
    canModerate: Boolean(access && access.can_moderate),
    // comments of banned / suspended accounts read as deleted, except for forum admins
    hiddenAuthors: Common.isForumAdmin(viewer) ? new Set() : await Common.inactiveAmong(rows.map((r) => r.author_id)),
  };
}

function commentShape(c, deco, children = [], more = 0) {
  const hidden = c.status === 'deleted' || (c.status === 'removed' && !deco.canModerate) || (deco.hiddenAuthors && deco.hiddenAuthors.has(String(c.author_id)));
  const base = {
    id: c.id,
    post_id: c.post_id,
    parent_id: c.parent_id || null,
    depth: c.depth || 0,
    created_at: Shapes.iso(c.created_at),
    children,
    more_children: more,
  };
  if (hidden) return { ...base, author: null, body: null, like_count: 0, status: 'deleted', is_pinned: false, edited_at: null };
  const out = {
    ...base,
    author: deco.authors.get(String(c.author_id)) || Shapes.unknownAuthor(c.author_id),
    body: c.body,
    like_count: c.like_count || 0,
    status: c.status,
    is_pinned: Boolean(c.is_pinned),
    edited_at: Shapes.iso(c.edited_at),
  };
  if (deco.viewer) {
    out.viewer = { liked: deco.liked.has(String(c.id)), is_author: Common.idEq(deco.viewer.id, c.author_id), can_moderate: deco.canModerate };
  }
  return out;
}

const ORDER_SQL = { best: 'like_count DESC, created_at ASC, id ASC', new: 'created_at DESC, id DESC', old: 'created_at ASC, id ASC' };

/**
 * The first INLINE_CHILDREN children of EACH parent (window function, MySQL 8), so a busy
 * sibling cannot starve the others. ORDER BY comes from a fixed map, never from input.
 */
async function topChildren(postId, parentIds, sort) {
  const ranked = await db.sequelize.query(
    `SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY parent_id ORDER BY ${ORDER_SQL[sort]}) AS rn FROM forum_comments WHERE post_id = :post AND parent_id IN (:ids)) ranked WHERE rn <= :n`,
    { replacements: { post: postId, ids: parentIds, n: C.INLINE_CHILDREN }, type: db.Sequelize.QueryTypes.SELECT }
  );
  if (!ranked.length) return [];
  return db.ForumComment.findAll({ where: { id: { [Op.in]: ranked.map((r) => r.id) } }, order: Paging.orderFor(SORTS[sort]) });
}

/** Attaches up to INLINE_LEVELS levels of children under `roots` and shapes the lot. */
async function buildTree(viewer, post, roots, sort) {
  const levels = [];
  const kids = new Map(); // parent id -> shown child rows
  const totals = new Map(); // parent id -> all children
  let frontier = roots;
  for (let lvl = 0; lvl <= C.INLINE_LEVELS && frontier.length; lvl += 1) {
    const ids = frontier.map((r) => r.id);
    const counts = await db.ForumComment.findAll({
      attributes: ['parent_id', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'n']],
      where: { post_id: post.id, parent_id: { [Op.in]: ids } },
      group: ['parent_id'],
    });
    for (const c of counts) totals.set(String(c.parent_id), Number(c.get ? c.get('n') : c.n));
    if (lvl === C.INLINE_LEVELS) break;
    const rows = await topChildren(post.id, ids, sort);
    const next = [];
    for (const r of rows) {
      const list = kids.get(String(r.parent_id)) || [];
      if (list.length >= C.INLINE_CHILDREN) continue;
      list.push(r);
      kids.set(String(r.parent_id), list);
      next.push(r);
    }
    levels.push(next);
    frontier = next;
  }
  const all = [...roots, ...levels.flat()];
  const deco = await commentDeco(all, viewer, post);
  const shape = (row) => {
    const shown = (kids.get(String(row.id)) || []).map(shape);
    const total = totals.get(String(row.id)) || 0;
    return commentShape(row, deco, shown, Math.max(0, total - shown.length));
  };
  return roots.map(shape);
}

// ---- reads ------------------------------------------------------------------------
async function listComments(viewer, slug, q) {
  need(typeof slug === 'string' && /^[a-z0-9-]{1,120}$/.test(slug), 404, 'Post not found');
  const sort = sortOf(q);
  const { post } = await Common.loadReadablePost(viewer, { slug });
  const limit = Paging.parseLimit(q.limit);
  let pinned = [];
  const base = [{ post_id: post.id, parent_id: null }, { is_pinned: false }];
  if (!q.cursor) pinned = await db.ForumComment.findAll({ where: { post_id: post.id, parent_id: null, is_pinned: true, status: 'published' }, limit: 1 });
  const { rows, next_cursor: next } = await Paging.page({
    cols: SORTS[sort], cursor: q.cursor, limit, baseWhere: base,
    find: (where, order, lim) => db.ForumComment.findAll({ where, order, limit: lim }),
  });
  return { items: await buildTree(viewer, post, [...pinned, ...rows], sort), next_cursor: next };
}

async function listReplies(viewer, id, q) {
  const sort = sortOf(q);
  const { comment, post } = await loadComment(viewer, id);
  const { rows, next_cursor: next } = await Paging.page({
    cols: SORTS[sort], cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: [{ post_id: post.id, parent_id: comment.id }],
    find: (where, order, lim) => db.ForumComment.findAll({ where, order, limit: lim }),
  });
  return { items: await buildTree(viewer, post, rows, sort), next_cursor: next };
}

/** A user's published comments on posts the viewer may read (profile tab). */
async function listByAuthor(viewer, authorId, q) {
  const { rows, next_cursor: next } = await Paging.page({
    cols: SORTS.new, cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: [{ author_id: authorId, status: 'published' }],
    find: (where, order, lim) => db.ForumComment.findAll({ where, order, limit: lim }),
  });
  const posts = await Posts.visiblePostsById(viewer, [...new Set(rows.map((r) => String(r.post_id)))]);
  const readable = rows.filter((r) => posts.has(String(r.post_id)));
  const authors = await Common.loadAuthors(readable.map((r) => r.author_id));
  const likes = viewer && readable.length
    ? await db.ForumVote.findAll({ where: { user_id: viewer.id, target_type: 'comment', target_id: { [Op.in]: readable.map((r) => r.id) } } })
    : [];
  const deco = { viewer, authors, liked: new Set(likes.map((l) => String(l.target_id))), canModerate: Common.isForumAdmin(viewer), hiddenAuthors: Common.isForumAdmin(viewer) ? new Set() : await Common.inactiveAmong(readable.map((r) => r.author_id)) };
  const items = readable.map((r) => {
    const p = posts.get(String(r.post_id));
    return { ...commentShape(r, deco), post: { id: p.id, slug: p.slug, title: p.title, url: Common.postUrl(p.slug, r.id) } };
  });
  return { items, next_cursor: next };
}

// ---- writes -----------------------------------------------------------------------
async function createComment(user, postId, input, ctx = {}) {
  need(isUuid(postId), 404, 'Post not found');
  const v = validateComment(input);
  if (v.error) throw new ForumError(400, v.error);
  const { post, community } = await Common.loadReadablePost(user, { id: postId });
  need(post.status === 'published', 404, 'Post not found');
  const access = await Common.communityAccess(user, community.id);
  need(!access.is_banned, 403, 'You are banned from this community', 'BANNED');
  need(!post.is_locked || access.can_moderate, 403, 'This post is locked', 'LOCKED');

  const settings = await Common.getSettings();
  const admin = Common.isForumAdmin(user);
  if (!admin) {
    const n = await db.ForumComment.count({ where: { author_id: user.id, created_at: { [Op.gte]: new Date(Date.now() - 3600000) } } });
    need(n < settings.max_comments_per_hour, 429, `You can post at most ${settings.max_comments_per_hour} comments an hour. Please try again later.`, 'COMMENT_LIMIT');
  }
  const verdict = evaluateContent({ title: '', body: v.value.body, links: [] }, { settings, exempt: admin || Boolean(access.can_moderate && community.is_official), scope: 'comment' });
  need(!verdict.flagged, 422, 'This comment looks like spam or breaks the community rules.', 'CONTENT_BLOCKED');

  let depth = 0;
  let parent = null;
  if (v.value.parent_id) {
    parent = await db.ForumComment.findOne({ where: { id: v.value.parent_id, post_id: post.id } });
    need(parent && parent.status === 'published', 404, 'The comment you are replying to is not available');
    depth = (parent.depth || 0) + 1;
    need(depth <= C.MAX_COMMENT_DEPTH, 400, 'This thread is too deep to reply to. Start a new comment instead.', 'MAX_DEPTH');
  }
  await Common.ensureProfile(user);

  const now = new Date();
  const comment = await db.sequelize.transaction(async (t) => {
    await db.ForumPost.findByPk(post.id, { transaction: t, lock: t.LOCK.UPDATE });
    const row = await db.ForumComment.create({
      post_id: post.id, parent_id: parent ? parent.id : null, author_id: user.id, body: v.value.body,
      depth, like_count: 0, status: 'published', is_pinned: false, created_at: now, updated_at: now,
    }, { transaction: t });
    await Common.recountPostComments(post.id, t);
    return row;
  });

  const target = parent ? parent.author_id : post.author_id;
  await Common.notify(ctx, target, {
    type: 'forum_reply',
    title: parent ? 'New reply to your comment' : 'New comment on your post',
    message: `${user.display_name || 'Someone'} replied in "${post.title.slice(0, 80)}".`,
    action_url: Common.postUrl(post.slug, comment.id), data: { post_id: post.id, comment_id: comment.id }, actorId: user.id,
  });
  await Posts.notifyMentions(ctx, user, v.value.body, post, comment.id, [target]);

  const deco = await commentDeco([comment], user, post);
  return commentShape(comment, deco);
}

async function updateComment(user, id, input) {
  need(isUuid(id), 404, 'Comment not found');
  const comment = await db.ForumComment.findOne({ where: { id, author_id: user.id } });
  need(comment && comment.status === 'published', 404, 'Comment not found');
  const v = validateComment({ body: input && input.body });
  if (v.error) throw new ForumError(400, v.error);
  const { post, community } = await Common.loadReadablePost(user, { id: comment.post_id });
  const access = await Common.communityAccess(user, community.id);
  need(!access.is_banned, 403, 'You are banned from this community', 'BANNED');
  const settings = await Common.getSettings();
  const verdict = evaluateContent({ title: '', body: v.value.body, links: [] }, { settings, exempt: Common.isForumAdmin(user) || Boolean(access.can_moderate && community.is_official), scope: 'comment' });
  need(!verdict.flagged, 422, 'This comment looks like spam or breaks the community rules.', 'CONTENT_BLOCKED');
  const now = new Date();
  await db.ForumComment.update({ body: v.value.body, edited_at: now, updated_at: now }, { where: { id } });
  const fresh = await db.ForumComment.findByPk(id);
  return commentShape(fresh, await commentDeco([fresh], user, post));
}

/** Author -> 'deleted'; a moderator / forum admin -> 'removed'. */
async function deleteComment(user, id, input, ctx = {}) {
  const { comment, post } = await loadComment(user, id);
  need(comment.status === 'published', 404, 'Comment not found');
  if (!Common.idEq(user.id, comment.author_id)) {
    // A moderator's delete is a moderation action: same guards, reason and audit trail as /mod/comments.
    const reason = input && typeof input.reason === 'string' && input.reason.trim().length >= 3 ? input.reason : 'Removed by moderator';
    await require('./ForumModerationService').modComment(user, id, { action: 'remove', reason }, ctx);
    return { deleted: true };
  }
  await db.sequelize.transaction(async (t) => {
    await Common.lockPost(post.id, t);
    await db.ForumComment.update({ status: 'deleted', is_pinned: false, moderated_by: null, updated_at: new Date() }, { where: { id: comment.id }, transaction: t });
    await Common.recountPostComments(post.id, t);
  });
  return { deleted: true };
}

async function like(user, id, on) {
  const { comment, post } = await loadComment(user, id);
  need(comment.status === 'published', 404, 'Comment not found');
  if (on) await Common.assertNotBanned(user, post.community_id);
  await Common.ensureProfile(user);
  return db.sequelize.transaction(async (t) => {
    const locked = await db.ForumComment.findByPk(comment.id, { transaction: t, lock: t.LOCK.UPDATE });
    need(locked && locked.status === 'published', 404, 'Comment not found');
    const key = { user_id: user.id, target_type: 'comment', target_id: comment.id };
    const existing = await db.ForumVote.findOne({ where: key, transaction: t });
    if (on && !existing) {
      try {
        await db.ForumVote.create({ ...key, value: 1, created_at: new Date(), updated_at: new Date() }, { transaction: t });
      } catch (e) { if (!Common.isUnique(e)) throw e; }
    } else if (!on && existing) {
      await existing.destroy({ transaction: t });
    }
    const like_count = await db.ForumVote.count({ where: { target_type: 'comment', target_id: comment.id, value: 1 }, transaction: t });
    await db.ForumComment.update({ like_count, updated_at: new Date() }, { where: { id: comment.id }, transaction: t });
    return { liked: on, like_count };
  });
}

/** Pin (default) or unpin a top-level comment; one pinned comment per post. */
async function pin(user, id, pinned = true) {
  const { comment, post } = await loadComment(user, id);
  need(comment.status === 'published', 404, 'Comment not found');
  need(!comment.parent_id, 400, 'Only top-level comments can be pinned');
  const access = await Common.communityAccess(user, post.community_id);
  need(Common.idEq(user.id, post.author_id) || access.can_moderate, 403, 'Only the post author or a moderator can pin comments');
  await db.sequelize.transaction(async (t) => {
    if (pinned) await db.ForumComment.update({ is_pinned: false }, { where: { post_id: post.id, is_pinned: true }, transaction: t });
    await db.ForumComment.update({ is_pinned: Boolean(pinned), updated_at: new Date() }, { where: { id: comment.id }, transaction: t });
  });
  return { pinned: Boolean(pinned) };
}

module.exports = { listComments, listReplies, listByAuthor, createComment, updateComment, deleteComment, like, pin, loadComment, SORTS };
