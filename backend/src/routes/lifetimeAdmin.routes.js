/**
 * Super Admin: lifetime (free forever) platform plans. Mounted by
 * subscriptionAdmin.routes.js under /api/subscriptions/admin.
 *
 * A lifetime plan is an ordinary subscriptions row with is_lifetime = 1 and the
 * 9999-12-31 sentinel end date (SubscriptionService.activateSubscription with
 * `lifetime`). Grant / change / revoke run in ONE transaction that locks the
 * user row first, then the user's active platform rows, so a double click or two
 * admins at once cannot leave two lifetime rows. Every change is audited inside
 * that same transaction (entity user_lifetime, id = the user).
 */
const express = require('express');
const { Op } = require('sequelize');
const db = require('../models');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');
const SubscriptionService = require('../services/SubscriptionService');
const FinanceAudit = require('../services/FinanceAudit');

const router = express.Router();
router.use(authMiddleware, adminMiddleware);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const { isLifetime } = SubscriptionService;

class LifetimeAdminError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const fail = (res, e, what) => {
  if (e instanceof LifetimeAdminError) return res.status(e.status).json({ error: e.message, code: e.code });
  console.error(`[lifetimeAdmin] ${what} failed:`, e && e.message);
  return res.status(500).json({ error: `Could not ${what}` });
};

const userLabel = (u) => (u ? { id: u.id, name: u.display_name || u.name || null, email: u.email || null } : null);
const lockOf = (t) => (t && t.LOCK ? t.LOCK.UPDATE : undefined);

function readReason(body) {
  const reason = typeof (body || {}).reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3 || reason.length > 500) {
    throw new LifetimeAdminError(400, 'REASON_REQUIRED', 'Give a reason of 3 to 500 characters');
  }
  return reason;
}

/** Loads and locks the target user; refuses unknown ids. */
async function lockUser(userId, transaction) {
  if (!UUID_RE.test(String(userId))) throw new LifetimeAdminError(404, 'USER_NOT_FOUND', 'User not found');
  const user = await db.User.findOne({
    where: { id: userId },
    attributes: ['id', 'name', 'display_name', 'email', 'status', 'app_role'],
    transaction,
    lock: lockOf(transaction),
  });
  if (!user) throw new LifetimeAdminError(404, 'USER_NOT_FOUND', 'User not found');
  return user;
}

const lockActivePlatformRows = (userId, transaction) => db.Subscription.findAll({
  where: { ...SubscriptionService.platformWhere(userId), status: 'active' },
  transaction,
  lock: lockOf(transaction),
});

const isPaidPlatformPlan = (p) => Boolean(p) && p.is_active !== false && !p.advisor_id && !p.finfluencer_id
  && (Number(p.price_monthly) > 0 || Number(p.price) > 0);

// ------------------------------------------------------------------ search / plans
router.get('/lifetime/user-search', async (req, res) => {
  try {
    const term = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (term.length < 2 || term.length > 100) {
      return res.status(400).json({ error: 'Search with 2 to 100 characters', code: 'QUERY_INVALID' });
    }
    const like = { [Op.like]: `%${likeEscape(term)}%` };
    const users = await db.User.findAll({
      where: { [Op.or]: [{ name: like }, { display_name: like }, { email: like }] },
      attributes: ['id', 'name', 'display_name', 'email', 'app_role', 'status'],
      order: [['name', 'ASC']],
      limit: 20,
    });
    const rows = users.length
      ? await db.Subscription.findAll({
        where: { user_id: { [Op.in]: users.map((u) => u.id) }, advisor_id: null, finfluencer_id: null, status: 'active' },
        limit: 500,
      })
      : [];
    const now = new Date();
    const items = users.map((u) => {
      const live = rows.filter((s) => String(s.user_id) === String(u.id) && (!s.end_date || new Date(s.end_date) > now));
      const best = live.find(isLifetime) || live.filter((s) => s.end_date).sort((a, b) => new Date(b.end_date) - new Date(a.end_date))[0] || live[0];
      return {
        id: u.id, name: u.display_name || u.name || null, email: u.email, app_role: u.app_role, status: u.status,
        current_plan: best ? best.plan_type || 'Free' : 'Free', is_lifetime: Boolean(best && isLifetime(best)),
      };
    });
    return res.json({ items });
  } catch (e) {
    return fail(res, e, 'search users');
  }
});

router.get('/lifetime/eligible-plans', async (req, res) => {
  try {
    const plans = await db.SubscriptionPlan.findAll({ where: { is_active: true, advisor_id: null, finfluencer_id: null } });
    const items = plans.filter(isPaidPlatformPlan)
      .map((p) => ({ id: p.id, name: p.name, price_monthly: p.price_monthly, price_annually: p.price_annually }));
    return res.json({ items });
  } catch (e) {
    return fail(res, e, 'load plans');
  }
});

// ------------------------------------------------------------------ list
router.get('/lifetime', async (req, res) => {
  try {
    const q = req.query || {};
    const status = q.status === 'revoked' ? 'revoked' : 'active';
    const limit = Math.min(Math.max(Number.parseInt(q.limit, 10) || 20, 1), 100);
    const page = Math.max(Number.parseInt(q.page, 10) || 1, 1);
    const term = typeof q.q === 'string' ? q.q.trim().slice(0, 80) : '';

    const and = [{ is_lifetime: true }, { advisor_id: null }, { finfluencer_id: null }];
    // "Revoked" = ended by an admin revoke (a plan swapped by a change has no cancellation_date).
    and.push(status === 'active' ? { status: 'active' } : { status: 'cancelled', cancellation_date: { [Op.ne]: null } });
    if (term) {
      const like = { [Op.like]: `%${likeEscape(term)}%` };
      const users = await db.User.findAll({
        where: { [Op.or]: [{ name: like }, { display_name: like }, { email: like }] },
        attributes: ['id'],
        limit: 500,
      });
      if (!users.length) return res.json({ items: [], total: 0, page });
      and.push({ user_id: { [Op.in]: users.map((u) => u.id) } });
    }
    const where = { [Op.and]: and };
    const [total, rows] = await Promise.all([
      db.Subscription.count({ where }),
      db.Subscription.findAll({ where, order: [['created_at', 'DESC']], limit, offset: (page - 1) * limit }),
    ]);

    const ids = [...new Set(rows.flatMap((s) => [s.user_id, s.granted_by]).filter(Boolean))];
    const users = ids.length
      ? await db.User.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'name', 'display_name', 'email'] })
      : [];
    const byId = new Map(users.map((u) => [String(u.id), u]));
    const items = rows.map((s) => ({
      user: userLabel(byId.get(String(s.user_id))) || { id: s.user_id, name: null, email: null },
      plan: { id: s.plan_id, name: s.plan_type },
      source: s.grant_source || null,
      granted_at: s.start_date || null,
      granted_by: userLabel(byId.get(String(s.granted_by))),
      revoked_at: status === 'revoked' ? s.cancellation_date || null : null,
      reason: status === 'revoked' ? s.cancellation_reason || null : null,
    }));
    return res.json({ items, total, page });
  } catch (e) {
    return fail(res, e, 'load lifetime plans');
  }
});

// ------------------------------------------------------------------ history
router.get('/users/:userId/lifetime/history', async (req, res) => {
  try {
    const { userId } = req.params;
    if (!UUID_RE.test(userId)) throw new LifetimeAdminError(404, 'USER_NOT_FOUND', 'User not found');
    const logs = await db.AuditLog.findAll({
      where: { entity_type: 'user_lifetime', entity_id: userId },
      order: [['created_at', 'DESC']],
      limit: 200,
    });
    const actorIds = [...new Set(logs.map((l) => l.user_id).filter(Boolean))];
    const actors = actorIds.length
      ? await db.User.findAll({ where: { id: { [Op.in]: actorIds } }, attributes: ['id', 'name', 'display_name', 'email'] })
      : [];
    const byId = new Map(actors.map((u) => [String(u.id), u]));
    const items = logs.map((l) => {
      const data = l.new_data || {};
      const actor = byId.get(String(l.user_id));
      return {
        action: String(l.action).replace(/^lifetime_/, ''),
        plan_name: data.plan_name || null,
        actor_name: actor ? actor.display_name || actor.name || actor.email : null,
        reason: data.reason || null,
        at: l.created_at,
      };
    });
    return res.json({ items });
  } catch (e) {
    return fail(res, e, 'load lifetime history');
  }
});

// ------------------------------------------------------------------ grant / change
router.post('/users/:userId/lifetime', async (req, res) => {
  try {
    const { userId } = req.params;
    const body = req.body || {};
    const reason = readReason(body);
    if (typeof body.plan_id !== 'string' || !body.plan_id) throw new LifetimeAdminError(400, 'PLAN_INVALID', 'Choose a paid plan');

    const out = await db.sequelize.transaction(async (transaction) => {
      const user = await lockUser(userId, transaction);
      if (user.status !== 'active') throw new LifetimeAdminError(400, 'USER_INACTIVE', 'This account is not active');

      const plan = await db.SubscriptionPlan.findByPk(body.plan_id, { transaction });
      if (!isPaidPlatformPlan(plan)) throw new LifetimeAdminError(400, 'PLAN_INVALID', 'Choose an active, paid platform plan');

      const rows = await lockActivePlatformRows(userId, transaction);
      // Razorpay would keep charging the card: the user has to stop autopay first.
      if (rows.some((s) => !isLifetime(s) && s.razorpay_subscription_id && s.auto_renew)) {
        throw new LifetimeAdminError(409, 'AUTOPAY_ACTIVE', 'The user has autopay on. They must cancel it before a lifetime plan can be granted');
      }
      const current = rows.find(isLifetime);
      if (current && String(current.plan_id) === String(plan.id)) {
        throw new LifetimeAdminError(409, 'ALREADY_LIFETIME', 'The user already has this lifetime plan');
      }

      const subscription = await SubscriptionService.activateSubscription(userId, plan.id, 'month', {
        transaction, lifetime: { source: 'admin', grantedBy: req.user.id },
      });
      await FinanceAudit.write({
        actor: req.user, req, transaction,
        action: current ? 'lifetime_changed' : 'lifetime_granted',
        entityType: 'user_lifetime', entityId: userId,
        before: current ? { plan_id: current.plan_id, plan_name: current.plan_type } : null,
        after: { plan_id: plan.id, plan_name: plan.name, reason, subscription_id: subscription.id },
        description: `${current ? 'Changed' : 'Granted'} lifetime ${plan.name} for ${user.email || userId}: ${reason}`,
      });
      return subscription;
    });
    try {
      const grantedUser = await db.User.findByPk(userId, { attributes: ['id', 'email', 'name', 'display_name'] });
      const plan = await db.SubscriptionPlan.findByPk(body.plan_id, { attributes: ['name'] });
      if (grantedUser && grantedUser.email) {
        const EmailService = require('../services/EmailService');
        EmailService.sendEmail(
          grantedUser.email,
          'Congratulations! You have Lifetime Free Access to Protocall',
          EmailService.getLifetimeAccessTemplate(grantedUser.display_name || grantedUser.name || 'there', plan?.name || 'Premium'),
          { userId: grantedUser.id, templateKey: 'lifetime_access' }
        );
      }
    } catch { /* best-effort */ }
    return res.status(201).json({ subscription: SubscriptionService.describe(out) });
  } catch (e) {
    return fail(res, e, 'grant the lifetime plan');
  }
});

// ------------------------------------------------------------------ revoke
router.delete('/users/:userId/lifetime', async (req, res) => {
  try {
    const { userId } = req.params;
    const reason = readReason(req.body);

    await db.sequelize.transaction(async (transaction) => {
      await lockUser(userId, transaction);
      const rows = await lockActivePlatformRows(userId, transaction);
      const current = rows.find(isLifetime);
      if (!current) throw new LifetimeAdminError(404, 'NO_LIFETIME', 'The user has no lifetime plan');

      const now = new Date();
      await current.update({
        status: 'cancelled', auto_renew: false, end_date: now,
        cancellation_reason: reason, cancellation_date: now,
      }, { transaction });
      await SubscriptionService.ensureFreeSubscription(userId, { transaction });
      await SubscriptionService.syncPremiumFlag(userId, { transaction });
      await FinanceAudit.write({
        actor: req.user, req, transaction,
        action: 'lifetime_revoked', entityType: 'user_lifetime', entityId: userId,
        before: { plan_id: current.plan_id, plan_name: current.plan_type },
        after: { plan_id: current.plan_id, plan_name: current.plan_type, reason },
        description: `Revoked lifetime ${current.plan_type} for ${userId}: ${reason}`,
      });
    });
    const currentPlan = await SubscriptionService.getCurrentSubscription(userId);
    return res.json({ revoked: true, current: currentPlan });
  } catch (e) {
    return fail(res, e, 'revoke the lifetime plan');
  }
});

// ------------------------------------------------------------------ campaign config
router.get('/campaign', async (_req, res) => {
  try {
    const LifetimeCampaignService = require('../services/LifetimeCampaignService');
    const campaign = await LifetimeCampaignService.getCampaign();
    return res.json(campaign);
  } catch (e) {
    return fail(res, e, 'load lifetime campaign settings');
  }
});

router.put('/campaign', async (req, res) => {
  try {
    const LifetimeCampaignService = require('../services/LifetimeCampaignService');
    const updated = await LifetimeCampaignService.updateCampaign(req.body || {}, req.user);
    return res.json(updated);
  } catch (e) {
    return res.status(400).json({ error: e.message || 'Could not update campaign settings' });
  }
});

module.exports = router;
