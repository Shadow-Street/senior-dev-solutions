/**
 * Social Forum API, mounted at /api/forum (contract: docs/engineering/social-forum-plan.md section 7).
 *
 *   public reads   optionalAuthenticate (followers-only posts only to followers / author / staff)
 *   member writes  authenticate + per-user rate limits; ownership and community roles are
 *                  checked inside the services, writable fields are whitelisted by utils/forumValidation
 *   moderation     /mod/*  (community owner / moderator, or admin)
 *   administration /admin/* (admin, super_admin) in forumAdmin.routes.js
 *
 * Until migration 026 (or sequelize.sync) has created the tables every route except
 * /meta/options answers 503 { code: 'MIGRATION_PENDING' }.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const { authMiddleware } = require('../middleware/auth');
const { forumOptionalAuth: optionalAuthenticate } = require('../middleware/forumAuth');
const { userLimiter, accountKey } = require('../utils/failureLimiters');
const { ownHosts } = require('../utils/storageKeys');
const { ForumError } = require('../utils/forumError');
const C = require('../utils/forumConstants');
const Common = require('../services/ForumCommon');
const Posts = require('../services/ForumPostService');
const Comments = require('../services/ForumCommentService');
const Communities = require('../services/ForumCommunityService');
const Users = require('../services/ForumUserService');
const Discovery = require('../services/ForumDiscoveryService');
const Mod = require('../services/ForumModerationService');
const Moderation = require('../services/ModerationService');

const router = express.Router();

const ctxOf = (req) => ({
  ws: req.app.get('wsService'),
  ip: req.ip,
  userAgent: req.headers['user-agent'],
  hosts: ownHosts(req),
});

/** Turns a ForumError / ModerationError into `{ error, code? }`; anything else is a generic 500. */
function sendError(res, error) {
  if ((error instanceof ForumError || error instanceof Moderation.ModerationError) && error.status) {
    const body = { error: error.message };
    if (error.code) body.code = error.code;
    if (error.fields) body.fields = error.fields;
    return res.status(error.status).json(body);
  }
  console.error('[forum.routes.js] request failed:', error);
  return res.status(500).json({ error: 'Internal server error' });
}

/** handler(req) -> JSON body; guarded() maps missing tables to 503. */
const h = (fn, status = 200) => async (req, res) => {
  try {
    res.status(status).json(await Common.guarded(() => fn(req)));
  } catch (e) {
    sendError(res, e);
  }
};

const limiter = (opts) => userLimiter(opts);
const writeLimit = limiter({ windowMs: 60 * 1000, max: 30, message: 'You are posting too quickly. Please slow down.' });
const voteLimit = limiter({ windowMs: 60 * 1000, max: 120, message: 'You are voting too quickly. Please slow down.' });
const followLimit = limiter({ windowMs: 10 * 60 * 1000, max: 60, message: 'Too many follow or join requests. Please try again later.' });
const reportLimit = limiter({ windowMs: 60 * 60 * 1000, max: 20, message: 'You have sent a lot of reports. Please try again later.' });
const feedLimit = limiter({ windowMs: 60 * 1000, max: 60, message: 'Too many requests. Please slow down.' });
const modLimit = limiter({ windowMs: 60 * 1000, max: 60, message: 'Too many moderation actions. Please slow down.' });
// Keyed by account when signed in (so one proxy address does not share a budget), by IP for guests.
const searchLimit = rateLimit({
  windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: accountKey,
  message: { error: 'Too many searches. Please slow down.' },
});

// ---- meta (works before the tables exist) ------------------------------------------------
router.get('/meta/options', (_req, res) => {
  res.json({
    post_types: C.POST_TYPES,
    exchanges: C.EXCHANGES,
    report_reasons: C.REPORT_REASONS,
    visibilities: C.VISIBILITIES,
    sorts: C.SORTS,
    limits: {
      title_max: C.LIMITS.title_max, body_max: C.LIMITS.body_max, comment_max: C.LIMITS.comment_max,
      tags_max: C.LIMITS.tags_max, links_max: C.LIMITS.links_max, attachments_max: C.LIMITS.attachments_max,
      attachment_bytes: C.LIMITS.attachment_bytes,
    },
  });
});

router.use(Common.requireSchema);

// ---- public reads --------------------------------------------------------------------------
router.get('/feed/following', authMiddleware, h((req) => Posts.listFollowing(req.user, req.query)));
router.get('/feed/saved', authMiddleware, feedLimit, h((req) => Posts.listSaved(req.user, req.query)));
router.get('/feed/mine', authMiddleware, h((req) => Posts.listMine(req.user, req.query)));
router.get('/feed/discussions', authMiddleware, feedLimit, h((req) => Posts.listDiscussions(req.user, req.query)));
router.get('/feed', optionalAuthenticate, h((req) => Posts.listFeed(req.user || null, req.query)));

router.get('/posts/:slug/comments', optionalAuthenticate, h((req) => Comments.listComments(req.user || null, req.params.slug, req.query)));
router.get('/posts/:slug', optionalAuthenticate, h((req) => Posts.getPost(req.user || null, req.params.slug, ctxOf(req))));
router.get('/comments/:id/replies', optionalAuthenticate, h((req) => Comments.listReplies(req.user || null, req.params.id, req.query)));

router.get('/communities', optionalAuthenticate, h((req) => Communities.list(req.user || null, req.query)));
router.get('/communities/:slug/members', optionalAuthenticate, h((req) => Communities.members(req.user || null, req.params.slug, req.query)));
router.get('/communities/:slug', optionalAuthenticate, h((req) => Communities.detail(req.user || null, req.params.slug)));

router.get('/trending', optionalAuthenticate, h((req) => Discovery.trending(req.user || null)));
router.get('/search', optionalAuthenticate, searchLimit, h((req) => Discovery.search(req.user || null, req.query)));

router.get('/me', authMiddleware, h((req) => Users.me(req.user)));
router.get('/users/:handle/posts', optionalAuthenticate, h(async (req) => {
  const p = await Users.visibleProfile(req.user || null, req.params.handle);
  return Posts.listByAuthor(req.user || null, p.user_id, req.query);
}));
router.get('/users/:handle/comments', optionalAuthenticate, h(async (req) => {
  const p = await Users.visibleProfile(req.user || null, req.params.handle);
  return Comments.listByAuthor(req.user || null, p.user_id, req.query);
}));
router.get('/users/:handle/followers', optionalAuthenticate, h((req) => Users.followers(req.user || null, req.params.handle, req.query)));
router.get('/users/:handle/following', optionalAuthenticate, h((req) => Users.following(req.user || null, req.params.handle, req.query)));
router.get('/users/:handle', optionalAuthenticate, h((req) => Users.getProfile(req.user || null, req.params.handle)));

// ---- member actions --------------------------------------------------------------------------
router.post('/posts', authMiddleware, writeLimit, h((req) => Posts.createPost(req.user, req.body, ctxOf(req)), 201));
router.patch('/posts/:id', authMiddleware, writeLimit, h((req) => Posts.updatePost(req.user, req.params.id, req.body, ctxOf(req))));
router.delete('/posts/:id', authMiddleware, writeLimit, h((req) => Posts.deletePost(req.user, req.params.id)));
router.post('/posts/:id/vote', authMiddleware, voteLimit, h((req) => Posts.vote(req.user, req.params.id, req.body && req.body.value)));
router.put('/posts/:id/save', authMiddleware, voteLimit, h((req) => Posts.setSaved(req.user, req.params.id, true)));
router.delete('/posts/:id/save', authMiddleware, voteLimit, h((req) => Posts.setSaved(req.user, req.params.id, false)));
router.post('/posts/:id/comments', authMiddleware, writeLimit, h((req) => Comments.createComment(req.user, req.params.id, req.body, ctxOf(req)), 201));

router.patch('/comments/:id', authMiddleware, writeLimit, h((req) => Comments.updateComment(req.user, req.params.id, req.body)));
router.delete('/comments/:id', authMiddleware, writeLimit, h((req) => Comments.deleteComment(req.user, req.params.id, req.body, ctxOf(req))));
router.put('/comments/:id/like', authMiddleware, voteLimit, h((req) => Comments.like(req.user, req.params.id, true)));
router.delete('/comments/:id/like', authMiddleware, voteLimit, h((req) => Comments.like(req.user, req.params.id, false)));
router.post('/comments/:id/pin', authMiddleware, writeLimit, h((req) => Comments.pin(req.user, req.params.id, !(req.body && req.body.pinned === false))));

router.put('/users/:handle/follow', authMiddleware, followLimit, h((req) => Users.follow(req.user, req.params.handle, true, ctxOf(req))));
router.delete('/users/:handle/follow', authMiddleware, followLimit, h((req) => Users.follow(req.user, req.params.handle, false, ctxOf(req))));
router.put('/me/profile', authMiddleware, writeLimit, h((req) => Users.updateMe(req.user, req.body)));

router.post('/communities', authMiddleware, writeLimit, h((req) => Communities.create(req.user, req.body, ctxOf(req)), 201));
router.patch('/communities/:slug', authMiddleware, writeLimit, h((req) => Communities.update(req.user, req.params.slug, req.body, ctxOf(req))));
router.put('/communities/:slug/membership', authMiddleware, followLimit, h((req) => Communities.join(req.user, req.params.slug)));
router.delete('/communities/:slug/membership', authMiddleware, followLimit, h((req) => Communities.leave(req.user, req.params.slug)));
router.put('/communities/:slug/favourite', authMiddleware, followLimit, h((req) => Communities.setFavourite(req.user, req.params.slug, true)));
router.delete('/communities/:slug/favourite', authMiddleware, followLimit, h((req) => Communities.setFavourite(req.user, req.params.slug, false)));

/**
 * Reports land in the Content Moderation queue (ContentReport) like chat and
 * advisor reports; the forum's reasons are mapped to ModerationService reasons.
 */
router.post('/reports', authMiddleware, reportLimit, Moderation.requireSchema, async (req, res) => {
  try {
    const b = req.body || {};
    if (!['forum_post', 'forum_comment'].includes(b.target_type)) throw new ForumError(400, 'Choose what you are reporting.');
    if (!C.REPORT_REASONS.includes(b.reason)) throw new ForumError(400, 'Choose a reason for the report.');
    const result = await Common.guarded(() => Moderation.createReport(req.user, {
      target_type: b.target_type, target_id: b.target_id, reason: C.REPORT_REASON_MAP[b.reason], note: b.note,
    }));
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (e) {
    sendError(res, e);
  }
});

// ---- community moderation ---------------------------------------------------------------------
router.get('/mod/queue', authMiddleware, modLimit, h((req) => Mod.queue(req.user, req.query)));
router.post('/mod/posts/:id', authMiddleware, modLimit, h((req) => Mod.modPost(req.user, req.params.id, req.body, ctxOf(req))));
router.post('/mod/comments/:id', authMiddleware, modLimit, h((req) => Mod.modComment(req.user, req.params.id, req.body, ctxOf(req))));
router.get('/communities/:slug/bans', authMiddleware, modLimit, h((req) => Communities.bans(req.user, req.params.slug, req.query)));
router.put('/communities/:slug/bans/:userId', authMiddleware, modLimit, h((req) => Communities.ban(req.user, req.params.slug, req.params.userId, req.body, ctxOf(req))));
router.delete('/communities/:slug/bans/:userId', authMiddleware, modLimit, h((req) => Communities.unban(req.user, req.params.slug, req.params.userId, ctxOf(req))));
router.post('/communities/:slug/moderators', authMiddleware, modLimit, h((req) => Communities.addModerator(req.user, req.params.slug, req.body, ctxOf(req)), 201));
router.delete('/communities/:slug/moderators/:userId', authMiddleware, modLimit, h((req) => Communities.removeModerator(req.user, req.params.slug, req.params.userId, ctxOf(req))));

// ---- administration -----------------------------------------------------------------------------
router.use('/admin', require('./forumAdmin.routes'));

module.exports = router;
