/**
 * Public discovery: trending posts / stocks / communities / tags and search.
 * Trending raw rows are cached for a minute (they are the same for everyone);
 * the viewer-specific decoration is added per request.
 */
const { Op } = require('sequelize');
const db = require('../models');
const Common = require('./ForumCommon');
const Shapes = require('./ForumShapes');
const Posts = require('./ForumPostService');
const { ForumError } = require('../utils/forumError');
const Paging = require('../utils/forumPaging');
const { parseForumQuery, likeEscape } = require('../utils/forumValidation');

const CACHE_MS = 60 * 1000;
let cache = null;

function topTags(rows) {
  const counts = new Map();
  for (const r of rows) for (const t of Array.isArray(r.tags) ? r.tags : []) counts.set(t, (counts.get(t) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10).map(([tag, count]) => ({ tag, count }));
}

async function trendingRows() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  const since = new Date(Date.now() - 30 * 86400000);
  const visible = await Common.feedVisibility(null); // anonymous view: public posts in active communities
  const where = { [Op.and]: [...visible, { published_at: { [Op.gte]: since } }] };
  const [posts, stockRows, communities, tags] = await Promise.all([
    db.ForumPost.findAll({ where, order: [['hot_rank', 'DESC'], ['id', 'DESC']], limit: 5 }),
    db.ForumPost.findAll({
      attributes: ['stock_symbol', [db.sequelize.fn('MAX', db.sequelize.col('stock_name')), 'stock_name'], [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'post_count']],
      where: { [Op.and]: [...visible, { published_at: { [Op.gte]: since } }, { stock_symbol: { [Op.ne]: null } }] },
      group: ['stock_symbol'],
      order: [[db.sequelize.literal('post_count'), 'DESC']],
      limit: 5,
    }),
    db.ForumCommunity.findAll({ where: { status: 'active' }, order: [['member_count', 'DESC'], ['id', 'DESC']], limit: 5 }),
    // tags come from public posts only (everyone-visibility, active communities and authors, last 30 days)
    db.ForumPost.findAll({ attributes: ['tags'], where, order: [['published_at', 'DESC']], limit: 2000 }),
  ]);
  const stocks = stockRows.map((r) => {
    const g = (k) => (typeof r.get === 'function' ? r.get(k) : r[k]);
    return { symbol: g('stock_symbol'), name: g('stock_name') || null, post_count: Number(g('post_count')) };
  });
  cache = { at: Date.now(), posts, stocks, communities, tags: topTags(tags) };
  return cache;
}

async function trending(viewer) {
  const c = await trendingRows();
  const [posts, communities] = await Promise.all([Shapes.postSummaries(c.posts, viewer), Shapes.communityList(c.communities, viewer)]);
  return { posts, stocks: c.stocks, communities, tags: c.tags };
}

const SEARCH_TYPES = ['all', 'posts', 'communities', 'users', 'stocks'];

async function search(viewer, q) {
  const text = parseForumQuery(q.q);
  if (!text) throw new ForumError(400, 'Enter 1-60 letters, numbers or spaces to search');
  const type = q.type === undefined ? 'all' : q.type;
  if (!SEARCH_TYPES.includes(type)) throw new ForumError(400, 'Unknown search type');
  const limit = Paging.parseLimit(q.limit, { def: 10, max: 50 });
  const like = { [Op.like]: `%${likeEscape(text)}%` };
  const out = { posts: [], communities: [], users: [], stocks: [], next_cursor: null };
  const want = (t) => type === 'all' || type === t;

  if (want('posts')) {
    const base = await Common.feedVisibility(viewer);
    base.push({ [Op.or]: [{ title: like }, { stock_symbol: text.toUpperCase() }] });
    const { rows, next_cursor: next } = await Paging.page({
      cols: Posts.SORT_COLS.new, cursor: type === 'posts' ? q.cursor : undefined, limit, baseWhere: base,
      find: (where, order, lim) => db.ForumPost.findAll({ where, order, limit: lim }),
    });
    out.posts = await Shapes.postSummaries(rows, viewer);
    if (type === 'posts') out.next_cursor = next;
  }
  if (want('communities')) {
    const rows = await db.ForumCommunity.findAll({
      where: { status: 'active', [Op.or]: [{ name: like }, { slug: { [Op.like]: `%${likeEscape(text.toLowerCase())}%` } }] },
      order: [['member_count', 'DESC'], ['id', 'DESC']], limit,
    });
    out.communities = await Shapes.communityList(rows, viewer);
  }
  if (want('users')) {
    const byHandle = await db.ForumProfile.findAll({ where: { handle: { [Op.like]: `${likeEscape(text.toLowerCase())}%` } }, limit });
    const byName = await db.User.findAll({ where: { display_name: like }, attributes: ['id'], limit });
    const profiles = byName.length ? await db.ForumProfile.findAll({ where: { user_id: { [Op.in]: byName.map((u) => u.id) } }, limit }) : [];
    const ids = [...new Set([...byHandle, ...profiles].map((p) => String(p.user_id)))].slice(0, limit);
    const gone = Common.isForumAdmin(viewer) ? new Set() : await Common.inactiveAmong(ids);
    const authors = await Common.loadAuthors(ids.filter((id) => !gone.has(id)));
    out.users = ids.map((id) => authors.get(id)).filter(Boolean);
  }
  if (want('stocks')) {
    const visible = await Common.feedVisibility(null);
    const rows = await db.ForumPost.findAll({
      attributes: ['stock_symbol', [db.sequelize.fn('MAX', db.sequelize.col('stock_name')), 'stock_name'], [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'post_count']],
      where: { [Op.and]: [...visible, { stock_symbol: { [Op.ne]: null } }, { [Op.or]: [{ stock_symbol: { [Op.like]: `${likeEscape(text.toUpperCase())}%` } }, { stock_name: like }] }] },
      group: ['stock_symbol'],
      order: [[db.sequelize.literal('post_count'), 'DESC']],
      limit,
    });
    out.stocks = rows.map((r) => {
      const g = (k) => (typeof r.get === 'function' ? r.get(k) : r[k]);
      return { symbol: g('stock_symbol'), name: g('stock_name') || null, post_count: Number(g('post_count')) };
    });
  }
  return out;
}

module.exports = { trending, search, _resetCache: () => { cache = null; } };
