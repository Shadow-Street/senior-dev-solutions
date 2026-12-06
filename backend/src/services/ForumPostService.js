/**
 * Forum posts: feeds (hot / new / top / discussed, cursor paginated), reading,
 * create / edit / delete, votes and saves.
 *
 * Votes: UNIQUE (user_id, target_type, target_id). Inside one transaction the
 * post row is locked first, so concurrent votes on a post are serialised, the
 * vote row is written, and upvotes / downvotes / score / hot_rank are RECOUNTED
 * from the rows (never incremented), so the counters cannot drift.
 */
const crypto = require('crypto');
const { Op } = require('sequelize');
const db = require('../models');
const Common = require('./ForumCommon');
const Shapes = require('./ForumShapes');
const { ForumError } = require('../utils/forumError');
const C = require('../utils/forumConstants');
const Paging = require('../utils/forumPaging');
const { validatePost, mentionsOf } = require('../utils/forumValidation');
const { evaluateContent } = require('../utils/forumSpam');

const D = (field, type, dir = 'DESC') => ({ field, dir, type });
const ID = D('id', 'uuid');
const SORT_COLS = {
  hot: [D('hot_rank', 'number'), ID],
  new: [D('published_at', 'date'), ID],
  top: [D('score', 'number'), D('published_at', 'date'), ID],
  discussed: [D('comment_count', 'number'), D('published_at', 'date'), ID],
};
const CREATED_COLS = [D('created_at', 'date'), ID];
const POST_STATUSES = ['draft', 'published', 'pending', 'removed', 'deleted'];

const isUuid = (v) => typeof v === 'string' && C.UUID_RE.test(v);
const need = (cond, status, message, code) => { if (!cond) throw new ForumError(status, message, code); };

// ---- view counting: once per viewer per hour (in-memory LRU) -------------------
const VIEW_TTL_MS = 60 * 60 * 1000;
const VIEW_MAX = 50000;
const views = new Map();

/** True when this viewer has not been counted for this post within the last hour. */
function shouldCountView(postId, viewer, ip) {
  const who = viewer && viewer.id ? `u:${viewer.id}` : `i:${crypto.createHash('sha256').update(String(ip || 'unknown')).digest('hex').slice(0, 16)}`;
  const key = `${postId}|${who}`;
  const now = Date.now();
  const seen = views.get(key);
  if (seen && now - seen < VIEW_TTL_MS) {
    views.delete(key);
    views.set(key, seen); // keep recently-seen keys at the young end
    return false;
  }
  views.delete(key);
  views.set(key, now);
  while (views.size > VIEW_MAX) views.delete(views.keys().next().value);
  return true;
}

// ---- feeds ------------------------------------------------------------------------
function parseFilters(q) {
  const f = {};
  if (q.sort !== undefined && !C.SORTS.includes(q.sort)) throw new ForumError(400, 'Unknown sort');
  f.sort = q.sort || 'hot';
  if (q.t !== undefined && !Object.prototype.hasOwnProperty.call(C.TOP_WINDOWS, q.t)) throw new ForumError(400, 'Unknown time window');
  f.t = q.t || 'week';
  if (q.type !== undefined) { need(C.POST_TYPES.includes(q.type), 400, 'Unknown post type'); f.type = q.type; }
  if (q.tag !== undefined) {
    const tag = String(q.tag).replace(/^#/, '').toLowerCase();
    need(C.TAG_RE.test(tag), 400, 'Invalid tag');
    f.tag = tag;
  }
  if (q.stock !== undefined) {
    const sym = String(q.stock).toUpperCase();
    need(C.SYMBOL_RE.test(sym), 400, 'Invalid stock symbol');
    f.stock = sym;
  }
  if (q.community !== undefined) { need(typeof q.community === 'string' && C.SLUG_RE.test(q.community), 400, 'Invalid community'); f.community = q.community; }
  return f;
}

const tagCondition = (tag) => db.sequelize.where(db.sequelize.fn('JSON_CONTAINS', db.sequelize.col('tags'), JSON.stringify(tag)), 1);

/** Filters shared by the public feeds. Returns where-conditions (for Op.and). */
async function filterConds(f) {
  const conds = [];
  if (f.type) conds.push({ post_type: f.type });
  if (f.stock) conds.push({ stock_symbol: f.stock });
  if (f.tag) conds.push(tagCondition(f.tag));
  if (f.sort === 'top' && C.TOP_WINDOWS[f.t]) {
    conds.push({ published_at: { [Op.gte]: new Date(Date.now() - C.TOP_WINDOWS[f.t] * 86400000) } });
  }
  return conds;
}

async function findCommunityBySlug(slug) {
  const c = await db.ForumCommunity.findOne({ where: { slug } });
  return c;
}

/** Public feed (GET /feed). */
async function listFeed(viewer, q) {
  const f = parseFilters(q);
  const limit = Paging.parseLimit(q.limit);
  const base = await Common.feedVisibility(viewer);
  base.push(...(await filterConds(f)));
  let pinned = [];
  if (f.community) {
    const community = await findCommunityBySlug(f.community);
    if (!community || (community.status !== 'active' && !Common.isForumAdmin(viewer))) throw new ForumError(404, 'Community not found');
    base.push({ community_id: community.id }, { is_pinned: false });
    if (!q.cursor) {
      pinned = await db.ForumPost.findAll({
        where: { [Op.and]: [...(await Common.feedVisibility(viewer)), ...(await filterConds(f)), { community_id: community.id, is_pinned: true }] },
        order: [['published_at', 'DESC']], limit: C.MAX_PINNED_POSTS,
      });
    }
  }
  const { rows, next_cursor: next } = await Paging.page({
    cols: SORT_COLS[f.sort], cursor: q.cursor, limit, baseWhere: base,
    find: (where, order, lim) => db.ForumPost.findAll({ where, order, limit: lim }),
  });
  const all = [...pinned, ...rows];
  return { items: await Shapes.postSummaries(all, viewer), next_cursor: next };
}

/** Visible posts by id, keyed by id (saved / discussions feeds). */
async function visiblePostsById(viewer, ids) {
  if (!ids.length) return new Map();
  const conds = await Common.feedVisibility(viewer);
  const rows = await db.ForumPost.findAll({ where: { [Op.and]: [...conds, { id: { [Op.in]: ids } }] } });
  return new Map(rows.map((r) => [String(r.id), r]));
}

/**
 * Pages a relation (saved posts / posts I discussed) and resolves it to readable posts.
 * `fetch(values, n)` returns rows ordered by `cols` after the cursor values, each with a post_id; it
 * must yield ONE row per post. Rows whose post is not readable are skipped, and batches are read
 * until the page is full or the relation is exhausted (bounded: after MAX_BATCHES the cursor of the
 * last row seen is returned so the client simply continues).
 */
const MAX_BATCHES = 10;
async function viaRelation(viewer, q, { fetch, cols }) {
  const limit = Paging.parseLimit(q.limit);
  const batch = limit * 2;
  let cursor = q.cursor;
  const items = [];
  let next = null;
  for (let i = 0; i < MAX_BATCHES; i += 1) {
    const rel = await fetch(Paging.decodeCursor(cursor, cols), batch);
    if (!rel.length) break;
    const posts = await visiblePostsById(viewer, rel.map((r) => String(r.post_id)));
    let last = null;
    let filled = false;
    for (const row of rel) {
      last = row;
      const p = posts.get(String(row.post_id));
      if (!p) continue;
      items.push(p);
      if (items.length >= limit) { filled = true; break; }
    }
    const more = filled ? rel.indexOf(last) < rel.length - 1 || rel.length >= batch : rel.length >= batch;
    if (!more) break;
    cursor = Paging.cursorFor(last, cols);
    if (filled || i === MAX_BATCHES - 1) { next = cursor; break; }
  }
  return { items: await Shapes.postSummaries(items, viewer), next_cursor: next };
}

/** One row per post I commented on, newest activity first (GROUP BY, keyset via HAVING). */
async function discussionRows(userId, values, limit) {
  const having = values ? 'HAVING (MAX(created_at) < :at OR (MAX(created_at) = :at AND post_id < :pid))' : '';
  return db.sequelize.query(
    `SELECT post_id, MAX(created_at) AS last_at FROM forum_comments WHERE author_id = :uid AND status = 'published' GROUP BY post_id ${having} ORDER BY last_at DESC, post_id DESC LIMIT :lim`,
    { replacements: { uid: userId, lim: limit, ...(values ? { at: values[0], pid: values[1] } : {}) }, type: db.Sequelize.QueryTypes.SELECT }
  );
}

async function listFollowing(viewer, q) {
  const f = parseFilters(q);
  const ids = await Common.followeeIds(viewer.id);
  if (!ids.length) return { items: [], next_cursor: null };
  const base = await Common.feedVisibility(viewer);
  base.push({ author_id: { [Op.in]: ids } }, ...(await filterConds({ ...f, sort: 'new' })));
  const { rows, next_cursor: next } = await Paging.page({
    cols: SORT_COLS.new, cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: base,
    find: (where, order, lim) => db.ForumPost.findAll({ where, order, limit: lim }),
  });
  return { items: await Shapes.postSummaries(rows, viewer), next_cursor: next };
}

async function listSaved(viewer, q) {
  const cols = [D('created_at', 'date'), ID];
  return viaRelation(viewer, q, {
    cols,
    fetch: async (values, lim) => db.ForumSavedPost.findAll({
      where: { [Op.and]: [{ user_id: viewer.id }, ...(values ? [Paging.keysetWhere(cols, values)] : [])] },
      order: Paging.orderFor(cols), limit: lim,
    }),
  });
}

async function listDiscussions(viewer, q) {
  const cols = [D('last_at', 'date'), D('post_id', 'uuid')];
  return viaRelation(viewer, q, { cols, fetch: (values, lim) => discussionRows(viewer.id, values, lim) });
}

/** The caller's own posts, including drafts and pending ones. */
async function listMine(viewer, q) {
  const base = [{ author_id: viewer.id }];
  if (q.status !== undefined) {
    need(POST_STATUSES.includes(q.status), 400, 'Unknown status');
    base.push({ status: q.status });
  } else {
    base.push({ status: { [Op.ne]: 'deleted' } });
  }
  const { rows, next_cursor: next } = await Paging.page({
    cols: CREATED_COLS, cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: base,
    find: (where, order, lim) => db.ForumPost.findAll({ where, order, limit: lim }),
  });
  return { items: await Shapes.postSummaries(rows, viewer), next_cursor: next };
}

/** A user's published posts, as far as `viewer` may read them (profile page). */
async function listByAuthor(viewer, authorId, q) {
  const base = await Common.feedVisibility(viewer);
  base.push({ author_id: authorId });
  const { rows, next_cursor: next } = await Paging.page({
    cols: SORT_COLS.new, cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: base,
    find: (where, order, lim) => db.ForumPost.findAll({ where, order, limit: lim }),
  });
  return { items: await Shapes.postSummaries(rows, viewer), next_cursor: next };
}

// ---- reading ----------------------------------------------------------------------
async function getPost(viewer, slug, ctx = {}) {
  need(typeof slug === 'string' && /^[a-z0-9-]{1,120}$/.test(slug), 404, 'Post not found');
  const { post } = await Common.loadReadablePost(viewer, { slug });
  const detail = await Shapes.postDetail(post, viewer);
  if (post.status === 'published' && shouldCountView(post.id, viewer, ctx.ip)) {
    try {
      await db.ForumPost.increment('view_count', { by: 1, where: { id: post.id } });
      detail.view_count += 1;
    } catch (e) { console.error('[Forum] view count failed:', e.message); }
  }
  return detail;
}

// ---- writing ----------------------------------------------------------------------
async function assertCanPost(user, community) {
  need(community && community.status === 'active', 404, 'Community not found');
  const access = await Common.communityAccess(user, community.id);
  need(!access.is_banned, 403, 'You are banned from this community', 'BANNED');
  need(community.type !== 'restricted' || access.is_member || access.can_moderate, 403, 'Join this community to post in it', 'MEMBERS_ONLY');
  return access;
}

async function enrichStock(value) {
  if (!value.stock_symbol || value.stock_name) return;
  try {
    const s = await db.Stock.findOne({ where: { symbol: value.stock_symbol } });
    if (s && s.name) value.stock_name = String(s.name).slice(0, 150);
  } catch { /* symbol validation against the stock list is best effort */ }
}

async function assertDailyLimit(user, settings) {
  const n = await db.ForumPost.count({ where: { author_id: user.id, published_at: { [Op.gte]: new Date(Date.now() - 86400000) } } });
  need(n < settings.max_posts_per_day, 429, `You can publish at most ${settings.max_posts_per_day} posts a day. Please try again later.`, 'POST_LIMIT');
}

async function recentPosts(user, excludeId) {
  const rows = await db.ForumPost.findAll({
    where: { author_id: user.id, published_at: { [Op.gte]: new Date(Date.now() - 86400000) } },
    order: [['published_at', 'DESC']], limit: 10,
  });
  return rows.filter((r) => String(r.id) !== String(excludeId)).map((r) => ({ title: r.title, body: r.body }));
}

/** Decides published vs pending for content that is about to go live. */
async function screen(user, content, { access, community, settings, scope = 'post', excludeId }) {
  // Only forum admins and moderators of OFFICIAL communities skip the platform rules: anyone can
  // create a community, so owning one must not buy an exemption.
  const exempt = Common.isForumAdmin(user) || Boolean(access && access.can_moderate && community && community.is_official);
  return evaluateContent(content, {
    settings, accountAgeDays: Common.accountAgeDays(user), exempt, scope, recent: exempt ? [] : await recentPosts(user, excludeId),
  });
}

async function bumpTags(tags) {
  for (const tag of tags || []) {
    try {
      const row = await db.ForumTag.findOne({ where: { tag } });
      if (row) await db.ForumTag.increment('use_count', { by: 1, where: { id: row.id } });
      else await db.ForumTag.create({ tag, use_count: 1, last_used_at: new Date() });
      if (row) await db.ForumTag.update({ last_used_at: new Date() }, { where: { id: row.id } });
    } catch (e) {
      if (!Common.isUnique(e)) console.error('[Forum] tag count failed:', e.message);
    }
  }
}

async function notifyMentions(ctx, actor, text, post, commentId, skip = []) {
  const handles = mentionsOf(text);
  const skipIds = new Set(skip.filter(Boolean).map(String));
  if (!handles.length || post.visibility !== 'everyone') return;
  try {
    const profiles = await db.ForumProfile.findAll({ where: { handle: { [Op.in]: handles } } });
    for (const p of profiles) {
      if (skipIds.has(String(p.user_id))) continue; // already notified about this action (e.g. the reply recipient)
      await Common.notify(ctx, p.user_id, {
        type: 'forum_mention', title: 'You were mentioned', message: `${actor.display_name || 'Someone'} mentioned you in a forum ${commentId ? 'comment' : 'post'}.`,
        action_url: Common.postUrl(post.slug, commentId), data: { post_id: post.id, comment_id: commentId || null }, actorId: actor.id,
      });
    }
  } catch (e) { console.error('[Forum] mention notification failed:', e.message); }
}

async function notifyModeratorsOfPending(ctx, community, post, author) {
  try {
    const mods = await db.ForumCommunityMember.findAll({ where: { community_id: community.id, role: { [Op.in]: ['owner', 'moderator'] } }, limit: 20 });
    for (const m of mods) {
      await Common.notify(ctx, m.user_id, {
        type: 'forum_post_pending', title: 'A post is waiting for approval',
        message: `A new post in ${community.name} needs review.`, action_url: `/forum/community/${community.slug}`,
        data: { post_id: post.id, community_id: community.id }, actorId: author.id,
      });
    }
  } catch (e) { console.error('[Forum] pending notification failed:', e.message); }
}

const pendingNotice = 'Your post is awaiting review';

async function createPost(user, input, ctx = {}) {
  const v = validatePost(input, { create: true, authorId: user.id, hosts: ctx.hosts });
  if (v.error) throw new ForumError(400, v.error);
  const value = v.value;
  const community = await db.ForumCommunity.findByPk(value.community_id);
  const access = await assertCanPost(user, community);
  await Common.ensureProfile(user);
  await enrichStock(value);

  const now = new Date();
  let status = value.status;
  let reviewReason = null;
  if (status === 'published') {
    const settings = await Common.getSettings();
    if (!Common.isForumAdmin(user)) await assertDailyLimit(user, settings);
    const verdict = await screen(user, value, { access, community, settings });
    if (verdict.flagged) { status = 'pending'; reviewReason = verdict.summary; }
  }
  const live = status !== 'draft';

  let post = null;
  for (let attempt = 0; attempt < 4 && !post; attempt += 1) {
    try {
      post = await db.sequelize.transaction(async (t) => {
        await Common.lockCommunity(community.id, t);
        const row = await db.ForumPost.create({
          slug: Paging.postSlug(value.title), community_id: community.id, author_id: user.id,
          title: value.title, body: value.body, post_type: value.post_type,
          stock_symbol: value.stock_symbol || null, stock_name: value.stock_name || null, exchange: value.exchange || null,
          tags: value.tags, links: value.links, attachments: value.attachments, visibility: value.visibility,
          status, review_reason: reviewReason, score: 0, upvotes: 0, downvotes: 0, comment_count: 0, view_count: 0,
          hot_rank: Paging.hotRank(0, now), published_at: live ? now : null, created_at: now, updated_at: now,
        }, { transaction: t });
        if (status === 'published') await Common.recountCommunityPosts(community.id, t);
        return row;
      });
    } catch (e) {
      if (!Common.isUnique(e) || attempt === 3) throw e; // slug collision: new suffix
    }
  }

  if (status === 'published') {
    if (value.visibility === 'everyone') await bumpTags(value.tags);
    await notifyMentions(ctx, user, `${value.title}\n${value.body}`, post, null);
  } else if (status === 'pending') {
    await notifyModeratorsOfPending(ctx, community, post, user);
  }
  const detail = await Shapes.postDetail(post, user);
  return status === 'pending' ? { ...detail, notice: pendingNotice } : detail;
}

async function updatePost(user, id, input, ctx = {}) {
  need(isUuid(id), 404, 'Post not found');
  const post = await db.ForumPost.findOne({ where: { id, author_id: user.id } });
  need(post, 404, 'Post not found');
  need(['draft', 'published', 'pending'].includes(post.status), 409, 'This post can no longer be edited');
  const sentCommunity = input && typeof input === 'object' ? input.community_id : undefined;
  need(sentCommunity === undefined || String(sentCommunity) === String(post.community_id), 400, 'A post cannot be moved to another community', 'COMMUNITY_IMMUTABLE');
  const v = validatePost(input, { create: false, authorId: user.id, hosts: ctx.hosts });
  if (v.error) throw new ForumError(400, v.error);
  const value = { ...v.value };
  delete value.community_id;
  const wantsPublish = value.status === 'published' && post.status === 'draft';
  need(!(value.status === 'draft' && post.status !== 'draft'), 400, 'This post is already published and cannot go back to a draft', 'ALREADY_PUBLISHED');
  delete value.status;
  if (value.stock_symbol !== undefined) await enrichStock(value);

  const community = await db.ForumCommunity.findByPk(post.community_id);
  const access = wantsPublish ? await assertCanPost(user, community) : await Common.assertNotBanned(user, post.community_id);
  const now = new Date();
  const patch = { ...value, updated_at: now };
  let status = post.status;
  let reviewReason = post.review_reason;

  if (wantsPublish || status !== 'draft') {
    const settings = await Common.getSettings();
    if (wantsPublish && !Common.isForumAdmin(user)) await assertDailyLimit(user, settings);
    const content = { title: value.title ?? post.title, body: value.body ?? post.body, links: value.links ?? post.links ?? [] };
    const verdict = await screen(user, content, { access, community, settings, scope: wantsPublish ? 'post' : 'edit', excludeId: post.id });
    if (wantsPublish) {
      status = verdict.flagged ? 'pending' : 'published';
      reviewReason = verdict.flagged ? verdict.summary : null;
      patch.published_at = now;
      patch.hot_rank = Paging.hotRank(post.score, now);
    } else if (verdict.flagged) {
      status = 'pending';
      reviewReason = verdict.summary;
    }
  }
  if (post.status !== 'draft') patch.edited_at = now;
  patch.status = status;
  patch.review_reason = reviewReason;

  await db.sequelize.transaction(async (t) => {
    await Common.lockCommunity(post.community_id, t);
    await db.ForumPost.update(patch, { where: { id: post.id }, transaction: t });
    if (status !== post.status && (status === 'published' || post.status === 'published')) await Common.recountCommunityPosts(post.community_id, t);
  });
  const fresh = await db.ForumPost.findByPk(post.id);
  if (status === 'published' && post.status === 'draft') {
    if (fresh.visibility === 'everyone') await bumpTags(fresh.tags);
    await notifyMentions(ctx, user, `${fresh.title}\n${fresh.body}`, fresh, null);
  }
  if (status === 'pending' && post.status !== 'pending') await notifyModeratorsOfPending(ctx, community, fresh, user);
  const detail = await Shapes.postDetail(fresh, user);
  return status === 'pending' ? { ...detail, notice: pendingNotice } : detail;
}

async function deletePost(user, id) {
  need(isUuid(id), 404, 'Post not found');
  const post = await db.ForumPost.findOne({ where: { id, author_id: user.id } });
  need(post && post.status !== 'deleted', 404, 'Post not found');
  need(post.status !== 'removed', 403, 'This post was removed by a moderator');
  await db.sequelize.transaction(async (t) => {
    await Common.lockCommunity(post.community_id, t);
    await db.ForumPost.update({ status: 'deleted', is_pinned: false, updated_at: new Date() }, { where: { id: post.id }, transaction: t });
    if (post.status === 'published') await Common.recountCommunityPosts(post.community_id, t);
  });
  return { deleted: true };
}

// ---- votes and saves -------------------------------------------------------------------
async function vote(user, id, value) {
  need(isUuid(id), 404, 'Post not found');
  need(value === -1 || value === 0 || value === 1, 400, 'Vote must be -1, 0 or 1');
  const { post } = await Common.loadReadablePost(user, { id });
  need(post.status === 'published', 404, 'Post not found');
  await Common.assertNotBanned(user, post.community_id);
  await Common.ensureProfile(user);

  return db.sequelize.transaction(async (t) => {
    // The lock comes first: it serialises concurrent votes on this post and makes
    // the recount below see every committed vote.
    const locked = await db.ForumPost.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    need(locked && locked.status === 'published', 404, 'Post not found');
    const key = { user_id: user.id, target_type: 'post', target_id: id };
    const existing = await db.ForumVote.findOne({ where: key, transaction: t });
    if (value === 0) {
      if (existing) await existing.destroy({ transaction: t });
    } else if (!existing) {
      try {
        await db.ForumVote.create({ ...key, value, created_at: new Date(), updated_at: new Date() }, { transaction: t });
      } catch (e) {
        if (!Common.isUnique(e)) throw e;
        await db.ForumVote.update({ value, updated_at: new Date() }, { where: key, transaction: t });
      }
    } else if (Number(existing.value) !== value) {
      await existing.update({ value, updated_at: new Date() }, { transaction: t });
    }
    const [upvotes, downvotes] = await Promise.all([
      db.ForumVote.count({ where: { target_type: 'post', target_id: id, value: 1 }, transaction: t }),
      db.ForumVote.count({ where: { target_type: 'post', target_id: id, value: -1 }, transaction: t }),
    ]);
    const score = upvotes - downvotes;
    await db.ForumPost.update(
      { upvotes, downvotes, score, hot_rank: Paging.hotRank(score, locked.published_at || locked.created_at), updated_at: new Date() },
      { where: { id }, transaction: t }
    );
    return { score, upvotes, downvotes, vote: value };
  });
}

async function setSaved(user, id, on) {
  need(isUuid(id), 404, 'Post not found');
  const { post } = await Common.loadReadablePost(user, { id });
  need(post.status === 'published', 404, 'Post not found');
  if (on) await Common.assertNotBanned(user, post.community_id);
  await Common.ensureProfile(user);
  const key = { user_id: user.id, post_id: id };
  if (on) {
    if (!(await db.ForumSavedPost.findOne({ where: key }))) {
      try { await db.ForumSavedPost.create({ ...key, created_at: new Date() }); } catch (e) { if (!Common.isUnique(e)) throw e; }
    }
  } else {
    await db.ForumSavedPost.destroy({ where: key });
  }
  return { saved: on };
}

module.exports = {
  listFeed, listFollowing, listSaved, listDiscussions, listMine, listByAuthor,
  discussionRows, getPost, createPost, updatePost, deletePost, vote, setSaved,
  visiblePostsById, shouldCountView, bumpTags, notifyMentions, parseFilters, SORT_COLS, POST_STATUSES,
  _resetViews: () => views.clear(),
};
