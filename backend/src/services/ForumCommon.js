/**
 * Shared plumbing of the Social Forum: schema guard (503 MIGRATION_PENDING),
 * official-community seeding, settings, forum profiles, authors, community
 * roles and bans, read access to posts, counters and notifications.
 *
 * Roles: "forum admin" = admin / super_admin (effectiveRole). Community
 * moderators are rows in forum_community_members with role owner / moderator.
 * Official communities have no owner, so only forum admins moderate them.
 */
const crypto = require('crypto');
const { Op } = require('sequelize');
const db = require('../models');
const Platform = require('./PlatformSettingsService');
const { effectiveRole, staffRank } = require('../utils/roles');
const { ForumError } = require('../utils/forumError');
const C = require('../utils/forumConstants');
const { isReservedHandle, skeleton } = require('../utils/forumReserved');

const isMissingTable = (e) => /doesn't exist|no such table|ER_NO_SUCH_TABLE|Unknown column/i.test(String(e && e.message));
const pending = () => new ForumError(503, 'The forum needs a pending database update (migration 026).', 'MIGRATION_PENDING');
const isUnique = (e) => Boolean(e) && (e.name === 'SequelizeUniqueConstraintError' || e.code === 'ER_DUP_ENTRY');
const plain = (r) => (r && typeof r.toJSON === 'function' ? r.toJSON() : r);

/** Row lock on a parent row; must be the FIRST statement of a transaction that recounts its children. */
async function lockRow(model, id, transaction) {
  if (transaction && transaction.LOCK) await model.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
}
const lockCommunity = (id, t) => lockRow(db.ForumCommunity, id, t);
const lockPost = (id, t) => lockRow(db.ForumPost, id, t);

/** Runs a query, turning "table not migrated yet" into a 503. */
async function guarded(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ForumError) throw e;
    if (isMissingTable(e)) throw pending();
    throw e;
  }
}

// ---- schema guard + seeding ---------------------------------------------------
const RETRY_MS = 30000;
let schemaState = null; // { ready, checked, at }
let seeded = false;

async function schemaReady() {
  // A positive answer is final; a negative or unknown one is re-checked at most every RETRY_MS.
  if (schemaState && ((schemaState.ready && schemaState.checked) || Date.now() - schemaState.at < RETRY_MS)) return schemaState.ready;
  try {
    const qi = db.sequelize.getQueryInterface();
    await qi.describeTable('forum_communities');
    await qi.describeTable('forum_posts');
    await qi.describeTable('forum_comments');
    schemaState = { ready: true, checked: true, at: Date.now() };
  } catch (e) {
    if (isMissingTable(e)) {
      console.warn('[Forum] forum tables missing; apply migration 026 (or restart the API so sequelize.sync creates them)');
      schemaState = { ready: false, checked: true, at: Date.now() };
    } else {
      schemaState = { ready: true, checked: false, at: Date.now() };
    }
  }
  return schemaState.ready;
}

/** Inserts the official communities that do not exist yet. Safe to run repeatedly. */
async function ensureOfficialCommunities() {
  const existing = await db.ForumCommunity.findAll({ where: { slug: { [Op.in]: C.OFFICIAL_COMMUNITIES.map((c) => c.slug) } } });
  const have = new Set(existing.map((c) => c.slug));
  for (const c of C.OFFICIAL_COMMUNITIES) {
    if (have.has(c.slug)) continue;
    try {
      await db.ForumCommunity.create({
        slug: c.slug, name: c.name, description: c.description, rules: C.DEFAULT_RULES,
        type: 'public', is_official: true, created_by: null, member_count: 0, post_count: 0, status: 'active',
      });
    } catch (e) {
      if (!isUnique(e)) throw e; // another instance (or the migration) got there first
    }
  }
}

/** Express middleware: 503 until the forum tables exist; seeds the official communities once. */
async function requireSchema(_req, res, next) {
  if (!(await schemaReady())) {
    return res.status(503).json({ error: 'The forum is being updated. Please try again later.', code: 'MIGRATION_PENDING' });
  }
  if (!seeded) {
    seeded = true;
    try { await ensureOfficialCommunities(); } catch (e) {
      seeded = false;
      console.error('[Forum] could not ensure official communities:', e.message);
    }
  }
  return next();
}

// ---- settings -----------------------------------------------------------------
const SETTING_KEYS = {
  require_approval_all: 'forum_require_approval_all',
  new_account_review_days: 'forum_new_account_review_days',
  link_filter: 'forum_link_filter',
  blocked_words: 'forum_blocked_words',
  max_posts_per_day: 'forum_max_posts_per_day',
  max_comments_per_hour: 'forum_max_comments_per_hour',
  allow_community_creation: 'forum_allow_community_creation',
  min_account_age_days_to_create_community: 'forum_min_account_age_days_to_create_community',
};

async function getSettings() {
  const all = await Platform.getAll();
  const out = {};
  for (const [name, key] of Object.entries(SETTING_KEYS)) out[name] = all[key];
  return out;
}

// ---- roles ----------------------------------------------------------------------
const isForumAdmin = (user) => Boolean(user) && ['admin', 'super_admin'].includes(effectiveRole(user));
const idEq = (a, b) => a != null && b != null && String(a) === String(b);
const banActive = (m) => Boolean(m && m.banned_until && new Date(m.banned_until) > new Date());

async function membershipOf(userId, communityId) {
  if (!userId) return null;
  return db.ForumCommunityMember.findOne({ where: { community_id: communityId, user_id: userId } });
}

/** What `user` is in `community`: { row, role, is_member, is_banned, can_moderate }. */
async function communityAccess(user, communityId) {
  if (!user) return { row: null, role: null, is_member: false, is_banned: false, can_moderate: false };
  const row = await membershipOf(user.id, communityId);
  const is_member = Boolean(row && row.is_member !== false);
  const role = is_member ? row.role : null;
  return {
    row,
    role,
    is_member,
    is_banned: banActive(row),
    can_moderate: isForumAdmin(user) || role === 'owner' || role === 'moderator',
  };
}

/** The post a viewer may moderate: community moderators (or forum admins). */
async function isCommunityModerator(userId, communityId) {
  const row = await membershipOf(userId, communityId);
  return Boolean(row && row.is_member !== false && (row.role === 'owner' || row.role === 'moderator'));
}

// ---- profiles -------------------------------------------------------------------
function handleBase(user) {
  const raw = String(user.display_name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  let h = raw.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 22);
  if (h.length < 3) h = `member_${h}`.replace(/_$/, '').slice(0, 22);
  return h;
}

/** A handle equal (as a skeleton) to an approved advisor's display name, other than the caller's own. */
async function handleImpersonatesAdvisor(handle, userId) {
  const advisors = await db.Advisor.findAll({ where: { status: 'approved' }, attributes: ['user_id', 'display_name', 'name'], limit: 5000 });
  const h = skeleton(handle);
  return advisors.some((a) => !idEq(a.user_id, userId) && [a.display_name, a.name].some((n) => n && skeleton(n) === h));
}

/** The caller's forum profile; created on first forum action with a unique handle. */
async function ensureProfile(user) {
  const existing = await db.ForumProfile.findOne({ where: { user_id: user.id } });
  if (existing) return existing;
  const base = handleBase(user);
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const handle = attempt === 0 ? base : `${base.slice(0, 22)}_${crypto.randomInt(1000, 99999)}`;
    if (attempt === 0 && (isReservedHandle(handle) || (await handleImpersonatesAdvisor(handle, user.id)) || (await db.ForumProfile.findOne({ where: { handle } })))) continue;
    try {
      return await db.ForumProfile.create({ user_id: user.id, handle, interests: [], favourite_communities: [] });
    } catch (e) {
      if (!isUnique(e)) throw e;
      const mine = await db.ForumProfile.findOne({ where: { user_id: user.id } });
      if (mine) return mine; // a parallel request created it
    }
  }
  throw new ForumError(500, 'Could not create your forum profile');
}

// ---- authors --------------------------------------------------------------------
const ROLE_LABEL = { admin: 'Admin', super_admin: 'Admin', sub_admin: 'Moderator' };

/** Map user id -> Author. Never includes email or any private field. */
async function loadAuthors(ids) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const out = new Map();
  if (!unique.length) return out;
  const [users, profiles, advisors] = await Promise.all([
    db.User.findAll({ where: { id: { [Op.in]: unique } }, attributes: ['id', 'name', 'display_name', 'profile_image_url', 'app_role', 'role'] }),
    db.ForumProfile.findAll({ where: { user_id: { [Op.in]: unique } } }),
    db.Advisor.findAll({ where: { user_id: { [Op.in]: unique }, status: 'approved' }, attributes: ['user_id'] }),
  ]);
  const handles = new Map(profiles.map((p) => [String(p.user_id), p.handle]));
  const advisorIds = new Set(advisors.map((a) => String(a.user_id)));
  for (const u of users) {
    const id = String(u.id);
    const advisor = advisorIds.has(id);
    out.set(id, {
      id,
      handle: handles.get(id) || `user_${id.replace(/-/g, '').slice(0, 8)}`,
      display_name: u.display_name || handles.get(id) || 'Member',
      avatar_url: u.profile_image_url || null,
      role_label: advisor ? C.ADVISOR_LABEL : ROLE_LABEL[effectiveRole(u)] || 'Member',
      verified: advisor,
    });
  }
  return out;
}

// ---- inactive authors (banned / suspended / deactivated accounts) ----------------------------
/** SQL fragment: ids of accounts whose status is not active. COLLATE makes the comparison legal whatever the id column collations are. */
const INACTIVE_USERS_SQL = "(SELECT id COLLATE utf8mb4_unicode_ci FROM users WHERE status IS NOT NULL AND status <> 'active')";

/** Of `ids`, the ones whose account is not active (one query, no cap). */
async function inactiveAmong(ids) {
  const unique = [...new Set((ids || []).filter(Boolean).map(String))];
  if (!unique.length) return new Set();
  const rows = await db.User.findAll({ where: { id: { [Op.in]: unique } }, attributes: ['id', 'status'] });
  return new Set(rows.filter((u) => u.status && u.status !== 'active').map((u) => String(u.id)));
}

// ---- counters -------------------------------------------------------------------
async function recountPostComments(postId, transaction) {
  const n = await db.ForumComment.count({ where: { post_id: postId, status: 'published' }, transaction });
  await db.ForumPost.update({ comment_count: n, updated_at: new Date() }, { where: { id: postId }, transaction });
  return n;
}

async function recountCommunityPosts(communityId, transaction) {
  const n = await db.ForumPost.count({ where: { community_id: communityId, status: 'published' }, transaction });
  await db.ForumCommunity.update({ post_count: n, updated_at: new Date() }, { where: { id: communityId }, transaction });
  return n;
}

async function recountMembers(communityId, transaction) {
  const n = await db.ForumCommunityMember.count({ where: { community_id: communityId, is_member: true }, transaction });
  await db.ForumCommunity.update({ member_count: n, updated_at: new Date() }, { where: { id: communityId }, transaction });
  return n;
}

// ---- reading ----------------------------------------------------------------------
async function isFollowing(followerId, followeeId) {
  if (!followerId || !followeeId) return false;
  return Boolean(await db.ForumFollow.findOne({ where: { follower_id: followerId, followee_id: followeeId } }));
}

async function followeeIds(userId, cap = 2000) {
  const rows = await db.ForumFollow.findAll({ where: { follower_id: userId }, order: [['created_at', 'DESC']], limit: cap });
  return rows.map((r) => r.followee_id);
}

/** May `viewer` (possibly null) read this post? `community` is its loaded community. */
async function canReadPost(viewer, post, community) {
  const isAuthor = Boolean(viewer) && idEq(viewer.id, post.author_id);
  const admin = isForumAdmin(viewer);
  if (post.status === 'draft' || post.status === 'deleted') return isAuthor;
  if (post.status === 'pending' || post.status === 'removed') {
    if (isAuthor || admin) return true;
    return viewer ? isCommunityModerator(viewer.id, post.community_id) : false;
  }
  if (post.status !== 'published') return false;
  if (community && community.status !== 'active' && !admin) return false;
  if (!admin && !isAuthor && (await inactiveAmong([post.author_id])).size) return false;
  if (post.visibility !== 'followers') return true;
  if (isAuthor || admin) return true;
  return isFollowing(viewer && viewer.id, post.author_id);
}

/** where-conditions (for Op.and) limiting a feed to what `viewer` may read. */
async function feedVisibility(viewer) {
  const conds = [{ status: 'published' }];
  const hidden = await db.ForumCommunity.findAll({ where: { status: { [Op.ne]: 'active' } }, attributes: ['id'] });
  if (hidden.length && !isForumAdmin(viewer)) conds.push({ community_id: { [Op.notIn]: hidden.map((c) => c.id) } });
  if (isForumAdmin(viewer)) return conds;
  // anti-join on users.status, so there is no id list to build or cap
  conds.push({ author_id: { [Op.notIn]: db.sequelize.literal(INACTIVE_USERS_SQL) } });
  if (!viewer) { conds.push({ visibility: 'everyone' }); return conds; }
  const followees = await followeeIds(viewer.id);
  conds.push({ [Op.or]: [{ visibility: 'everyone' }, { author_id: { [Op.in]: [viewer.id, ...followees] } }] });
  return conds;
}

const FORUM_FILE_RE = /^private\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/forum\/[^/]+$/i;

/**
 * Extra read rule for /files/view and /files/signed-url, applied after the
 * owner / staff rule has failed: a private forum attachment is readable by a
 * SIGNED-IN member who may read a published post that references the key
 * (the key's uid segment must be the post's author). Guests never read it.
 */
async function canReadForumAttachment(key, user) {
  const m = FORUM_FILE_RE.exec(String(key || ''));
  if (!m || !user || !user.id || String(key).includes('..')) return false;
  try {
    const candidates = await db.ForumPost.findAll({
      where: {
        author_id: m[1],
        status: 'published',
        [Op.and]: [db.sequelize.where(db.sequelize.fn('JSON_SEARCH', db.sequelize.col('attachments'), 'one', key, null, '$[*].key'), { [Op.ne]: null })],
      },
      limit: 20,
    });
    for (const post of candidates) {
      // JSON_SEARCH treats % and _ as wildcards: the exact comparison is the real check.
      if (!(Array.isArray(post.attachments) && post.attachments.some((a) => a && a.key === key))) continue;
      const community = await db.ForumCommunity.findByPk(post.community_id);
      if (community && (await canReadPost(user, post, community))) return true;
    }
  } catch (e) {
    console.error('[Forum] attachment access check failed:', e.message);
  }
  return false;
}

/** 403 BANNED when the member is banned from the community (votes, likes, saves, edits). */
async function assertNotBanned(user, communityId) {
  const access = await communityAccess(user, communityId);
  if (access.is_banned) throw new ForumError(403, 'You are banned from this community', 'BANNED');
  return access;
}

/** True when content was removed by platform staff (moderated_by is a forum admin). */
async function removedByStaff(row) {
  if (!row) return false;
  // A removed row nobody is recorded against was removed by the platform (Content Moderation without an actor).
  if (!row.moderated_by) return row.status === 'removed';
  const u = await db.User.findByPk(row.moderated_by, { attributes: ['id', 'app_role', 'role'] });
  return staffRank(u) > 0;
}

/** Throws 404 for a post this viewer may not see (never says why). */
async function loadReadablePost(viewer, where) {
  const post = await db.ForumPost.findOne({ where });
  if (!post) throw new ForumError(404, 'Post not found');
  const community = await db.ForumCommunity.findByPk(post.community_id);
  if (!community || !(await canReadPost(viewer, post, community))) throw new ForumError(404, 'Post not found');
  return { post, community };
}

// ---- notifications -----------------------------------------------------------------
/** Best-effort in-app notification (+ websocket push). Never throws, never notifies yourself. */
async function notify(ctx, userId, { type, title, message, action_url: actionUrl, data, actorId }) {
  if (!userId || (actorId && idEq(userId, actorId))) return null;
  try {
    const n = await db.Notification.create({
      user_id: userId, type, title: String(title).slice(0, 200), message: String(message).slice(0, 500),
      is_read: false, priority: 'normal', data: data || null, action_url: actionUrl || null,
    });
    const ws = ctx && ctx.ws;
    if (ws && typeof ws.sendToUser === 'function') {
      ws.sendToUser(userId, { type: 'notification', notification: n && typeof n.toJSON === 'function' ? n.toJSON() : n });
    }
    return n;
  } catch (e) {
    console.error('[Forum] notification failed:', e.message);
    return null;
  }
}

/** Audit trail for moderator / admin actions (best effort). */
async function audit(actor, action, entityType, entityId, details, ctx = {}) {
  try {
    await db.AuditLog.create({
      user_id: actor.id, action, entity_type: entityType, entity_id: entityId,
      new_data: details || null, description: `${action} ${entityType}`.slice(0, 500),
      ip_address: ctx.ip ? String(ctx.ip).slice(0, 45) : null,
      user_agent: ctx.userAgent ? String(ctx.userAgent).slice(0, 255) : null,
    });
  } catch (e) {
    console.error('[Forum] audit write failed:', e.message);
  }
}

const postUrl = (slug, commentId) => `/forum/post/${slug}${commentId ? `#comment-${commentId}` : ''}`;
const accountAgeDays = (user) => {
  const created = user && (user.createdAt || user.created_at);
  if (!created) return null;
  return (Date.now() - new Date(created).getTime()) / 86400000;
};

module.exports = {
  ForumError, guarded, isUnique, plain, pending, lockCommunity, lockPost,
  requireSchema, schemaReady, ensureOfficialCommunities,
  getSettings, SETTING_KEYS,
  isForumAdmin, idEq, banActive, membershipOf, communityAccess, isCommunityModerator,
  ensureProfile, loadAuthors,
  recountPostComments, recountCommunityPosts, recountMembers,
  isFollowing, followeeIds, canReadPost, canReadForumAttachment, inactiveAmong, INACTIVE_USERS_SQL, assertNotBanned, removedByStaff, handleImpersonatesAdvisor, feedVisibility, loadReadablePost,
  notify, audit, postUrl, accountAgeDays,
  _reset: () => { schemaState = null; seeded = false; },
};
