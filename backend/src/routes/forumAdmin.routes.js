/**
 * /api/forum/admin: forum analytics, content lists, community management and
 * settings. admin and super_admin only. Report handling, warnings,
 * suspensions and bans stay in Content Moderation (/api/moderation).
 */
const express = require('express');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');
const { userLimiter } = require('../utils/failureLimiters');
const { ownHosts } = require('../utils/storageKeys');
const { ForumError } = require('../utils/forumError');
const Moderation = require('../services/ModerationService');
const Common = require('../services/ForumCommon');
const Admin = require('../services/ForumAdminService');

const router = express.Router();

// admin / super_admin only: sub_admin is staff elsewhere but has no forum administration.
const forumAdminOnly = (req, res, next) => {
  if (!Common.isForumAdmin(req.user)) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  return next();
};

function sendError(res, error) {
  if ((error instanceof ForumError || error instanceof Moderation.ModerationError) && error.status) {
    const body = { error: error.message };
    if (error.code) body.code = error.code;
    if (error.fields) body.fields = error.fields;
    return res.status(error.status).json(body);
  }
  console.error('[forumAdmin.routes.js] request failed:', error);
  return res.status(500).json({ error: 'Internal server error' });
}

const h = (fn) => async (req, res) => {
  try {
    res.json(await Common.guarded(() => fn(req)));
  } catch (e) {
    sendError(res, e);
  }
};

const adminLimit = userLimiter({ windowMs: 60 * 1000, max: 120, message: 'Too many requests. Please slow down.' });
router.use(authMiddleware, adminMiddleware, forumAdminOnly, adminLimit);

const ctxOf = (req) => ({ ip: req.ip, userAgent: req.headers['user-agent'], hosts: ownHosts(req) });

router.get('/stats', h((req) => Admin.stats(req.query)));
router.get('/posts', h((req) => Admin.listPosts(req.user, req.query)));
router.get('/comments', h((req) => Admin.listComments(req.user, req.query)));
router.get('/communities', h((req) => Admin.listCommunities(req.user, req.query)));
router.patch('/communities/:id', h((req) => Admin.patchCommunity(req.user, req.params.id, req.body, ctxOf(req))));
router.delete('/communities/:id', h((req) => Admin.deleteCommunity(req.user, req.params.id, ctxOf(req))));
router.get('/settings', h(() => Admin.getSettings()));
router.put('/settings', h((req) => Admin.putSettings(req.user, req.body, req)));

module.exports = router;
