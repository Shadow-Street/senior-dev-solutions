/**
 * Forum profiles and follows. A profile (unique handle) is created on a
 * member's first forum action; `GET /users/:handle` is public.
 */
const { Op } = require('sequelize');
const db = require('../models');
const Common = require('./ForumCommon');
const Shapes = require('./ForumShapes');
const { ForumError } = require('../utils/forumError');
const C = require('../utils/forumConstants');
const Paging = require('../utils/forumPaging');
const { validateProfile } = require('../utils/forumValidation');
const { isReservedHandle } = require('../utils/forumReserved');

const need = (cond, status, message, code) => { if (!cond) throw new ForumError(status, message, code); };

async function profileByHandle(handle) {
  need(typeof handle === 'string' && C.HANDLE_RE.test(handle.toLowerCase()), 404, 'Member not found');
  const profile = await db.ForumProfile.findOne({ where: { handle: handle.toLowerCase() } });
  need(profile, 404, 'Member not found');
  return profile;
}

async function counts(userId) {
  const [posts, comments, followers, following] = await Promise.all([
    db.ForumPost.count({ where: { author_id: userId, status: 'published', visibility: 'everyone' } }),
    db.ForumComment.count({ where: { author_id: userId, status: 'published' } }),
    db.ForumFollow.count({ where: { followee_id: userId } }),
    db.ForumFollow.count({ where: { follower_id: userId } }),
  ]);
  return { posts, comments, followers, following };
}

async function profileShape(profile, viewer) {
  const [authors, c, user] = await Promise.all([
    Common.loadAuthors([profile.user_id]),
    counts(profile.user_id),
    db.User.findByPk(profile.user_id),
  ]);
  const out = {
    author: authors.get(String(profile.user_id)) || Shapes.unknownAuthor(profile.user_id),
    bio: profile.bio || '',
    interests: Array.isArray(profile.interests) ? profile.interests : [],
    joined_at: Shapes.iso((user && (user.createdAt || user.created_at)) || profile.created_at),
    counts: c,
  };
  if (viewer) {
    out.viewer = { is_self: Common.idEq(viewer.id, profile.user_id), is_following: await Common.isFollowing(viewer.id, profile.user_id) };
  }
  return out;
}

/** Profile row of a member whose account is active (forum admins see every account). */
async function visibleProfile(viewer, handle) {
  const profile = await profileByHandle(handle);
  const hidden = !Common.isForumAdmin(viewer) && (await Common.inactiveAmong([profile.user_id])).size > 0;
  need(!hidden, 404, 'Member not found');
  return profile;
}

async function getProfile(viewer, handle) {
  return profileShape(await visibleProfile(viewer, handle), viewer);
}

/** The caller's own profile plus their favourite communities (slugs). */
async function me(user) {
  const profile = await Common.ensureProfile(user);
  const shape = await profileShape(profile, user);
  const ids = Array.isArray(profile.favourite_communities) ? profile.favourite_communities : [];
  const communities = ids.length ? await db.ForumCommunity.findAll({ where: { id: { [Op.in]: ids }, status: 'active' } }) : [];
  const order = new Map(ids.map((id, i) => [String(id), i]));
  const slugs = communities.sort((a, b) => order.get(String(a.id)) - order.get(String(b.id))).map((c) => c.slug);
  return { ...shape, favourite_communities: slugs };
}

async function updateMe(user, input) {
  const v = validateProfile(input);
  if (v.error) throw new ForumError(400, v.error);
  const profile = await Common.ensureProfile(user);
  const patch = { ...v.value, updated_at: new Date() };
  if (patch.handle && patch.handle !== profile.handle) {
    need(Common.isForumAdmin(user) || !(isReservedHandle(patch.handle) || (await Common.handleImpersonatesAdvisor(patch.handle, user.id))), 400, 'That handle is not available', 'HANDLE_RESERVED');
    need(!(await db.ForumProfile.findOne({ where: { handle: patch.handle } })), 409, 'That handle is taken', 'HANDLE_TAKEN');
  }
  try {
    await db.ForumProfile.update(patch, { where: { id: profile.id } });
  } catch (e) {
    if (Common.isUnique(e)) throw new ForumError(409, 'That handle is taken', 'HANDLE_TAKEN');
    throw e;
  }
  return me(user);
}

async function follow(user, handle, on, ctx = {}) {
  const target = await profileByHandle(handle);
  need(!Common.idEq(user.id, target.user_id), 400, 'You cannot follow yourself');
  const targetUser = await db.User.findByPk(target.user_id);
  need(targetUser, 404, 'Member not found');
  const mine = await Common.ensureProfile(user);
  const key = { follower_id: user.id, followee_id: target.user_id };
  let created = false;
  if (on) {
    if (!(await db.ForumFollow.findOne({ where: key }))) {
      try { await db.ForumFollow.create({ ...key, created_at: new Date() }); created = true; } catch (e) { if (!Common.isUnique(e)) throw e; }
    }
  } else {
    await db.ForumFollow.destroy({ where: key });
  }
  // One notification per follower -> followee pair, however often the follow is toggled.
  const already = created && (await db.Notification.findOne({
    where: { user_id: target.user_id, type: 'forum_follow', [Op.and]: [db.sequelize.where(db.sequelize.fn('JSON_UNQUOTE', db.sequelize.fn('JSON_EXTRACT', db.sequelize.col('data'), '$.follower_id')), String(user.id))] },
  }));
  if (created && !already) {
    await Common.notify(ctx, target.user_id, {
      type: 'forum_follow', title: 'You have a new follower', message: `${user.display_name || 'Someone'} started following you.`,
      action_url: `/forum/u/${mine.handle}`, data: { follower_id: user.id }, actorId: user.id,
    });
  }
  const followers = await db.ForumFollow.count({ where: { followee_id: target.user_id } });
  return { following: on, followers };
}

async function relationList(viewer, handle, q, { side }) {
  const target = await profileByHandle(handle);
  const cols = [{ field: 'created_at', dir: 'DESC', type: 'date' }, { field: 'id', dir: 'DESC', type: 'uuid' }];
  const where = side === 'followers' ? { followee_id: target.user_id } : { follower_id: target.user_id };
  const { rows, next_cursor: next } = await Paging.page({
    cols, cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: [where],
    find: (w, order, lim) => db.ForumFollow.findAll({ where: w, order, limit: lim }),
  });
  const authors = await Common.loadAuthors(rows.map((r) => (side === 'followers' ? r.follower_id : r.followee_id)));
  const gone = Common.isForumAdmin(viewer) ? new Set() : await Common.inactiveAmong(rows.map((r) => (side === 'followers' ? r.follower_id : r.followee_id)));
  const items = rows.map((r) => (side === 'followers' ? r.follower_id : r.followee_id)).filter((id) => !gone.has(String(id))).map((id) => authors.get(String(id))).filter(Boolean);
  return { items, next_cursor: next };
}

module.exports = {
  profileByHandle, visibleProfile, getProfile, me, updateMe, follow,
  followers: (viewer, handle, q) => relationList(viewer, handle, q, { side: 'followers' }),
  following: (viewer, handle, q) => relationList(viewer, handle, q, { side: 'following' }),
};
