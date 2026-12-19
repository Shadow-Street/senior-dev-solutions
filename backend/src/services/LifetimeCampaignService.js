'use strict';

const db = require('../models');
const SubscriptionService = require('./SubscriptionService');

async function getCampaign() {
  if (!db.LifetimeCampaign) return null;
  const campaign = await db.LifetimeCampaign.findOne({
    order: [['created_at', 'DESC']],
  });
  if (!campaign) {
    return {
      id: null,
      name: 'Early Member Lifetime Free Access',
      is_enabled: false,
      max_eligible_users: 100,
      eligible_count: 0,
      remaining_slots: 100,
      plan_id: null,
      start_date: null,
      end_date: null,
    };
  }
  const plain = typeof campaign.get === 'function' ? campaign.get({ plain: true }) : campaign;
  const max = Number(plain.max_eligible_users) || 0;
  const used = Number(plain.eligible_count) || 0;
  return {
    ...plain,
    is_enabled: Boolean(plain.is_enabled),
    max_eligible_users: max,
    eligible_count: used,
    remaining_slots: Math.max(0, max - used),
  };
}

async function updateCampaign(payload = {}, adminUser = null) {
  const maxEligible = Number(payload.max_eligible_users);
  if (!Number.isInteger(maxEligible) || maxEligible < 1 || maxEligible > 1000000) {
    throw new Error('max_eligible_users must be a whole number between 1 and 1,000,000');
  }

  const isEnabled = Boolean(payload.is_enabled);
  const planId = payload.plan_id || null;
  if (isEnabled && !planId) {
    throw new Error('Please select a subscription plan for the lifetime campaign');
  }
  if (planId && db.SubscriptionPlan) {
    const plan = await db.SubscriptionPlan.findByPk(planId);
    if (!plan) throw new Error('Selected subscription plan was not found');
  }

  const startDate = payload.start_date ? new Date(payload.start_date) : null;
  const endDate = payload.end_date ? new Date(payload.end_date) : null;
  if (startDate && endDate && endDate <= startDate) {
    throw new Error('Campaign end date must be after start date');
  }

  let campaign = await db.LifetimeCampaign.findOne({ order: [['created_at', 'DESC']] });
  const fields = {
    name: String(payload.name || 'Early Member Lifetime Free Access').trim().slice(0, 150),
    is_enabled: isEnabled,
    max_eligible_users: maxEligible,
    plan_id: planId,
    start_date: startDate,
    end_date: endDate,
    updated_by: adminUser?.id || null,
  };

  if (campaign) {
    await campaign.update(fields);
  } else {
    campaign = await db.LifetimeCampaign.create({ ...fields, eligible_count: 0 });
  }

  return getCampaign();
}

/**
 * Concurrency-safe registration-time lifetime grant.
 * Locks the campaign row with FOR UPDATE inside a transaction so simultaneous
 * registrations can never exceed `max_eligible_users` or double-count a user.
 */
async function claimCampaignSlotIfEligible(userId, options = {}) {
  if (!userId || !db.LifetimeCampaign) return { granted: false, reason: 'unavailable' };

  const runInTx = async (t) => {
    const campaign = await db.LifetimeCampaign.findOne({
      where: { is_enabled: true },
      order: [['created_at', 'DESC']],
      transaction: t,
      lock: t.LOCK.UPDATE,
    });

    if (!campaign || !campaign.plan_id) {
      return { granted: false, reason: 'disabled' };
    }

    const now = new Date();
    if (campaign.start_date && new Date(campaign.start_date) > now) {
      return { granted: false, reason: 'not_started' };
    }
    if (campaign.end_date && new Date(campaign.end_date) < now) {
      return { granted: false, reason: 'ended' };
    }

    if (Number(campaign.eligible_count) >= Number(campaign.max_eligible_users)) {
      return { granted: false, reason: 'limit_reached' };
    }

    // Prevent duplicate counting if the user already holds a lifetime subscription
    const existingLifetime = await db.Subscription.findOne({
      where: { user_id: userId, is_lifetime: true, status: 'active' },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (existingLifetime) {
      return { granted: false, reason: 'already_lifetime' };
    }

    await SubscriptionService.activateSubscription(userId, campaign.plan_id, 'month', {
      transaction: t,
      lifetime: { source: 'campaign', grantedBy: null },
    });

    const nextCount = Number(campaign.eligible_count) + 1;
    await campaign.update({ eligible_count: nextCount }, { transaction: t });

    if (db.User) {
      await db.User.update(
        { is_premium: true, lifetime_popup_dismissed: false },
        { where: { id: userId }, transaction: t }
      );
    }

    return {
      granted: true,
      campaignId: campaign.id,
      planId: campaign.plan_id,
      slotNumber: nextCount,
      remainingSlots: Math.max(0, Number(campaign.max_eligible_users) - nextCount),
    };
  };

  try {
    if (options.transaction) {
      return await runInTx(options.transaction);
    }
    return await db.sequelize.transaction(runInTx);
  } catch (err) {
    console.error('[LifetimeCampaignService] claimCampaignSlotIfEligible failed:', err.message);
    return { granted: false, reason: 'error' };
  }
}

module.exports = {
  getCampaign,
  updateCampaign,
  claimCampaignSlotIfEligible,
};
