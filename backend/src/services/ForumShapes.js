/**
 * Response shapes of the forum API (contract: social-forum-plan.md section 7)
 * and the batch loaders behind them. Lists are decorated with ONE query per
 * kind (authors, communities, the viewer's votes / saves / moderator roles),
 * never one per row.
 */
const { Op } = require('sequelize');
const db = require('../models');
const storage = require('./StorageService');
const Common = require('./ForumCommon');
const { excerptOf } = require('../utils/forumPaging');

const iso = (d) => (d ? new Date(d).toISOString() : null);
const mediaUrl = (key) => (key ? storage.publicUrlForKey(key) : null);
const appUrl = () => String(process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');

function communityShape(c, { viewer, moderators, admin } = {}) {
  const out = {
    id: c.id,
    slug: c.slug,
    name: c.name,
    description: c.description || '',
    rules: Array.isArray(c.rules) ? c.rules : [],
    icon_url: mediaUrl(c.icon_key),
    banner_url: mediaUrl(c.banner_key),
    type: c.type,
    is_official: Boolean(c.is_official),
    member_count: c.member_count || 0,
    post_count: c.post_count || 0,
    created_at: iso(c.created_at),
  };
  if (moderators) out.moderators = moderators;
  if (admin) { out.status = c.status; out.created_by = c.created_by || null; }
  if (viewer) out.viewer = viewer;
  return out;
}

/** Membership info for a list of communities (one query). */
async function communityViewerMap(user, communityIds) {
  const map = new Map();
  if (!user || !communityIds.length) return map;
  const rows = await db.ForumCommunityMember.findAll({ where: { user_id: user.id, community_id: { [Op.in]: communityIds } } });
  for (const r of rows) {
    const member = r.is_member !== false;
    map.set(String(r.community_id), { is_member: member, role: member ? r.role : null, is_banned: Common.banActive(r) });
  }
  return map;
}

async function communityList(rows, user, { admin } = {}) {
  const viewers = await communityViewerMap(user, rows.map((c) => c.id));
  return rows.map((c) => communityShape(c, {
    admin,
    viewer: user ? viewers.get(String(c.id)) || { is_member: false, role: null, is_banned: false } : undefined,
  }));
}

/** Loads authors, communities and the viewer's relations for a set of posts. */
async function buildDeco(rows, viewer) {
  const postIds = rows.map((r) => r.id);
  const communityIds = [...new Set(rows.map((r) => String(r.community_id)))];
  const deco = { viewer, admin: Common.isForumAdmin(viewer), authors: null, communities: new Map(), votes: new Map(), saved: new Set(), moderated: new Set(), following: new Set() };
  if (!rows.length) { deco.authors = new Map(); return deco; }
  const [authors, communities] = await Promise.all([
    Common.loadAuthors(rows.map((r) => r.author_id)),
    db.ForumCommunity.findAll({ where: { id: { [Op.in]: communityIds } } }),
  ]);
  deco.authors = authors;
  deco.communities = new Map(communities.map((c) => [String(c.id), c]));
  if (viewer) {
    const authorIds = [...new Set(rows.map((r) => r.author_id))];
    const [votes, saves, mods, follows] = await Promise.all([
      db.ForumVote.findAll({ where: { user_id: viewer.id, target_type: 'post', target_id: { [Op.in]: postIds } } }),
      db.ForumSavedPost.findAll({ where: { user_id: viewer.id, post_id: { [Op.in]: postIds } } }),
      deco.admin ? [] : db.ForumCommunityMember.findAll({ where: { user_id: viewer.id, community_id: { [Op.in]: communityIds }, role: { [Op.in]: ['owner', 'moderator'] }, is_member: true } }),
      db.ForumFollow.findAll({ where: { follower_id: viewer.id, followee_id: { [Op.in]: authorIds } } }),
    ]);
    deco.following = new Set(follows.map((f) => String(f.followee_id)));
    deco.votes = new Map(votes.map((v) => [String(v.target_id), Number(v.value)]));
    deco.saved = new Set(saves.map((s) => String(s.post_id)));
    deco.moderated = new Set(mods.map((m) => String(m.community_id)));
  }
  return deco;
}

const unknownAuthor = (id) => ({ id: String(id), handle: `user_${String(id).replace(/-/g, '').slice(0, 8)}`, display_name: 'Member', avatar_url: null, role_label: 'Member', verified: false });

function postSummary(p, deco) {
  const community = deco.communities.get(String(p.community_id));
  const att = Array.isArray(p.attachments) ? p.attachments : [];
  const out = {
    id: p.id,
    slug: p.slug,
    url: Common.postUrl(p.slug),
    title: p.title,
    excerpt: excerptOf(p.body),
    community: community
      ? { id: community.id, slug: community.slug, name: community.name, icon_url: mediaUrl(community.icon_key) }
      : { id: p.community_id, slug: null, name: null, icon_url: null },
    author: deco.authors.get(String(p.author_id)) || unknownAuthor(p.author_id),
    post_type: p.post_type,
    stock: p.stock_symbol ? { symbol: p.stock_symbol, name: p.stock_name || null, exchange: p.exchange || null } : null,
    tags: Array.isArray(p.tags) ? p.tags : [],
    score: p.score || 0,
    upvotes: p.upvotes || 0,
    downvotes: p.downvotes || 0,
    comment_count: p.comment_count || 0,
    view_count: p.view_count || 0,
    has_attachments: att.length > 0,
    is_pinned: Boolean(p.is_pinned),
    is_locked: Boolean(p.is_locked),
    status: p.status,
    visibility: p.visibility,
    created_at: iso(p.published_at || p.created_at),
    edited_at: iso(p.edited_at),
  };
  if (deco.viewer) {
    out.viewer = {
      vote: deco.votes.get(String(p.id)) || 0,
      saved: deco.saved.has(String(p.id)),
      is_author: Common.idEq(deco.viewer.id, p.author_id),
      can_moderate: deco.admin || deco.moderated.has(String(p.community_id)),
      following_author: deco.following.has(String(p.author_id)),
    };
  }
  return out;
}

const attachmentShape = (a) => ({
  key: a.key,
  url: a.key.startsWith('private/') ? `/files/view/${a.key}` : storage.publicUrlForKey(a.key),
  name: a.name,
  mimetype: a.mimetype,
  size: a.size == null ? null : a.size,
  kind: a.kind,
});

/** PostSummary + body, links, attachments (private documents only for signed-in viewers) and seo. */
function postFull(p, deco) {
  const out = postSummary(p, deco);
  const att = (Array.isArray(p.attachments) ? p.attachments : [])
    .filter((a) => a && a.key && (deco.viewer || !a.key.startsWith('private/')))
    .map(attachmentShape);
  return {
    ...out,
    body: p.body,
    links: Array.isArray(p.links) ? p.links : [],
    attachments: att,
    seo: {
      title: `${p.title} | Protocall Forum`.slice(0, 70),
      description: excerptOf(p.body, 160),
      canonical: `${appUrl()}${Common.postUrl(p.slug)}`,
    },
  };
}

async function postSummaries(rows, viewer) {
  const deco = await buildDeco(rows, viewer);
  return rows.map((r) => postSummary(r, deco));
}

async function postDetail(row, viewer) {
  const deco = await buildDeco([row], viewer);
  return postFull(row, deco);
}

module.exports = {
  iso, mediaUrl, appUrl, communityShape, communityViewerMap, communityList,
  buildDeco, postSummary, postFull, postSummaries, postDetail, unknownAuthor,
};
