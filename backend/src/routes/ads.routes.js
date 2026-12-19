const express = require("express");
const router = express.Router();
const db = require("../models");
const { createCrudController, createCrudRoutes } = require("../utils/crudController");
const { authMiddleware, adminMiddleware, optionalAuthenticate } = require("../middleware/auth");
const { isAdsEnabled } = require("../utils/adsSetting");
const { effectiveRole, ADMIN_ROLES } = require("../utils/roles");

function normalizeCampaignPayload(data) {
  const out = { ...data };
  if (out.title && !out.name) out.name = out.title;
  if (out.name && !out.title) out.title = out.name;
  if (out.creative_url && !out.creative_urls) out.creative_urls = [out.creative_url];
  if (Array.isArray(out.creative_urls) && out.creative_urls.length > 0 && !out.creative_url) {
    out.creative_url = out.creative_urls[0];
  }
  if (out.total_budget !== undefined && out.budget === undefined) out.budget = out.total_budget;
  if (out.budget !== undefined && out.total_budget === undefined) out.total_budget = out.budget;
  return out;
}

function calculateCampaignCost({ billing_model = 'cpc', start_date, end_date, placement_locations = [], daily_budget = 0, cpc_rate = 0, estimated_clicks = 100 }) {
  const placements = Array.isArray(placement_locations) ? placement_locations : [];
  const hasExtraPlacement = placements.some((p) => p !== 'dashboard');
  const surchargeMultiplier = hasExtraPlacement ? 1.05 : 1.0;

  let days = 7;
  if (start_date && end_date) {
    const diff = Math.ceil((new Date(end_date) - new Date(start_date)) / (1000 * 60 * 60 * 24));
    days = Math.max(1, diff);
  }

  let baseCost = 0;
  if (billing_model === 'weekly') {
    baseCost = Math.ceil(days / 7) * 1999;
  } else if (billing_model === 'monthly') {
    baseCost = Math.ceil(days / 30) * 6999;
  } else {
    baseCost = Number(daily_budget) > 0
      ? Number(daily_budget) * days
      : Number(cpc_rate || 5) * Number(estimated_clicks || 100);
  }

  const subtotal = Number(baseCost.toFixed(2));
  const total = Number((subtotal * surchargeMultiplier).toFixed(2));
  return {
    days,
    billing_model,
    subtotal,
    surcharge: Number((total - subtotal).toFixed(2)),
    total,
  };
}

/**
 * Campaigns are management data and, once `active`, what /active serves to
 * every visitor. Only admins and vendors may touch the generic CRUD; a
 * vendor is confined to rows where advertiser_id is their own user id.
 */
const adminOrVendor = (req, res, next) => {
  const role = effectiveRole(req.user);
  if (ADMIN_ROLES.includes(role) || role === 'vendor') return next();
  return res.status(403).json({ error: 'Advertiser access required' });
};

/** Fields only an admin may write: approval/delivery state and metrics. */
const CAMPAIGN_STAFF_ONLY = ['status', 'priority', 'spent', 'impressions', 'clicks', 'conversions', 'ctr'];
const isAdminReq = (req) => ADMIN_ROLES.includes(effectiveRole(req.user));

// Ad Campaigns
const campaignRouter = express.Router();
const campaignController = createCrudController(db.AdCampaign, {
  defaultOrderBy: 'created_at',
  defaultOrder: 'DESC',
  // Vendors see and edit only their own campaigns; admins see all.
  ownership: { field: 'advertiser_id', adminRoles: ADMIN_ROLES },
  protectedFields: CAMPAIGN_STAFF_ONLY,
  beforeCreate: async (data, req) => {
    const normalized = normalizeCampaignPayload(data);
    // A vendor's campaign always starts pending; only an admin can activate it.
    if (!isAdminReq(req)) return { ...normalized, status: 'pending', advertiser_id: req.user.id };
    return { ...normalized, advertiser_id: normalized.advertiser_id || req.user.id };
  },
  beforeUpdate: async (data, record, req) => {
    const normalized = normalizeCampaignPayload(data);
    // Editing the creative of an approved campaign sends it back for review,
    // otherwise approval could be bypassed by swapping the content afterwards.
    if (!isAdminReq(req) && record.status === 'active') return { ...normalized, status: 'pending' };
    return normalized;
  }
});

// Cost calculation preview
campaignRouter.post('/calculate-cost', authMiddleware, (req, res) => {
  try {
    return res.json(calculateCampaignCost(req.body || {}));
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Invalid cost parameters' });
  }
});

// Get active campaigns (filtered by placement & global ad switch)
campaignRouter.get('/active', optionalAuthenticate, async (req, res) => {
  try {
    // Global switch: serve no creatives at all while ads are disabled.
    if (!(await isAdsEnabled())) return res.json([]);
    const now = new Date();
    const campaigns = await db.AdCampaign.findAll({
      where: {
        status: 'active',
        [db.Sequelize.Op.or]: [
          { start_date: null },
          { start_date: { [db.Sequelize.Op.lte]: now } }
        ],
        [db.Sequelize.Op.and]: [
          {
            [db.Sequelize.Op.or]: [
              { end_date: null },
              { end_date: { [db.Sequelize.Op.gte]: now } }
            ]
          }
        ]
      },
      order: [['priority', 'DESC']]
    });

    const placement = req.query.placement ? String(req.query.placement).toLowerCase() : null;
    const isPremium = Boolean(req.user && req.user.is_premium);

    const filtered = campaigns
      .map((c) => (typeof c.get === 'function' ? c.get({ plain: true }) : c))
      .filter((c) => {
        if (placement && Array.isArray(c.placement_locations) && c.placement_locations.length > 0) {
          const matchesPlacement = c.placement_locations.some(
            (p) => String(p).toLowerCase() === placement || placement.startsWith(String(p).toLowerCase())
          );
          if (!matchesPlacement) return false;
        }
        if (c.visibility_rules && c.visibility_rules.hide_for_premium && isPremium) {
          return false;
        }
        const budget = Number(c.total_budget || c.budget || 0);
        const spent = Number(c.spent || 0);
        if (c.billing_model === 'cpc' && budget > 0 && spent >= budget) {
          return false;
        }
        return true;
      });

    res.json(filtered);
  } catch (error) {
    console.error('[ads.routes.js] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Track impression or click
campaignRouter.post('/:id/track', async (req, res) => {
  try {
    if (!(await isAdsEnabled())) return res.status(204).end();
    const event = req.body?.event === 'click' ? 'click' : 'impression';
    const campaign = await db.AdCampaign.findByPk(req.params.id);
    if (!campaign || campaign.status !== 'active') {
      return res.status(404).json({ error: 'Campaign not found' });
    }
    const updates = event === 'click'
      ? { clicks: (Number(campaign.clicks) || 0) + 1 }
      : { impressions: (Number(campaign.impressions) || 0) + 1 };
    if (event === 'click' && campaign.billing_model === 'cpc' && Number(campaign.cpc_rate) > 0) {
      updates.spent = Number(((Number(campaign.spent) || 0) + Number(campaign.cpc_rate)).toFixed(2));
    }
    await campaign.update(updates);
    return res.json({ success: true });
  } catch (error) {
    console.error('[ads.routes.js] track failed:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// Get user's campaigns
campaignRouter.get('/my-campaigns', authMiddleware, async (req, res) => {
  try {
    const campaigns = await db.AdCampaign.findAll({
      where: { advertiser_id: req.user.id },
      order: [['created_at', 'DESC']]
    });
    res.json(campaigns);
  } catch (error) {
    console.error('[ads.routes.js] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

createCrudRoutes(campaignRouter, campaignController, [authMiddleware, adminOrVendor]);
router.use('/campaigns', campaignRouter);

// Ad Transactions
const transactionRouter = express.Router();
const transactionController = createCrudController(db.AdTransaction, {
  defaultOrderBy: 'created_at',
  defaultOrder: 'DESC'
});
createCrudRoutes(transactionRouter, transactionController, { read: [authMiddleware, adminMiddleware], write: [authMiddleware, adminMiddleware] });
router.use('/transactions', transactionRouter);

// Campaign Billing
const billingRouter = express.Router();
const billingController = createCrudController(db.CampaignBilling, {
  defaultOrderBy: 'created_at',
  defaultOrder: 'DESC'
});
createCrudRoutes(billingRouter, billingController, { read: [authMiddleware, adminMiddleware], write: [authMiddleware, adminMiddleware] });
router.use('/billing', billingRouter);

module.exports = router;
