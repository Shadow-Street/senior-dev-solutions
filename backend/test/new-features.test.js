'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { evaluateBreakout } = require('../src/services/BreakoutService');
const { validateMobileInput } = require('../src/utils/mobileValidation');
const PlatformSettingsService = require('../src/services/PlatformSettingsService');
const EmailService = require('../src/services/EmailService');

test('BreakoutService.evaluateBreakout detects 52W high and volume confirmation', () => {
  const signal = evaluateBreakout({
    symbol: 'RELIANCE.NS',
    name: 'Reliance Industries',
    exchange: 'NSE',
    current_price: 2950,
    change_percent: 3.4,
    volume: 2500000,
    avg_volume: 1000000,
    year_high: 2945,
    day_high: 2955,
  });

  assert.ok(signal);
  assert.equal(signal.signal_type, '52w_high');
  assert.equal(signal.volume_confirmed, true);
  assert.equal(signal.breakout_status, 'Confirmed Breakout');
  assert.equal(signal.volume_ratio, 2.5);
});

test('BreakoutService.evaluateBreakout never fabricates signals for zero/missing price', () => {
  assert.equal(evaluateBreakout({ symbol: 'FAKE.NS', current_price: 0, change_percent: 5 }), null);
  assert.equal(evaluateBreakout({ symbol: 'FLAT.NS', current_price: 100, change_percent: 0.2, volume: 1000 }), null);
});

test('mobileValidation enforces country code and digit rules', () => {
  assert.deepEqual(validateMobileInput('+91', '98765 43210'), {
    ok: true,
    country_code: '+91',
    mobile_number: '9876543210',
  });
  assert.equal(validateMobileInput('+91', '12345').ok, false);
  assert.equal(validateMobileInput('91', '9876543210').ok, false);
  assert.equal(validateMobileInput('+1', '4155551234').ok, true);
});

test('PlatformSettingsService validates branding keys (primary_color, logo_url, favicon_url, app_title)', () => {
  const defs = PlatformSettingsService.defaults();
  assert.ok('app_title' in defs);
  assert.ok('logo_url' in defs);
  assert.ok('favicon_url' in defs);
  assert.equal(defs.primary_color, '#6D28D9');

  const okColor = PlatformSettingsService.validateValue({ type: 'color', label: 'Primary theme color' }, '#6d28d9');
  assert.deepEqual(okColor, { value: '#6D28D9' });

  const badColor = PlatformSettingsService.validateValue({ type: 'color', label: 'Primary theme color' }, 'not-a-color');
  assert.ok(badColor.error);

  const okLogo = PlatformSettingsService.validateValue({ type: 'asset_url', label: 'Website logo URL' }, '/uploads/logo.png');
  assert.deepEqual(okLogo, { value: '/uploads/logo.png' });
});

test('EmailService templates render Protocall branding and escape HTML', () => {
  const html = EmailService.getLifetimeAccessTemplate('<script>alert(1)</script>', 'VIP Plan');
  assert.ok(html.includes('Congratulations! You are one of our exclusive members.'));
  assert.ok(html.includes('#6D28D9'));
  assert.ok(!html.includes('<script>'));
});

test('LifetimeCampaignService enforces max_eligible_users under concurrent claims (100 and 1000 limits)', async () => {
  const db = require('../src/models');
  const SubscriptionService = require('../src/services/SubscriptionService');
  const LifetimeCampaignService = require('../src/services/LifetimeCampaignService');

  for (const limit of [100, 1000]) {
    let eligibleCount = limit - 2; // 2 slots left
    const grantedUsers = new Set();

    const origTx = db.sequelize.transaction;
    const origFindCamp = db.LifetimeCampaign.findOne;
    const origFindSub = db.Subscription.findOne;
    const origActivate = SubscriptionService.activateSubscription;
    const origUserUpdate = db.User.update;

    // Simple mutex to simulate DB row-level FOR UPDATE lock
    let locked = Promise.resolve();
    db.sequelize.transaction = async (fn) => {
      const prev = locked;
      let release;
      locked = new Promise((r) => { release = r; });
      await prev;
      try {
        return await fn({ LOCK: { UPDATE: 'UPDATE' } });
      } finally {
        release();
      }
    };
    db.LifetimeCampaign.findOne = async () => ({
      id: 'camp-1',
      is_enabled: true,
      max_eligible_users: limit,
      eligible_count: eligibleCount,
      plan_id: 'plan-vip',
      start_date: null,
      end_date: null,
      update: async (patch) => { eligibleCount = patch.eligible_count; },
    });
    db.Subscription.findOne = async ({ where }) => (
      grantedUsers.has(where.user_id) ? { id: 'sub-existing' } : null
    );
    SubscriptionService.activateSubscription = async (userId) => {
      grantedUsers.add(userId);
      return { id: `sub-${userId}` };
    };
    db.User.update = async () => [1];

    try {
      // 10 simultaneous registrations competing for the last 2 slots
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          LifetimeCampaignService.claimCampaignSlotIfEligible(`user-${idx}`)
        )
      );
      const granted = results.filter((r) => r.granted);
      assert.equal(granted.length, 2, `Expected exactly 2 granted for limit ${limit}`);
      assert.equal(eligibleCount, limit);
    } finally {
      db.sequelize.transaction = origTx;
      db.LifetimeCampaign.findOne = origFindCamp;
      db.Subscription.findOne = origFindSub;
      SubscriptionService.activateSubscription = origActivate;
      db.User.update = origUserUpdate;
    }
  }
});
