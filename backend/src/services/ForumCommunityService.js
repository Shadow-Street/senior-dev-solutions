/**
 * Forum communities: browse, create (any member), edit, join / leave,
 * favourites, community bans and moderators.
 *
 * Roles live in forum_community_members (owner / moderator / member). Official
 * communities (is_official, no owner) are moderated by forum admins only.
 * Counters (member_count) are recounted from the rows in the same transaction.
 */
const { Op } = require('sequelize');
const db = require('../models');
const Common = require('./ForumCommon');
const Shapes = require('./ForumShapes');
const { ForumError } = require('../utils/forumError');
const C = require('../utils/forumConstants');
const Paging = require('../utils/forumPaging');
const { isReservedCommunityName } = require('../utils/forumReserved');
const { validateCommunity, cleanLine, likeEscape, parseForumQuery } = require('../utils/forumValidation');

const D = (field, type, dir = 'DESC') => ({ field, dir, type });
const COLS = {
  popular: [D('member_count', 'number'), D('id', 'uuid')],
  new: [D('created_at', 'date'), D('id', 'uuid')],
  name: [D('name', 'string', 'ASC'), D('id', 'uuid', 'ASC')],
};
const need = (cond, status, message, code) => { if (!cond) throw new ForumError(status, message, code); };
const isUuid = (v) => typeof v === 'string' && C.UUID_RE.test(v);
const FIVE_YEARS_MS = 5 * 365 * 86400000;

async function bySlug(slug, { allowInactive = false, viewer = null } = {}) {
  need(typeof slug === 'string' && C.SLUG_RE.test(slug), 404, 'Community not found');
  const c = await db.ForumCommunity.findOne({ where: { slug } });
  need(c && c.status !== 'deleted', 404, 'Community not found');
  need(c.status === 'active' || allowInactive || Common.isForumAdmin(viewer), 404, 'Community not found');
  return c;
}

async function list(viewer, q) {
  const sort = q.sort === undefined ? 'popular' : q.sort;
  need(Object.prototype.hasOwnProperty.call(COLS, sort), 400, 'Unknown sort');
  const base = [{ status: 'active' }];
  if (q.q !== undefined) {
    const text = parseForumQuery(q.q);
    need(text, 400, 'Invalid search');
    base.push({ [Op.or]: [{ name: { [Op.like]: `%${likeEscape(text)}%` } }, { slug: { [Op.like]: `%${likeEscape(text.toLowerCase())}%` } }] });
  }
  const { rows, next_cursor: next } = await Paging.page({
    cols: COLS[sort], cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: base,
    find: (where, order, lim) => db.ForumCommunity.findAll({ where, order, limit: lim }),
  });
  return { items: await Shapes.communityList(rows, viewer), next_cursor: next };
}

async function moderatorsOf(communityId, limit = 10) {
  const rows = await db.ForumCommunityMember.findAll({
    where: { community_id: communityId, role: { [Op.in]: ['owner', 'moderator'] }, is_member: true },
    order: [['joined_at', 'ASC']], limit,
  });
  const authors = await Common.loadAuthors(rows.map((r) => r.user_id));
  const gone = await Common.inactiveAmong(rows.map((r) => r.user_id));
  return rows.filter((r) => !gone.has(String(r.user_id)) && authors.has(String(r.user_id)))
    .map((r) => ({ ...authors.get(String(r.user_id)), community_role: r.role }));
}

async function detail(viewer, slug) {
  const c = await bySlug(slug, { viewer });
  const [moderators, viewers] = await Promise.all([moderatorsOf(c.id), Shapes.communityViewerMap(viewer, [c.id])]);
  return Shapes.communityShape(c, {
    moderators,
    viewer: viewer ? viewers.get(String(c.id)) || { is_member: false, role: null, is_banned: false } : undefined,
  });
}

async function members(viewer, slug, q) {
  const c = await bySlug(slug, { viewer });
  const base = [{ community_id: c.id, is_member: true }];
  if (q.role !== undefined) {
    need(q.role === 'moderator', 400, 'Unknown role filter');
    base.push({ role: { [Op.in]: ['owner', 'moderator'] } });
  }
  const cols = [D('joined_at', 'date', 'ASC'), D('id', 'uuid', 'ASC')];
  const { rows, next_cursor: next } = await Paging.page({
    cols, cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: base,
    find: (where, order, lim) => db.ForumCommunityMember.findAll({ where, order, limit: lim }),
  });
  const authors = await Common.loadAuthors(rows.map((r) => r.user_id));
  const gone = Common.isForumAdmin(viewer) ? new Set() : await Common.inactiveAmong(rows.map((r) => r.user_id));
  const items = rows.filter((r) => !gone.has(String(r.user_id))).map((r) => (authors.has(String(r.user_id)) ? { ...authors.get(String(r.user_id)), role: r.role, joined_at: Shapes.iso(r.joined_at) } : null)).filter(Boolean);
  return { items, next_cursor: next };
}

async function create(user, input, ctx = {}) {
  const settings = await Common.getSettings();
  need(settings.allow_community_creation, 403, 'Creating communities is switched off at the moment', 'CREATION_DISABLED');
  const age = Common.accountAgeDays(user);
  const minAge = Number(settings.min_account_age_days_to_create_community) || 0;
  need(Common.isForumAdmin(user) || minAge === 0 || age === null || age >= minAge, 403, `Your account must be ${minAge} days old to create a community`, 'ACCOUNT_TOO_NEW');
  const v = validateCommunity(input, { create: true, hosts: ctx.hosts });
  if (v.error) throw new ForumError(400, v.error);
  need(Common.isForumAdmin(user) || !(isReservedCommunityName(v.value.name) || isReservedCommunityName(v.value.slug)), 400, 'That community name is reserved', 'RESERVED_NAME');
  const owned = await db.ForumCommunity.count({ where: { created_by: user.id, status: { [Op.ne]: 'deleted' } } });
  need(Common.isForumAdmin(user) || owned < C.MAX_COMMUNITIES_PER_USER, 429, `You can create at most ${C.MAX_COMMUNITIES_PER_USER} communities`, 'COMMUNITY_LIMIT');
  const clash = await db.ForumCommunity.findOne({ where: { [Op.or]: [{ slug: v.value.slug }, { name: v.value.name }] } });
  need(!clash, 409, 'A community with that name or address already exists', 'EXISTS');
  await Common.ensureProfile(user);

  let row;
  try {
    row = await db.sequelize.transaction(async (t) => {
      const created = await db.ForumCommunity.create({
        ...v.value, is_official: false, created_by: user.id, member_count: 1, post_count: 0, status: 'active',
        rules: v.value.rules.length ? v.value.rules : C.DEFAULT_RULES, created_at: new Date(), updated_at: new Date(),
      }, { transaction: t });
      await db.ForumCommunityMember.create({ community_id: created.id, user_id: user.id, role: 'owner', is_member: true, joined_at: new Date() }, { transaction: t });
      return created;
    });
  } catch (e) {
    if (Common.isUnique(e)) throw new ForumError(409, 'A community with that name or address already exists', 'EXISTS');
    throw e;
  }
  return detail(user, row.slug);
}

async function update(user, slug, input, ctx = {}) {
  const c = await bySlug(slug, { viewer: user });
  const access = await Common.communityAccess(user, c.id);
  need(access.can_moderate, 403, 'Only the moderators of this community can edit it');
  const admin = Common.isForumAdmin(user);
  need(!c.is_official || admin, 403, 'Official communities are managed by the Protocall team');
  const v = validateCommunity(input, { create: false, hosts: ctx.hosts });
  if (v.error) throw new ForumError(400, v.error);
  const patch = { ...v.value };
  need(!(('name' in patch || 'type' in patch) && !(admin || access.role === 'owner')), 403, 'Only the owner can rename the community or change its type');
  if (patch.name && patch.name !== c.name) {
    need(admin || !isReservedCommunityName(patch.name), 400, 'That community name is reserved', 'RESERVED_NAME');
    need(!(await db.ForumCommunity.findOne({ where: { name: patch.name, id: { [Op.ne]: c.id } } })), 409, 'A community with that name already exists', 'EXISTS');
  }
  try {
    await db.ForumCommunity.update({ ...patch, updated_at: new Date() }, { where: { id: c.id } });
  } catch (e) {
    if (Common.isUnique(e)) throw new ForumError(409, 'A community with that name already exists', 'EXISTS');
    throw e;
  }
  return detail(user, c.slug);
}

async function join(user, slug) {
  const c = await bySlug(slug);
  const access = await Common.communityAccess(user, c.id);
  need(!access.is_banned, 403, 'You are banned from this community', 'BANNED');
  await Common.ensureProfile(user);
  return db.sequelize.transaction(async (t) => {
    await Common.lockCommunity(c.id, t);
    if (!access.is_member) {
      try {
        if (access.row) await db.ForumCommunityMember.update({ is_member: true, role: 'member', joined_at: new Date(), updated_at: new Date() }, { where: { id: access.row.id }, transaction: t });
        else await db.ForumCommunityMember.create({ community_id: c.id, user_id: user.id, role: 'member', is_member: true, joined_at: new Date() }, { transaction: t });
      } catch (e) { if (!Common.isUnique(e)) throw e; }
    }
    const member_count = await Common.recountMembers(c.id, t);
    return { is_member: true, member_count };
  });
}

async function leave(user, slug) {
  const c = await bySlug(slug, { allowInactive: true });
  const access = await Common.communityAccess(user, c.id);
  need(access.role !== 'owner', 400, 'The owner cannot leave the community', 'OWNER_CANNOT_LEAVE');
  return db.sequelize.transaction(async (t) => {
    await Common.lockCommunity(c.id, t);
    if (access.row) {
      if (Common.banActive(access.row)) await db.ForumCommunityMember.update({ is_member: false, role: 'member', updated_at: new Date() }, { where: { id: access.row.id }, transaction: t });
      else await db.ForumCommunityMember.destroy({ where: { id: access.row.id }, transaction: t });
    }
    const member_count = await Common.recountMembers(c.id, t);
    return { is_member: false, member_count };
  });
}

async function setFavourite(user, slug, on) {
  const c = await bySlug(slug);
  const profile = await Common.ensureProfile(user);
  const current = Array.isArray(profile.favourite_communities) ? profile.favourite_communities.map(String) : [];
  let next = current.filter((id) => id !== String(c.id));
  if (on) {
    need(next.length < C.MAX_FAVOURITES, 400, `You can favourite at most ${C.MAX_FAVOURITES} communities`);
    next = [...next, String(c.id)];
  }
  await db.ForumProfile.update({ favourite_communities: next, updated_at: new Date() }, { where: { id: profile.id } });
  return { favourite: on, favourite_communities: next };
}

// ---- bans and moderators ----------------------------------------------------------
async function ban(actor, slug, targetId, input, ctx = {}) {
  const c = await bySlug(slug, { viewer: actor, allowInactive: true });
  need(isUuid(targetId), 404, 'User not found');
  const access = await Common.communityAccess(actor, c.id);
  need(access.can_moderate, 403, 'Only the moderators of this community can ban members');
  need(!Common.idEq(actor.id, targetId), 400, 'You cannot ban yourself');
  const target = await db.User.findByPk(targetId, { attributes: ['id', 'name', 'display_name', 'app_role', 'role'] });
  need(target, 404, 'User not found');
  need(!Common.isForumAdmin(target), 403, 'Administrators cannot be banned from a community');
  const row = await Common.membershipOf(targetId, c.id);
  const targetRole = row && row.is_member !== false ? row.role : null;
  need(targetRole !== 'owner', 403, 'The owner cannot be banned');
  need(targetRole !== 'moderator' || Common.isForumAdmin(actor) || access.role === 'owner', 403, 'Only the owner can ban a moderator');

  const b = input && typeof input === 'object' ? input : {};
  const reason = cleanLine(b.reason);
  need(reason && reason.length >= 3 && reason.length <= 300, 400, 'Give a reason (3-300 characters)');
  let until = C.PERMANENT_BAN;
  if (b.until !== undefined && b.until !== null && b.until !== '') {
    const d = new Date(b.until);
    need(typeof b.until === 'string' && !Number.isNaN(d.getTime()) && d > new Date() && d.getTime() - Date.now() <= FIVE_YEARS_MS, 400, 'The ban end date must be in the future and within 5 years');
    until = d;
  }
  await db.sequelize.transaction(async (t) => {
    await Common.lockCommunity(c.id, t);
    if (row) {
      await db.ForumCommunityMember.update({ is_member: false, role: 'member', banned_until: until, ban_reason: reason, banned_by: actor.id, updated_at: new Date() }, { where: { id: row.id }, transaction: t });
    } else {
      await db.ForumCommunityMember.create({ community_id: c.id, user_id: targetId, role: 'member', is_member: false, banned_until: until, ban_reason: reason, banned_by: actor.id }, { transaction: t });
    }
    await Common.recountMembers(c.id, t);
  });
  // Only people who were members hear about it, in generic words: the free-text reason stays in ban_reason and the audit log.
  if (targetRole) {
    await Common.notify(ctx, targetId, {
      type: 'forum_banned', title: 'Community restriction', message: 'Your access to a community was restricted by its moderators.',
      action_url: `/forum/community/${c.slug}`, data: { community_id: c.id }, actorId: actor.id,
    });
  }
  await Common.audit(actor, 'forum_community_ban', 'forum_community', c.id, { user_id: targetId, until, reason }, ctx);
  return { banned: true, banned_until: until.toISOString() };
}

/**
 * Current bans in a community, for its moderators (and forum admins) only:
 * the Author, until when, the reason and who banned. Expired bans are left out.
 */
async function bans(viewer, slug, q = {}) {
  need(viewer && viewer.id, 401, 'Sign in to continue');
  const c = await bySlug(slug, { viewer, allowInactive: true });
  const access = await Common.communityAccess(viewer, c.id);
  need(access.can_moderate, 403, 'Only the moderators of this community can see its bans');
  const cols = [D('banned_until', 'date', 'ASC'), D('id', 'uuid', 'ASC')];
  const { rows, next_cursor: next } = await Paging.page({
    cols, cursor: q.cursor, limit: Paging.parseLimit(q.limit),
    baseWhere: [{ community_id: c.id, banned_until: { [Op.gt]: new Date() } }],
    find: (where, order, lim) => db.ForumCommunityMember.findAll({ where, order, limit: lim }),
  });
  const authors = await Common.loadAuthors([...rows.map((r) => r.user_id), ...rows.map((r) => r.banned_by).filter(Boolean)]);
  const items = rows
    .filter((r) => authors.has(String(r.user_id)))
    .map((r) => ({
      user: authors.get(String(r.user_id)),
      banned_until: Shapes.iso(r.banned_until),
      permanent: new Date(r.banned_until).getTime() >= C.PERMANENT_BAN.getTime(),
      reason: r.ban_reason || null,
      banned_by: r.banned_by && authors.has(String(r.banned_by)) ? authors.get(String(r.banned_by)) : null,
    }));
  return { items, next_cursor: next };
}

async function unban(actor, slug, targetId, ctx = {}) {
  const c = await bySlug(slug, { viewer: actor, allowInactive: true });
  need(isUuid(targetId), 404, 'User not found');
  const access = await Common.communityAccess(actor, c.id);
  need(access.can_moderate, 403, 'Only the moderators of this community can lift bans');
  const row = await Common.membershipOf(targetId, c.id);
  need(row && row.banned_until, 404, 'This member is not banned');
  await db.sequelize.transaction(async (t) => {
    await Common.lockCommunity(c.id, t);
    if (row.is_member === false) await db.ForumCommunityMember.destroy({ where: { id: row.id }, transaction: t });
    else await db.ForumCommunityMember.update({ banned_until: null, ban_reason: null, banned_by: null, updated_at: new Date() }, { where: { id: row.id }, transaction: t });
  });
  await Common.audit(actor, 'forum_community_unban', 'forum_community', c.id, { user_id: targetId }, ctx);
  return { banned: false };
}

async function addModerator(actor, slug, input, ctx = {}) {
  const c = await bySlug(slug, { viewer: actor });
  const access = await Common.communityAccess(actor, c.id);
  need(Common.isForumAdmin(actor) || access.role === 'owner', 403, 'Only the owner can add moderators');
  const targetId = input && input.user_id;
  need(isUuid(targetId), 400, 'Choose a member');
  const target = await db.User.findByPk(targetId, { attributes: ['id', 'name', 'display_name', 'status'] });
  need(target && (!target.status || target.status === 'active'), 404, 'User not found');
  const row = await Common.membershipOf(targetId, c.id);
  need(row && row.is_member !== false, 409, 'Only existing members of the community can be made moderators', 'NOT_A_MEMBER');
  need(!Common.banActive(row), 409, 'This user is banned from the community', 'BANNED');
  need(!(row && row.role === 'owner'), 409, 'The owner is already a moderator');
  const mods = await db.ForumCommunityMember.count({ where: { community_id: c.id, role: 'moderator', is_member: true } });
  need(row && row.role === 'moderator' || mods < C.MAX_MODERATORS, 409, `A community can have at most ${C.MAX_MODERATORS} moderators`, 'MODERATOR_LIMIT');
  await Common.ensureProfile(target);
  await db.sequelize.transaction(async (t) => {
    await Common.lockCommunity(c.id, t);
    if (row) await db.ForumCommunityMember.update({ role: 'moderator', is_member: true, updated_at: new Date() }, { where: { id: row.id }, transaction: t });
    else await db.ForumCommunityMember.create({ community_id: c.id, user_id: targetId, role: 'moderator', is_member: true, joined_at: new Date() }, { transaction: t });
    await Common.recountMembers(c.id, t);
  });
  await Common.notify(ctx, targetId, {
    type: 'forum_moderator', title: `You are now a moderator of ${c.name}`, message: 'You can review posts and manage members of this community.',
    action_url: `/forum/community/${c.slug}`, data: { community_id: c.id }, actorId: actor.id,
  });
  await Common.audit(actor, 'forum_moderator_add', 'forum_community', c.id, { user_id: targetId }, ctx);
  return { moderators: await moderatorsOf(c.id) };
}

async function removeModerator(actor, slug, targetId, ctx = {}) {
  const c = await bySlug(slug, { viewer: actor });
  need(isUuid(targetId), 404, 'User not found');
  const access = await Common.communityAccess(actor, c.id);
  need(Common.isForumAdmin(actor) || access.role === 'owner', 403, 'Only the owner can remove moderators');
  const row = await Common.membershipOf(targetId, c.id);
  need(row && row.role === 'moderator', 404, 'This user is not a moderator');
  await db.ForumCommunityMember.update({ role: 'member', updated_at: new Date() }, { where: { id: row.id } });
  await Common.audit(actor, 'forum_moderator_remove', 'forum_community', c.id, { user_id: targetId }, ctx);
  return { moderators: await moderatorsOf(c.id) };
}

module.exports = { list, detail, members, create, update, join, leave, setFavourite, ban, bans, unban, addModerator, removeModerator, bySlug, moderatorsOf };
