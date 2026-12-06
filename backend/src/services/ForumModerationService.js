/**
 * Community moderation: approve / remove / restore / pin / lock posts, remove
 * / restore comments, and the moderation queue (pending posts + open reports).
 *
 * Who may act: forum admins on everything; owner / moderator rows on their own
 * community. A moderator cannot remove an administrator's content. Removal is
 * a soft status change ('removed'); nothing is deleted. Reports on the same
 * content are closed when it is removed.
 */
const { Op } = require('sequelize');
const db = require('../models');
const Common = require('./ForumCommon');
const Shapes = require('./ForumShapes');
const Posts = require('./ForumPostService');
const { ForumError } = require('../utils/forumError');
const C = require('../utils/forumConstants');
const Paging = require('../utils/forumPaging');
const { cleanLine } = require('../utils/forumValidation');

const need = (cond, status, message, code) => { if (!cond) throw new ForumError(status, message, code); };
const isUuid = (v) => typeof v === 'string' && C.UUID_RE.test(v);
const POST_ACTIONS = ['approve', 'remove', 'restore', 'pin', 'unpin', 'lock', 'unlock'];
const COMMENT_ACTIONS = ['remove', 'restore'];
const OPEN = ['pending', 'escalated'];

function reasonOf(input, required) {
  const raw = input && input.reason;
  const reason = raw === undefined || raw === null ? '' : cleanLine(raw);
  need(reason !== null && reason.length <= 300, 400, 'Reason must be at most 300 characters');
  need(!required || reason.length >= 3, 400, 'Give a reason (3-300 characters)', 'REASON_REQUIRED');
  return reason || null;
}

async function targetAuthorGuard(actor, authorId) {
  if (Common.isForumAdmin(actor) || Common.idEq(actor.id, authorId)) return;
  const author = await db.User.findByPk(authorId, { attributes: ['id', 'app_role', 'role'] });
  need(!(author && Common.isForumAdmin(author)), 403, 'Only an administrator can moderate an administrator\'s content');
}

/** Open Content Moderation reports on this content (staff decide those; best effort if the table is missing). */
async function openReportCount(type, id) {
  try {
    return await db.ContentReport.count({ where: { target_type: type, target_id: id, status: { [Op.in]: OPEN } } });
  } catch (e) { console.error('[Forum] report lookup failed:', e.message); return 0; }
}

/** Resolves open reports on removed content. Only called for removals by platform staff. */
async function closeReports(type, id, actor, note) {
  try {
    await db.ContentReport.update(
      { status: 'resolved', decision: 'removed', decided_by: actor.id, decided_at: new Date(), decision_note: note || null, updated_at: new Date() },
      { where: { target_type: type, target_id: id, status: { [Op.in]: OPEN } } }
    );
  } catch (e) { console.error('[Forum] closing reports failed:', e.message); }
}

async function modPost(actor, id, input, ctx = {}) {
  need(isUuid(id), 404, 'Post not found');
  const action = input && input.action;
  need(POST_ACTIONS.includes(action), 400, 'Unknown action');
  const post = await db.ForumPost.findByPk(id);
  need(post && post.status !== 'draft' && post.status !== 'deleted', 404, 'Post not found');
  const community = await db.ForumCommunity.findByPk(post.community_id);
  need(community, 404, 'Post not found');
  const access = await Common.communityAccess(actor, community.id);
  need(access.can_moderate, 403, 'Only the moderators of this community can do that');
  const now = new Date();
  const patch = { updated_at: now };
  const admin = Common.isForumAdmin(actor);
  need(admin || !Common.idEq(actor.id, post.author_id) || !['approve', 'restore'].includes(action), 403, 'You cannot approve or restore your own post', 'OWN_CONTENT');
  const state = (ok) => need(ok, 409, `This post cannot be ${action}d right now`, 'INVALID_STATE');
  let notice = null;

  switch (action) {
    case 'approve':
      state(post.status === 'pending');
      // Posts are held by PLATFORM rules: in member-created communities only forum admins release them
      // (one person with two accounts must not approve their own held posts).
      need(admin || community.is_official, 403, 'Only an administrator can approve posts held by the platform rules', 'ADMIN_APPROVAL_REQUIRED');
      patch.moderated_by = actor.id;
      Object.assign(patch, { status: 'published', review_reason: null, published_at: now, hot_rank: Paging.hotRank(post.score, now) });
      notice = { type: 'forum_post_approved', title: 'Your post was approved', message: `"${post.title.slice(0, 100)}" is now live.` };
      break;
    case 'remove': {
      state(post.status === 'published' || post.status === 'pending');
      await targetAuthorGuard(actor, post.author_id);
      const reason = reasonOf(input, true);
      Object.assign(patch, { status: 'removed', is_pinned: false, moderation_note: reason, moderated_by: actor.id });
      notice = { type: 'forum_post_removed', title: 'Your post was removed', message: `"${post.title.slice(0, 100)}" was removed by a moderator. Reason: ${reason}` };
      break;
    }
    case 'restore':
      state(post.status === 'removed');
      need(admin || !(await Common.removedByStaff(post)), 403, 'Only an administrator can restore content removed by the platform team', 'STAFF_REMOVED');
      need(admin || !(await openReportCount('forum_post', post.id)), 403, 'This post has open reports: the platform team decides', 'REPORTED_CONTENT');
      // A post removed while it was still waiting for review (review_reason is kept on removal) goes back to the queue.
      Object.assign(patch, { status: post.review_reason ? 'pending' : 'published', moderation_note: null, published_at: post.published_at || now });
      break;
    case 'pin': {
      state(post.status === 'published');
      const pinned = await db.ForumPost.count({ where: { community_id: community.id, is_pinned: true, status: 'published' } });
      need(post.is_pinned || pinned < C.MAX_PINNED_POSTS, 409, `Pin at most ${C.MAX_PINNED_POSTS} posts`, 'PIN_LIMIT');
      patch.is_pinned = true;
      break;
    }
    case 'unpin': state(post.status === 'published'); patch.is_pinned = false; break;
    case 'lock': state(post.status === 'published'); patch.is_locked = true; break;
    default: state(post.status === 'published'); patch.is_locked = false; // unlock
  }

  await db.sequelize.transaction(async (t) => {
    await Common.lockCommunity(community.id, t);
    await db.ForumPost.update(patch, { where: { id: post.id }, transaction: t });
    if (patch.status && (patch.status === 'published' || post.status === 'published')) await Common.recountCommunityPosts(community.id, t);
  });
  // A community moderator's removal never resolves platform reports: staff review them.
  if (patch.status === 'removed' && admin) await closeReports('forum_post', post.id, actor, patch.moderation_note);
  if (notice) {
    await Common.notify(ctx, post.author_id, { ...notice, action_url: action === 'remove' ? `/forum/community/${community.slug}` : Common.postUrl(post.slug), data: { post_id: post.id }, actorId: actor.id });
  }
  if (action === 'approve') {
    if (post.visibility === 'everyone') await Posts.bumpTags(post.tags);
    const author = await db.User.findByPk(post.author_id);
    if (author) await Posts.notifyMentions(ctx, author, `${post.title}\n${post.body}`, post, null);
  }
  await Common.audit(actor, `forum_post_${action}`, 'forum_post', post.id, { community_id: community.id, reason: patch.moderation_note || null }, ctx);
  return Shapes.postDetail(await db.ForumPost.findByPk(post.id), actor);
}

async function modComment(actor, id, input, ctx = {}) {
  need(isUuid(id), 404, 'Comment not found');
  const action = input && input.action;
  need(COMMENT_ACTIONS.includes(action), 400, 'Unknown action');
  const comment = await db.ForumComment.findByPk(id);
  need(comment && comment.status !== 'deleted', 404, 'Comment not found');
  const post = await db.ForumPost.findByPk(comment.post_id);
  need(post, 404, 'Comment not found');
  const access = await Common.communityAccess(actor, post.community_id);
  need(access.can_moderate, 403, 'Only the moderators of this community can do that');
  const removing = action === 'remove';
  const admin = Common.isForumAdmin(actor);
  need(admin || removing || !Common.idEq(actor.id, comment.author_id), 403, 'You cannot restore your own comment', 'OWN_CONTENT');
  need(removing ? comment.status === 'published' : comment.status === 'removed', 409, `This comment cannot be ${action}d right now`, 'INVALID_STATE');
  if (!removing) {
    need(admin || !(await Common.removedByStaff(comment)), 403, 'Only an administrator can restore content removed by the platform team', 'STAFF_REMOVED');
    need(admin || !(await openReportCount('forum_comment', comment.id)), 403, 'This comment has open reports: the platform team decides', 'REPORTED_CONTENT');
  }
  let reason = null;
  if (removing) {
    await targetAuthorGuard(actor, comment.author_id);
    reason = reasonOf(input, true);
  }
  await db.sequelize.transaction(async (t) => {
    await Common.lockPost(post.id, t);
    await db.ForumComment.update(
      { status: removing ? 'removed' : 'published', is_pinned: false, moderated_by: actor.id, updated_at: new Date() },
      { where: { id: comment.id }, transaction: t }
    );
    await Common.recountPostComments(post.id, t);
  });
  if (removing) {
    if (admin) await closeReports('forum_comment', comment.id, actor, reason);
    await Common.notify(ctx, comment.author_id, {
      type: 'forum_comment_removed', title: 'Your comment was removed', message: `A moderator removed your comment. Reason: ${reason}`,
      action_url: Common.postUrl(post.slug), data: { post_id: post.id, comment_id: comment.id }, actorId: actor.id,
    });
  }
  await Common.audit(actor, `forum_comment_${action}`, 'forum_comment', comment.id, { post_id: post.id, reason }, ctx);
  const fresh = await db.ForumComment.findByPk(comment.id);
  const authors = await Common.loadAuthors([fresh.author_id]);
  return {
    id: fresh.id, post_id: post.id, status: fresh.status,
    author: authors.get(String(fresh.author_id)) || Shapes.unknownAuthor(fresh.author_id), body: fresh.body,
  };
}

/** Community ids the actor moderates; null = every community (forum admin with no filter). */
async function moderatedCommunityIds(actor, slug) {
  let only = null;
  if (slug !== undefined) {
    need(typeof slug === 'string' && C.SLUG_RE.test(slug), 400, 'Invalid community');
    const c = await db.ForumCommunity.findOne({ where: { slug } });
    need(c, 404, 'Community not found');
    only = c.id;
  }
  if (Common.isForumAdmin(actor)) return only ? [only] : null;
  const rows = await db.ForumCommunityMember.findAll({ where: { user_id: actor.id, role: { [Op.in]: ['owner', 'moderator'] }, is_member: true } });
  const mine = rows.map((r) => String(r.community_id));
  if (only) {
    need(mine.includes(String(only)), 403, 'Only the moderators of this community can open its queue');
    return [only];
  }
  need(mine.length, 403, 'You do not moderate any community');
  return mine;
}

async function queue(actor, q) {
  const ids = await moderatedCommunityIds(actor, q.community);
  const base = [{ status: 'pending' }];
  if (ids) base.push({ community_id: { [Op.in]: ids } });
  const cols = [{ field: 'published_at', dir: 'ASC', type: 'date' }, { field: 'id', dir: 'ASC', type: 'uuid' }];
  const { rows, next_cursor: next } = await Paging.page({
    cols, cursor: q.cursor, limit: Paging.parseLimit(q.limit), baseWhere: base,
    find: (where, order, lim) => db.ForumPost.findAll({ where, order, limit: lim }),
  });
  const summaries = await Shapes.postSummaries(rows, actor);
  const pending_posts = summaries.map((s, i) => ({ ...s, review_reason: rows[i].review_reason || null }));

  let reports = [];
  try {
    const open = await db.ContentReport.findAll({
      where: { target_type: { [Op.in]: ['forum_post', 'forum_comment'] }, status: { [Op.in]: OPEN } },
      order: [['created_at', 'DESC']], limit: 200,
    });
    const allowed = ids ? new Set(ids.map(String)) : null;
    reports = open
      .filter((r) => !allowed || (r.context && r.context.community && allowed.has(String(r.context.community.id))))
      .slice(0, 50)
      .map((r) => ({
        id: r.id, target_type: r.target_type, target_id: r.target_id, reason: r.reason, severity: r.severity, note: r.note || null,
        snapshot: r.content_snapshot || null, created_at: Shapes.iso(r.created_at),
        url: (r.context && r.context.url) || null, title: (r.context && r.context.title) || null, community: (r.context && r.context.community) || null,
      }));
  } catch (e) { console.error('[Forum] report queue unavailable:', e.message); }
  return { pending_posts, reports, next_cursor: next };
}

module.exports = { modPost, modComment, queue, POST_ACTIONS, COMMENT_ACTIONS };
