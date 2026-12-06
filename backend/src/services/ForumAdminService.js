/**
 * Forum administration (admin / super_admin): analytics, content lists,
 * community management and the spam / approval settings. Reports, warnings,
 * suspensions and bans go through Content Moderation (ModerationService).
 */
const { Op } = require('sequelize');
const db = require('../models');
const Common = require('./ForumCommon');
const Shapes = require('./ForumShapes');
const Platform = require('./PlatformSettingsService');
const { ForumError } = require('../utils/forumError');
const C = require('../utils/forumConstants');
const Paging = require('../utils/forumPaging');
const { validateCommunity, parseForumQuery, likeEscape } = require('../utils/forumValidation');

const need = (cond, status, message, code) => { if (!cond) throw new ForumError(status, message, code); };
const isUuid = (v) => typeof v === 'string' && C.UUID_RE.test(v);
const RANGES = { '7d': 7, '30d': 30, '90d': 90 };
const OPEN = ['pending', 'escalated'];
const CREATED = [{ field: 'created_at', dir: 'DESC', type: 'date' }, { field: 'id', dir: 'DESC', type: 'uuid' }];

/** Rows per day since `since` as [{ date: 'YYYY-MM-DD', count }], zero filled. */
async function daily(model, since, where = {}) {
  const day = db.sequelize.fn('DATE', db.sequelize.col('created_at'));
  const rows = await model.findAll({
    attributes: [[day, 'day'], [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'n']],
    where: { ...where, created_at: { [Op.gte]: since } },
    group: [day],
    order: [[day, 'ASC']],
  });
  const get = (r, k) => (typeof r.get === 'function' ? r.get(k) : r[k]);
  const byDay = new Map(rows.map((r) => [new Date(get(r, 'day')).toISOString().slice(0, 10), Number(get(r, 'n'))]));
  const out = [];
  const start = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()));
  for (let d = start; d <= new Date(); d = new Date(d.getTime() + 86400000)) {
    const key = d.toISOString().slice(0, 10);
    out.push({ date: key, count: byDay.get(key) || 0 });
  }
  return out;
}

async function stats(q) {
  const range = q.range === undefined ? '30d' : q.range;
  need(Object.prototype.hasOwnProperty.call(RANGES, range), 400, 'Range must be 7d, 30d or 90d');
  const since = new Date(Date.now() - RANGES[range] * 86400000);
  const [posts, comments, votes, communities, members, pendingPosts, openReports] = await Promise.all([
    db.ForumPost.count({ where: { status: 'published' } }),
    db.ForumComment.count({ where: { status: 'published' } }),
    db.ForumVote.count({}),
    db.ForumCommunity.count({ where: { status: 'active' } }),
    db.ForumProfile.count({}),
    db.ForumPost.count({ where: { status: 'pending' } }),
    db.ContentReport.count({ where: { target_type: { [Op.in]: ['forum_post', 'forum_comment'] }, status: { [Op.in]: OPEN } } }).catch(() => 0),
  ]);
  const [dPosts, dComments, dVotes, dMembers, topCommunities, topPosts, topStocks] = await Promise.all([
    daily(db.ForumPost, since, { status: { [Op.ne]: 'draft' } }),
    daily(db.ForumComment, since),
    daily(db.ForumVote, since),
    daily(db.ForumProfile, since),
    db.ForumCommunity.findAll({ where: { status: 'active' }, order: [['post_count', 'DESC'], ['id', 'DESC']], limit: 5 }),
    db.ForumPost.findAll({ where: { status: 'published', published_at: { [Op.gte]: since } }, order: [['score', 'DESC'], ['id', 'DESC']], limit: 5 }),
    db.ForumPost.findAll({
      attributes: ['stock_symbol', [db.sequelize.fn('MAX', db.sequelize.col('stock_name')), 'stock_name'], [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'post_count']],
      where: { status: 'published', published_at: { [Op.gte]: since }, stock_symbol: { [Op.ne]: null } },
      group: ['stock_symbol'], order: [[db.sequelize.literal('post_count'), 'DESC']], limit: 5,
    }),
  ]);
  const g = (r, k) => (typeof r.get === 'function' ? r.get(k) : r[k]);
  return {
    range,
    totals: { posts, comments, votes, communities, members },
    pending: { posts: pendingPosts, reports: openReports },
    daily: { posts: dPosts, comments: dComments, votes: dVotes, new_members: dMembers },
    top: {
      communities: topCommunities.map((c) => ({ id: c.id, slug: c.slug, name: c.name, post_count: c.post_count, member_count: c.member_count })),
      posts: topPosts.map((p) => ({ id: p.id, slug: p.slug, title: p.title, score: p.score, comment_count: p.comment_count })),
      stocks: topStocks.map((r) => ({ symbol: g(r, 'stock_symbol'), name: g(r, 'stock_name') || null, post_count: Number(g(r, 'post_count')) })),
    },
  };
}

async function communityBySlug(slug) {
  if (!slug) return null;
  need(typeof slug === 'string' && C.SLUG_RE.test(slug), 400, 'Invalid community');
  const c = await db.ForumCommunity.findOne({ where: { slug } });
  need(c, 404, 'Community not found');
  return c;
}

function searchCond(q, fields) {
  if (q.q === undefined) return null;
  const text = parseForumQuery(q.q);
  need(text, 400, 'Invalid search');
  return { [Op.or]: fields.map((f) => ({ [f]: { [Op.like]: `%${likeEscape(text)}%` } })) };
}

async function listPosts(admin, q) {
  const base = [];
  if (q.status !== undefined) { need(['draft', 'published', 'pending', 'removed', 'deleted'].includes(q.status), 400, 'Unknown status'); base.push({ status: q.status }); } else base.push({ status: { [Op.ne]: 'draft' } });
  const community = await communityBySlug(q.community);
  if (community) base.push({ community_id: community.id });
  const s = searchCond(q, ['title']);
  if (s) base.push(s);
  const { rows, next_cursor: next } = await Paging.page({
    cols: CREATED, cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: base,
    find: (where, order, lim) => db.ForumPost.findAll({ where, order, limit: lim }),
  });
  return { items: await Shapes.postSummaries(rows, admin), next_cursor: next };
}

async function listComments(admin, q) {
  const base = [];
  if (q.status !== undefined) { need(['published', 'removed', 'deleted'].includes(q.status), 400, 'Unknown status'); base.push({ status: q.status }); }
  const s = searchCond(q, ['body']);
  if (s) base.push(s);
  const { rows, next_cursor: next } = await Paging.page({
    cols: CREATED, cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: base,
    find: (where, order, lim) => db.ForumComment.findAll({ where, order, limit: lim }),
  });
  const [authors, posts] = await Promise.all([
    Common.loadAuthors(rows.map((r) => r.author_id)),
    rows.length ? db.ForumPost.findAll({ where: { id: { [Op.in]: [...new Set(rows.map((r) => r.post_id))] } } }) : [],
  ]);
  const byPost = new Map(posts.map((p) => [String(p.id), p]));
  const items = rows.map((r) => {
    const p = byPost.get(String(r.post_id));
    return {
      id: r.id, post: p ? { id: p.id, slug: p.slug, title: p.title, url: Common.postUrl(p.slug, r.id) } : null,
      author: authors.get(String(r.author_id)) || Shapes.unknownAuthor(r.author_id), body: r.body, status: r.status,
      like_count: r.like_count || 0, created_at: Shapes.iso(r.created_at),
    };
  });
  return { items, next_cursor: next };
}

async function listCommunities(admin, q) {
  const base = [];
  if (q.status !== undefined) { need(['active', 'suspended', 'deleted'].includes(q.status), 400, 'Unknown status'); base.push({ status: q.status }); }
  const s = searchCond(q, ['name', 'slug']);
  if (s) base.push(s);
  const { rows, next_cursor: next } = await Paging.page({
    cols: CREATED, cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: base,
    find: (where, order, lim) => db.ForumCommunity.findAll({ where, order, limit: lim }),
  });
  const items = await Shapes.communityList(rows, admin, { admin: true });
  // Admins see who created each member community (name and handle, not just an id).
  const creators = await Common.loadAuthors(rows.map((r) => r.created_by).filter(Boolean));
  for (const it of items) it.creator = it.created_by ? creators.get(String(it.created_by)) || null : null;
  return { items, next_cursor: next };
}

async function patchCommunity(admin, id, input, ctx = {}) {
  need(isUuid(id), 404, 'Community not found');
  const c = await db.ForumCommunity.findByPk(id);
  need(c && c.status !== 'deleted', 404, 'Community not found');
  const b = input && typeof input === 'object' ? input : {};
  const v = validateCommunity(b, { create: false, hosts: ctx.hosts });
  if (v.error) throw new ForumError(400, v.error);
  const patch = { ...v.value };
  if (b.status !== undefined) { need(['active', 'suspended'].includes(b.status), 400, 'Status must be active or suspended'); patch.status = b.status; }
  if (b.is_official !== undefined) { need(typeof b.is_official === 'boolean', 400, 'is_official must be true or false'); patch.is_official = b.is_official; }
  need(Object.keys(patch).length, 400, 'Nothing to change');
  if (patch.name && patch.name !== c.name) {
    need(!(await db.ForumCommunity.findOne({ where: { name: patch.name, id: { [Op.ne]: c.id } } })), 409, 'A community with that name already exists', 'EXISTS');
  }
  await db.ForumCommunity.update({ ...patch, updated_at: new Date() }, { where: { id: c.id } });
  await Common.audit(admin, 'forum_community_update', 'forum_community', c.id, patch, ctx);
  const [shape] = await Shapes.communityList([await db.ForumCommunity.findByPk(c.id)], admin, { admin: true });
  return shape;
}

async function deleteCommunity(admin, id, ctx = {}) {
  need(isUuid(id), 404, 'Community not found');
  const c = await db.ForumCommunity.findByPk(id);
  need(c && c.status !== 'deleted', 404, 'Community not found');
  need(!c.is_official, 409, 'Official communities cannot be deleted. Suspend it instead.', 'OFFICIAL');
  await db.ForumCommunity.update({ status: 'deleted', updated_at: new Date() }, { where: { id: c.id } });
  await Common.audit(admin, 'forum_community_delete', 'forum_community', c.id, { slug: c.slug }, ctx);
  return { deleted: true };
}

// ---- settings ---------------------------------------------------------------------
const getSettings = () => Common.getSettings();

async function putSettings(admin, input, req) {
  const b = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const changes = {};
  for (const [name, key] of Object.entries(Common.SETTING_KEYS)) {
    if (Object.prototype.hasOwnProperty.call(b, name)) changes[key] = b[name];
  }
  need(Object.keys(changes).length, 400, 'Nothing to save');
  try {
    await Platform.saveSettings(changes, { user: admin, req });
  } catch (e) {
    if (e instanceof Platform.SettingsError) {
      const err = new ForumError(e.status || 400, e.message, 'INVALID_SETTINGS');
      if (e.fields) {
        const rev = Object.fromEntries(Object.entries(Common.SETTING_KEYS).map(([n, k]) => [k, n]));
        err.fields = Object.fromEntries(Object.entries(e.fields).map(([k, m]) => [rev[k] || k, m]));
      }
      throw err;
    }
    throw e;
  }
  return Common.getSettings();
}

module.exports = { stats, listPosts, listComments, listCommunities, patchCommunity, deleteCommunity, getSettings, putSettings };
