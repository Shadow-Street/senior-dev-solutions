const { test, describe, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { app, db, USERS, bearer } = require('./helpers');
const { fakeTable } = require('./fakeModels');
const PaymentController = require('../src/controllers/paymentController');
const SubscriptionService = require('../src/services/SubscriptionService');
const Checkout = require('../src/services/SubscriptionCheckoutService');
const CronService = require('../src/services/CronService');
const InvoiceService = require('../src/services/InvoiceService');
const EmailService = require('../src/services/EmailService');

const ADMIN = USERS.admin;
const PREMIUM = 'p0000000-0000-4000-8000-000000000001';
const VIP = 'p0000000-0000-4000-8000-000000000002';
const FREE = 'p0000000-0000-4000-8000-000000000003';
const ADV_PLAN = 'p0000000-0000-4000-8000-000000000004';
const OFF_PLAN = 'p0000000-0000-4000-8000-000000000005';
const ADV_ID = 'a0000000-0000-4000-8000-0000000000aa';
const ADV_USER = { id: '88888888-8888-4888-8888-888888888888', name: 'Adv', email: 'adv@example.test', app_role: 'advisor', role: 'user', status: 'active' };

let seq = 0;
const newUser = (extra = {}) => {
  seq += 1;
  const id = `${String(seq).padStart(8, '5')}-5555-4555-8555-${String(seq).padStart(12, '0')}`;
  return { id, name: `Target ${seq}`, email: `target${seq}@example.test`, app_role: 'user', role: 'user', status: 'active', is_premium: false, ...extra };
};

let t;
let orderCalls;
let locks;

function setup() {
  t = {
    users: fakeTable([{ ...USERS.user, is_premium: false }, { ...ADMIN }, { ...USERS.superAdmin }, { ...ADV_USER }]).install(mock, db.User),
    plans: fakeTable([
      { id: PREMIUM, name: 'Premium', price: 999, price_monthly: 999, price_annually: 9990, is_active: true, advisor_id: null, finfluencer_id: null },
      { id: VIP, name: 'VIP', price: 1999, price_monthly: 1999, price_annually: 19990, is_active: true, advisor_id: null, finfluencer_id: null },
      { id: FREE, name: 'Free', price: 0, price_monthly: 0, price_annually: 0, is_active: true, advisor_id: null, finfluencer_id: null },
      { id: ADV_PLAN, name: 'Alpha Picks', price: 500, price_monthly: 0, price_annually: 0, interval: 'monthly', is_active: true, advisor_id: ADV_ID, finfluencer_id: null },
      { id: OFF_PLAN, name: 'Premium Plus', price: 2999, price_monthly: 2999, price_annually: 0, is_active: false, advisor_id: null, finfluencer_id: null },
    ]).install(mock, db.SubscriptionPlan),
    advisors: fakeTable([{ id: ADV_ID, user_id: ADV_USER.id, status: 'approved', follower_count: 0 }]).install(mock, db.Advisor),
    subs: fakeTable().install(mock, db.Subscription),
    promos: fakeTable().install(mock, db.PromoCode),
    txns: fakeTable().install(mock, db.SubscriptionTransaction),
    funds: fakeTable().install(mock, db.FundTransaction),
    audit: fakeTable().install(mock, db.AuditLog),
    faudit: fakeTable().install(mock, db.FinancialAuditLog),
    platform: fakeTable().install(mock, db.PlatformSetting),
  };
  // Tokens resolve to the user rows (the same rows the routes lock and update).
  mock.method(db.User, 'findByPk', async (id) => t.users.rows.find((r) => r.id === id) || null);
  locks = [];
  mock.method(db.sequelize, 'transaction', async (cb) => cb({ LOCK: { UPDATE: 'FOR-UPDATE' } }));
  const findOne = db.User.findOne;
  mock.method(db.User, 'findOne', async (opts) => { locks.push(opts.lock); return findOne.call(db.User, opts); });
  mock.method(db.PromoCode, 'increment', async (field, opts) => {
    const row = t.promos.rows.find((r) => r.id === opts.where.id);
    if (row) row.uses_count += 1;
  });
  orderCalls = [];
  mock.method(PaymentController.razorpay.orders, 'create', async (o) => { orderCalls.push(o); return { id: `order_${orderCalls.length}`, ...o }; });
  mock.method(InvoiceService, 'generateInvoice', async () => null);
  mock.method(EmailService, 'sendEmail', async () => true);
}
beforeEach(setup);
afterEach(() => mock.restoreAll());

const auth = (u) => ({ Authorization: bearer(u) });
const addUser = (extra) => t.users.add(newUser(extra));
const grant = (user, id, body) => request(app).post(`/api/subscriptions/admin/users/${id}/lifetime`).set(auth(user)).send(body);
const revoke = (user, id, body) => request(app).delete(`/api/subscriptions/admin/users/${id}/lifetime`).set(auth(user)).send(body);
const activeRows = (id) => t.subs.rows.filter((s) => s.user_id === id && s.status === 'active');
const lifetimeRow = (id) => t.subs.rows.find((s) => s.user_id === id && s.is_lifetime && s.status === 'active');
const freeRow = (id) => t.subs.add({ user_id: id, plan_id: FREE, status: 'active', plan_type: 'Free', end_date: null, advisor_id: null, finfluencer_id: null, auto_renew: false });

describe('admin authz', () => {
  const routes = [
    ['get', '/api/subscriptions/admin/lifetime'],
    ['get', '/api/subscriptions/admin/lifetime/user-search?q=ab'],
    ['get', '/api/subscriptions/admin/lifetime/eligible-plans'],
    ['post', `/api/subscriptions/admin/users/${USERS.user.id}/lifetime`],
    ['delete', `/api/subscriptions/admin/users/${USERS.user.id}/lifetime`],
    ['get', `/api/subscriptions/admin/users/${USERS.user.id}/lifetime/history`],
  ];
  for (const [method, url] of routes) {
    test(`${method} ${url.split('?')[0].replace(USERS.user.id, ':id')}: guest 401, user 403`, async () => {
      assert.equal((await request(app)[method](url)).status, 401);
      assert.equal((await request(app)[method](url).set(auth(USERS.user))).status, 403);
    });
  }
});

describe('grant, change, revoke', () => {
  test('grant creates one lifetime row, replaces Free, sets is_premium and audits', async () => {
    const u = addUser();
    freeRow(u.id);
    const res = await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: '  Partner perk  ' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.subscription.is_lifetime, true);
    const row = lifetimeRow(u.id);
    assert.deepEqual([row.plan_id, row.plan_type, row.auto_renew, row.grant_source, row.granted_by], [PREMIUM, 'Premium', false, 'admin', ADMIN.id]);
    assert.equal(new Date(row.end_date).getUTCFullYear(), 9999);
    assert.equal(activeRows(u.id).length, 1, 'the Free row was replaced');
    assert.equal(t.users.rows.find((r) => r.id === u.id).is_premium, true);
    const log = t.audit.rows.at(-1);
    assert.deepEqual([log.action, log.entity_type, log.entity_id, log.user_id], ['lifetime_granted', 'user_lifetime', u.id, ADMIN.id]);
    assert.equal(log.new_data.reason, 'Partner perk');
    assert.equal(t.faudit.rows.at(-1).action, 'lifetime_granted');
    assert.ok(locks.includes('FOR-UPDATE'), 'the user row is locked');
  });

  test('same plan again 409 ALREADY_LIFETIME; a different plan replaces it (lifetime_changed)', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'first' });
    const again = await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'second' });
    assert.deepEqual([again.status, again.body.code], [409, 'ALREADY_LIFETIME']);
    const changed = await grant(ADMIN, u.id, { plan_id: VIP, reason: 'upgrade' });
    assert.equal(changed.status, 201);
    assert.equal(activeRows(u.id).length, 1, 'never two active rows');
    assert.equal(lifetimeRow(u.id).plan_type, 'VIP');
    assert.equal(t.audit.rows.at(-1).action, 'lifetime_changed');
    assert.equal(t.audit.rows.at(-1).old_data.plan_name, 'Premium');
  });

  test('a double click (two grants) leaves exactly one lifetime row', async () => {
    const u = addUser();
    const [a, b] = [await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'click' }), await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'click' })];
    assert.deepEqual([a.status, b.status], [201, 409]);
    assert.equal(t.subs.rows.filter((s) => s.user_id === u.id && s.is_lifetime && s.status === 'active').length, 1);
  });

  test('validation: reason, plan, user', async () => {
    const u = addUser();
    for (const reason of [undefined, '', '  ab ', 'x'.repeat(501), 7]) {
      const r = await grant(ADMIN, u.id, { plan_id: PREMIUM, reason });
      assert.deepEqual([r.status, r.body.code], [400, 'REASON_REQUIRED']);
    }
    for (const plan_id of [undefined, 'nope', FREE, ADV_PLAN, OFF_PLAN]) {
      const r = await grant(ADMIN, u.id, { plan_id, reason: 'valid reason' });
      assert.deepEqual([r.status, r.body.code], [400, 'PLAN_INVALID'], String(plan_id));
    }
    const missing = await grant(ADMIN, '99999999-9999-4999-8999-999999999999', { plan_id: PREMIUM, reason: 'valid reason' });
    assert.deepEqual([missing.status, missing.body.code], [404, 'USER_NOT_FOUND']);
    const bad = await grant(ADMIN, 'not-a-uuid', { plan_id: PREMIUM, reason: 'valid reason' });
    assert.equal(bad.status, 404);
    const off = addUser({ status: 'inactive' });
    const inactive = await grant(ADMIN, off.id, { plan_id: PREMIUM, reason: 'valid reason' });
    assert.deepEqual([inactive.status, inactive.body.code], [400, 'USER_INACTIVE']);
    assert.equal(t.subs.rows.length, 0);
  });

  test('refused while Razorpay autopay is on, with nothing changed', async () => {
    const u = addUser();
    const paid = t.subs.add({ user_id: u.id, plan_id: PREMIUM, status: 'active', plan_type: 'Premium', end_date: new Date(Date.now() + 86400000), auto_renew: true, razorpay_subscription_id: 'sub_1', advisor_id: null, finfluencer_id: null });
    const res = await grant(ADMIN, u.id, { plan_id: VIP, reason: 'valid reason' });
    assert.deepEqual([res.status, res.body.code], [409, 'AUTOPAY_ACTIVE']);
    assert.equal(paid.status, 'active');
    assert.equal(t.audit.rows.length, 0);
  });

  test('granting never touches an advisor subscription', async () => {
    const u = addUser();
    const adv = t.subs.add({ user_id: u.id, plan_id: ADV_PLAN, advisor_id: ADV_ID, status: 'active', end_date: new Date(Date.now() + 86400000) });
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'valid reason' });
    assert.equal(adv.status, 'active');
  });

  test('revoke ends the lifetime row, falls back to Free, clears is_premium, audits', async () => {
    const u = addUser();
    freeRow(u.id);
    await grant(ADMIN, u.id, { plan_id: VIP, reason: 'valid reason' });
    const noReason = await revoke(ADMIN, u.id, {});
    assert.deepEqual([noReason.status, noReason.body.code], [400, 'REASON_REQUIRED']);
    const res = await revoke(ADMIN, u.id, { reason: 'Contract ended' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.revoked, true);
    assert.equal(res.body.current.is_free, true);
    assert.equal(res.body.current.is_lifetime, false);
    const old = t.subs.rows.find((s) => s.is_lifetime);
    assert.deepEqual([old.status, old.auto_renew, old.cancellation_reason], ['cancelled', false, 'Contract ended']);
    assert.ok(new Date(old.end_date) <= new Date());
    assert.ok(old.cancellation_date);
    assert.equal(t.users.rows.find((r) => r.id === u.id).is_premium, false);
    assert.equal(t.audit.rows.at(-1).action, 'lifetime_revoked');
    const none = await revoke(ADMIN, u.id, { reason: 'again please' });
    assert.deepEqual([none.status, none.body.code], [404, 'NO_LIFETIME']);
  });
});

describe('lists, search, history', () => {
  test('history is the user\'s audit trail with actor, plan and reason', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'one' });
    await revoke(ADMIN, u.id, { reason: 'two' });
    const res = await request(app).get(`/api/subscriptions/admin/users/${u.id}/lifetime/history`).set(auth(ADMIN));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((i) => i.action).sort(), ['granted', 'revoked']);
    const granted = res.body.items.find((i) => i.action === 'granted');
    assert.deepEqual([granted.plan_name, granted.reason, granted.actor_name], ['Premium', 'one', ADMIN.email]);
    const call = t.audit.calls.filter((c) => c[0] === 'findAll').at(-1)[1];
    assert.deepEqual(call.where, { entity_type: 'user_lifetime', entity_id: u.id });
    assert.deepEqual(call.order, [['created_at', 'DESC']]);
  });

  test('list filters active vs revoked and searches by user', async () => {
    const a = addUser({ name: 'Zed Active' });
    const b = addUser({ name: 'Yan Revoked' });
    await grant(ADMIN, a.id, { plan_id: PREMIUM, reason: 'valid reason' });
    await grant(ADMIN, b.id, { plan_id: VIP, reason: 'valid reason' });
    await revoke(ADMIN, b.id, { reason: 'valid reason' });
    const get = (qs) => request(app).get(`/api/subscriptions/admin/lifetime${qs}`).set(auth(ADMIN));
    const active = await get('?status=active');
    assert.deepEqual(active.body.items.map((i) => i.user.id), [a.id]);
    assert.deepEqual([active.body.total, active.body.page, active.body.items[0].source, active.body.items[0].granted_by.id], [1, 1, 'admin', ADMIN.id]);
    const rev = await get('?status=revoked');
    assert.deepEqual(rev.body.items.map((i) => [i.user.id, i.reason]), [[b.id, 'valid reason']]);
    assert.ok(rev.body.items[0].revoked_at);
    const search = await get('?status=active&q=zed');
    assert.equal(search.body.total, 1);
    assert.equal((await get('?q=nobody-here')).body.total, 0);
  });

  test('user search needs 2-100 chars, caps at 20 and reports the current plan', async () => {
    const lt = addUser({ name: 'Searchable One' });
    await grant(ADMIN, lt.id, { plan_id: PREMIUM, reason: 'valid reason' });
    addUser({ name: 'Searchable Two' });
    const s = (q) => request(app).get('/api/subscriptions/admin/lifetime/user-search').query({ q }).set(auth(ADMIN));
    assert.equal((await s('a')).status, 400);
    assert.equal((await s('x'.repeat(101))).status, 400);
    const res = await s('searchable');
    assert.equal(res.status, 200);
    assert.equal(res.body.items.length, 2);
    const one = res.body.items.find((i) => i.id === lt.id);
    assert.deepEqual([one.is_lifetime, one.current_plan], [true, 'Premium']);
    assert.equal(res.body.items.find((i) => i.id !== lt.id).is_lifetime, false);
    const call = t.users.calls.filter((c) => c[0] === 'findAll').at(0)[1];
    assert.equal(call.limit, 20);
  });

  test('eligible plans are active, paid, platform only', async () => {
    const res = await request(app).get('/api/subscriptions/admin/lifetime/eligible-plans').set(auth(ADMIN));
    assert.deepEqual(res.body.items.map((p) => p.name).sort(), ['Premium', 'VIP']);
  });

  test('admin users list exposes is_lifetime and the lifetime=1 filter', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'valid reason' });
    t.subs.add({ user_id: USERS.user.id, plan_id: FREE, status: 'active', end_date: null, billing_cycle: 'monthly', advisor_id: null });
    const all = await request(app).get('/api/subscriptions/admin/users').set(auth(ADMIN));
    assert.deepEqual(all.body.items.map((i) => i.is_lifetime).sort(), [false, true]);
    const only = await request(app).get('/api/subscriptions/admin/users?lifetime=1').set(auth(ADMIN));
    assert.deepEqual(only.body.items.map((i) => [i.user.id, i.is_lifetime, i.status]), [[u.id, true, 'active']]);
  });
});

describe('lifetime is protected everywhere', () => {
  test('after "re-login" my-subscription reports is_lifetime and /auth/me keeps is_premium', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'valid reason' });
    const sub = await request(app).get('/api/subscriptions/my-subscription').set(auth(u)); // a fresh token
    assert.equal(sub.status, 200);
    assert.deepEqual([sub.body.is_lifetime, sub.body.is_free, sub.body.plan_type], [true, false, 'Premium']);
    const me = await request(app).get('/api/auth/me').set(auth(u));
    assert.equal(me.status, 200);
    assert.equal(JSON.stringify(me.body).includes('"is_premium":true'), true);
    const bill = await request(app).get('/api/subscriptions/my-billing').set(auth(u));
    assert.equal(bill.status, 200);
    assert.deepEqual([bill.body.subscription.is_lifetime, bill.body.subscription.renews], [true, false]);
  });

  test('a paid order settled after a lifetime grant keeps the lifetime plan and flags a refund', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'valid reason' });
    const order = { id: 'order_late', amount: 199900, notes: { userId: u.id, planId: VIP, cycle: 'monthly' } };
    const out = await Checkout.fulfilPayment({ order, paymentId: 'pay_late', userId: u.id });
    const row = lifetimeRow(u.id);
    assert.ok(row, 'still lifetime');
    assert.equal(row.plan_id, PREMIUM);
    assert.equal(activeRows(u.id).length, 1, 'no 30-day VIP row was created');
    assert.equal(out.subscription.id, row.id);
    assert.deepEqual([t.txns.rows.at(-1).transaction_id, t.txns.rows.at(-1).subscription_id], ['pay_late', row.id], 'payment recorded (idempotency key)');
    assert.equal(t.funds.rows.at(-1).amount, 1999);
    const flag = t.audit.rows.find((r) => r.action === 'payment_after_lifetime');
    assert.deepEqual([flag && flag.new_data.refund_required, flag && flag.new_data.payment_id], [true, 'pay_late']);
    // a retry is a replay, not a second record
    assert.equal((await Checkout.fulfilPayment({ order, paymentId: 'pay_late', userId: u.id })).alreadyProcessed, true);
    assert.equal(t.txns.rows.filter((r) => r.transaction_id === 'pay_late').length, 1);
  });

  test('raw CRUD writes cannot set lifetime fields; customers never see granted_by', async () => {
    const u = addUser();
    const created = await request(app).post('/api/subscriptions').set(auth(ADMIN))
      .send({ user_id: u.id, plan_id: PREMIUM, status: 'active', plan_type: 'Premium', is_lifetime: true, granted_by: ADMIN.id, grant_source: 'admin' });
    assert.ok([200, 201].includes(created.status), JSON.stringify(created.body));
    const raw = t.subs.rows.find((r) => r.user_id === u.id);
    assert.deepEqual([Boolean(raw.is_lifetime), raw.granted_by ?? null, raw.grant_source ?? null], [false, null, null]);

    const v = addUser();
    await grant(ADMIN, v.id, { plan_id: PREMIUM, reason: 'valid reason' });
    const row = lifetimeRow(v.id);
    await request(app).put(`/api/subscriptions/${row.id}`).set(auth(ADMIN)).send({ is_lifetime: false, notes: 'x' });
    assert.equal(row.is_lifetime, true, 'a raw PUT cannot clear lifetime');
    const mine = await request(app).get('/api/subscriptions/my-subscription').set(auth(v));
    assert.equal(mine.body.is_lifetime, true);
    assert.equal('granted_by' in mine.body, false);
  });

  test('cron expiry and reminders skip lifetime rows even with an old end date', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'valid reason' });
    lifetimeRow(u.id).end_date = new Date(Date.now() - 86400000); // simulate a corrupted sentinel
    const normal = t.subs.add({ user_id: USERS.user.id, plan_id: PREMIUM, status: 'active', plan_type: 'Premium', end_date: new Date(Date.now() - 86400000), advisor_id: null, finfluencer_id: null, auto_renew: false });
    await CronService.checkExpiredSubscriptions();
    assert.equal(lifetimeRow(u.id).status, 'active');
    assert.equal(normal.status, 'expired');
    assert.equal(t.users.rows.find((r) => r.id === u.id).is_premium, true);

    t.subs.calls.length = 0;
    await CronService.checkExpiringSubscriptions();
    const where = t.subs.calls.find((c) => c[0] === 'findAll')[1].where;
    assert.deepEqual(where.is_lifetime, { [require('sequelize').Op.not]: true });
  });

  test('checkout of a platform plan is refused 409 LIFETIME_ACTIVE and never reaches Razorpay; advisor plans still work', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'valid reason' });
    const res = await request(app).post('/api/payments/create-order').set(auth(u)).send({ planId: VIP, cycle: 'monthly' });
    assert.deepEqual([res.status, res.body.code], [409, 'LIFETIME_ACTIVE']);
    const val = await request(app).post('/api/subscriptions/promo-codes/validate').set(auth(u)).send({ code: 'ANY', planId: VIP, cycle: 'monthly' });
    assert.deepEqual([val.status, val.body.code], [409, 'LIFETIME_ACTIVE']);
    assert.equal(orderCalls.length, 0);
    const adv = await request(app).post('/api/payments/create-order').set(auth(u)).send({ planId: ADV_PLAN });
    assert.equal(adv.status, 200, JSON.stringify(adv.body));
    assert.equal(orderCalls.length, 1);
  });

  test('cancel, autopay and reactivate answer 409 LIFETIME and change nothing', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'valid reason' });
    const row = lifetimeRow(u.id);
    for (const [url, body] of [['/cancel', { reason: 'bye' }], ['/autopay/enable', {}], ['/autopay/disable', {}], ['/reactivate', {}]]) {
      const res = await request(app).post(`/api/subscriptions${url}`).set(auth(u)).send(body);
      assert.deepEqual([res.status, res.body.code], [409, 'LIFETIME'], url);
    }
    assert.deepEqual([row.status, row.auto_renew, row.is_lifetime], ['active', false, true]);
  });

  test('webhook renewals and cancellations never touch a lifetime row', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/controllers/paymentController.js'), 'utf8');
    assert.equal((src.match(/!SubscriptionService\.isLifetime\(subscription\)/g) || []).length, 2);
  });

  test('refund and pro-rating do not crash on the sentinel date', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'valid reason' });
    const row = lifetimeRow(u.id);
    const calc = await SubscriptionService.calculateRefundAmount(row.id);
    assert.equal(calc.refundAmount, 0);
    await assert.rejects(SubscriptionService.calculateProRatedAmount(u.id, VIP), (e) => e.code === 'LIFETIME');
  });

  test('constants and helpers', () => {
    assert.equal(SubscriptionService.LIFETIME_END_DATE.toISOString().slice(0, 10), '9999-12-31');
    assert.equal(SubscriptionService.isLifetime({ is_lifetime: 1 }), true);
    assert.equal(SubscriptionService.isLifetime({ is_lifetime: 0 }), false);
    assert.equal(SubscriptionService.isLifetime(null), false);
  });
});

describe('migration 027 and models', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../src/migrations/027_lifetime_subscriptions_and_coupon_restrictions.sql'), 'utf8');
  test('is guarded, re-runnable and documents rollback', () => {
    for (const c of ['is_lifetime', 'granted_by', 'grant_source', 'grants_lifetime', 'allowed_user_ids', 'allowed_roles', 'idx_subscriptions_lifetime_status']) {
      assert.ok(sql.includes(c), c);
    }
    assert.equal((sql.match(/information_schema\./g) || []).length, 7);
    assert.match(sql, /ROLLBACK/);
    assert.doesNotMatch(sql, /DROP TABLE|DELETE FROM|UPDATE `/i);
  });
  test('models match', () => {
    const sub = db.Subscription.rawAttributes;
    const promo = db.PromoCode.rawAttributes;
    for (const k of ['is_lifetime', 'granted_by', 'grant_source']) assert.ok(sub[k], k);
    for (const k of ['grants_lifetime', 'allowed_user_ids', 'allowed_roles']) assert.ok(promo[k], k);
    assert.equal(sub.is_lifetime.defaultValue, false);
  });
  test('invoice prints Lifetime for the sentinel year', () => {
    assert.match(fs.readFileSync(path.join(__dirname, '../src/services/InvoiceService.js'), 'utf8'), /'Lifetime'/);
  });
});

// ------------------------------------------------------------------ coupons
describe('lifetime coupons', () => {
  const adminPost = (body) => request(app).post('/api/subscriptions/promo-codes').set(auth(ADMIN)).send(body);
  const adminPut = (id, body) => request(app).put(`/api/subscriptions/promo-codes/${id}`).set(auth(ADMIN)).send(body);
  const order = (u, couponCode, planId = PREMIUM) => request(app).post('/api/payments/create-order').set(auth(u)).send({ planId, cycle: 'monthly', couponCode });
  const validate = (u, code, planId = PREMIUM) => request(app).post('/api/subscriptions/promo-codes/validate').set(auth(u)).send({ code, planId, cycle: 'monthly' });
  let n = 0;
  const lifeCode = (extra = {}) => {
    n += 1;
    return t.promos.add({
      id: `lc${n}`, code: `LIFE${n}`, discount_percent: 100, discount_amount: null, is_active: true, uses_count: 0,
      max_uses: 10, expires_at: null, applicable_to: 'all', one_time_per_user: false, applies_to_renewal: true,
      grants_lifetime: true, allowed_user_ids: null, allowed_roles: null, ...extra,
    });
  };

  test('create: accepts a valid lifetime code, dedupes and lowercases ids', async () => {
    const u = addUser();
    const res = await adminPost({ code: 'forever', discount_percent: 100, max_uses: 5, grants_lifetime: true, allowed_user_ids: [u.id, u.id.toUpperCase()], allowed_roles: ['advisor', 'advisor'], applicable_to: [PREMIUM] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const row = t.promos.rows[0];
    assert.deepEqual([row.grants_lifetime, row.allowed_user_ids, row.allowed_roles], [true, [u.id], ['advisor']]);
  });

  test('create: lifetime rules and list validation', async () => {
    const u = addUser();
    const ok = { code: 'BASE', discount_percent: 100, max_uses: 5, grants_lifetime: true };
    const cases = [
      [{ discount_percent: 50 }, /exactly 100%/],
      [{ discount_percent: undefined, discount_amount: 500 }, /100%|percentage/],
      [{ max_uses: undefined }, /usage limit/],
      [{ applicable_to: [ADV_PLAN] }, /paid platform plans/],
      [{ applicable_to: [FREE] }, /paid platform plans/],
      [{ applicable_to: [OFF_PLAN] }, /paid platform plans/],
      [{ grants_lifetime: 'yes' }, /grants_lifetime/],
      [{ allowed_roles: ['wizard'] }, /allowed_roles/],
      [{ allowed_user_ids: ['not-a-uuid'] }, /allowed_user_ids/],
      [{ allowed_user_ids: '5' }, /allowed_user_ids/],
      [{ allowed_user_ids: ['99999999-9999-4999-8999-999999999999'] }, /does not exist/],
      [{ allowed_user_ids: Array.from({ length: 501 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`) }, /at most 500/],
    ];
    for (const [patch, re] of cases) {
      const res = await adminPost({ ...ok, ...patch });
      assert.equal(res.status, 400, JSON.stringify(patch));
      assert.match(res.body.error, re);
    }
    assert.equal(t.promos.rows.length, 0);
    assert.equal(u.status, 'active');
  });

  test('update judges the merged code: cannot make a lifetime code partial', async () => {
    const row = lifeCode();
    const bad = await adminPut(row.id, { discount_percent: 40 });
    assert.equal(bad.status, 400);
    const good = await adminPut(row.id, { allowed_roles: ['user'] });
    assert.equal(good.status, 200);
    assert.deepEqual(row.allowed_roles, ['user']);
  });

  test('a lifetime code is not available to non-admins to manage', async () => {
    assert.equal((await request(app).post('/api/subscriptions/promo-codes').send({})).status, 401);
    assert.equal((await request(app).post('/api/subscriptions/promo-codes').set(auth(USERS.user)).send({})).status, 403);
  });

  test('validate returns grants_lifetime', async () => {
    const u = addUser();
    const c = lifeCode();
    const res = await validate(u, c.code);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.isFree, res.body.grants_lifetime], [true, true]);
    t.promos.add({ id: 'plain', code: 'PLAIN', discount_percent: 100, max_uses: 5, uses_count: 0, is_active: true, applicable_to: 'all', grants_lifetime: false });
    assert.equal((await validate(u, 'PLAIN')).body.grants_lifetime, false);
  });

  test('redeeming creates a lifetime row, transaction rows, audit; Razorpay is never called', async () => {
    const u = addUser();
    freeRow(u.id);
    const c = lifeCode();
    const res = await order(u, c.code);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.free, true);
    assert.equal(orderCalls.length, 0, 'Razorpay orders.create must not be called');
    const row = lifetimeRow(u.id);
    assert.deepEqual([row.grant_source, row.granted_by, row.plan_type, row.payment_method_id, row.auto_renew], ['coupon', null, 'Premium', 'coupon', false]);
    assert.equal(new Date(row.end_date).getUTCFullYear(), 9999);
    assert.equal(activeRows(u.id).length, 1);
    assert.deepEqual([t.txns.rows[0].amount, t.txns.rows[0].payment_method, t.txns.rows[0].coupon_used, t.txns.rows[0].subscription_id], [0, 'coupon', c.code, row.id]);
    assert.equal(t.funds.rows[0].source, 'coupon');
    assert.equal(c.uses_count, 1);
    assert.equal(t.users.rows.find((r) => r.id === u.id).is_premium, true);
    const log = t.audit.rows.at(-1);
    assert.deepEqual([log.action, log.entity_type, log.entity_id], ['lifetime_coupon_redeemed', 'user_lifetime', u.id]);
    // and the user now sees it
    assert.equal((await request(app).get('/api/subscriptions/my-subscription').set(auth(u))).body.is_lifetime, true);
    // a second platform purchase is refused
    assert.equal((await order(u, c.code, VIP)).body.code, 'LIFETIME_ACTIVE');
    assert.equal(orderCalls.length, 0);
  });

  test('a lifetime code upgrades a user already paying for the same plan', async () => {
    const u = addUser();
    const paid = t.subs.add({ user_id: u.id, plan_id: PREMIUM, status: 'active', plan_type: 'Premium', end_date: new Date(Date.now() + 5 * 86400000), advisor_id: null, finfluencer_id: null });
    const res = await order(u, lifeCode().code);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(paid.status, 'cancelled');
    assert.ok(lifetimeRow(u.id));
  });

  test('restricted by user id: listed user ok, others get the generic message at validate and redeem', async () => {
    const yes = addUser();
    const no = addUser();
    const c = lifeCode({ allowed_user_ids: [yes.id] });
    assert.equal((await validate(yes, c.code)).status, 200);
    const refused = await validate(no, c.code);
    assert.deepEqual([refused.status, refused.body.error], [400, 'This promo code is not valid']);
    const refusedOrder = await order(no, c.code);
    assert.equal(refusedOrder.status, 400);
    assert.equal(t.subs.rows.filter((s) => s.user_id === no.id).length, 0);
    assert.equal((await order(yes, c.code)).status, 200);
    assert.equal(orderCalls.length, 0);
  });

  test('restricted by role: advisor ok, user refused', async () => {
    const adv = addUser({ app_role: 'advisor' });
    const usr = addUser();
    const c = lifeCode({ allowed_roles: ['advisor'] });
    assert.equal((await validate(adv, c.code)).status, 200);
    assert.equal((await validate(usr, c.code)).body.error, 'This promo code is not valid');
    // role fallback to users.role when app_role is empty
    const legacy = addUser({ app_role: null, role: 'advisor' });
    assert.equal((await validate(legacy, c.code)).status, 200);
  });

  test('the restriction is enforced again on the locked read at redemption', async () => {
    const u = addUser();
    const c = lifeCode({ allowed_roles: ['user'] });
    const original = db.PromoCode.findOne;
    let reads = 0;
    mock.method(db.PromoCode, 'findOne', async (opts) => {
      const row = await original.call(db.PromoCode, opts);
      if (row && ++reads === 2) row.allowed_roles = ['advisor']; // changed between quote and lock
      return row;
    });
    const res = await order(u, c.code);
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'This promo code is not valid');
    assert.equal(t.subs.rows.length, 0);
    assert.equal(c.uses_count, 0);
    assert.equal(orderCalls.length, 0);
  });

  test('a lifetime code needs max_uses or an allow-list (create, update, and old codes at checkout)', async () => {
    const res = await adminPost({ code: 'ONCE', discount_percent: 100, one_time_per_user: true, grants_lifetime: true });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /total usage limit or a list of allowed users/);
    const u = addUser();
    assert.equal((await adminPost({ code: 'NAMED', discount_percent: 100, one_time_per_user: true, grants_lifetime: true, allowed_user_ids: [u.id] })).status, 201);
    const capped = lifeCode();
    const lift = await adminPut(capped.id, { max_uses: null });
    assert.equal(lift.status, 400, 'removing the cap from a stored lifetime code is refused');
    // a code stored before the rule existed
    const legacy = lifeCode({ max_uses: null, one_time_per_user: true });
    const refused = await order(addUser(), legacy.code);
    assert.deepEqual([refused.status, refused.body.error], [400, 'This promo code is not valid']);
    assert.equal(legacy.uses_count, 0);
    assert.equal(orderCalls.length, 0);
  });

  test('a free code redeemed after a lifetime grant (race past the quote) is refused under the lock', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: VIP, reason: 'valid reason' });
    const c = lifeCode();
    const quote = { plan: t.plans.rows.find((p) => p.id === PREMIUM), kind: 'platform', cycle: 'monthly', coupon: c, isFree: true, baseAmount: 999, discountAmount: 999, finalAmount: 0, amountInPaise: 0 };
    await assert.rejects(
      Checkout.activateFree({ userId: u.id, quote }),
      (e) => e.code === 'LIFETIME_ACTIVE' && e.status === 409,
    );
    assert.equal(lifetimeRow(u.id).plan_id, VIP, 'the lifetime row is untouched');
    assert.equal(c.uses_count, 0);
  });

  test('a 100% code is refused while Razorpay autopay bills the current plan', async () => {
    const u = addUser();
    const billed = t.subs.add({ user_id: u.id, plan_id: PREMIUM, status: 'active', plan_type: 'Premium', end_date: new Date(Date.now() + 5 * 86400000), advisor_id: null, finfluencer_id: null, auto_renew: true, razorpay_subscription_id: 'sub_123' });
    const c = lifeCode();
    const res = await order(u, c.code);
    assert.deepEqual([res.status, res.body.code], [409, 'AUTOPAY_ACTIVE']);
    assert.equal(billed.status, 'active');
    assert.equal(c.uses_count, 0);
    assert.equal(lifetimeRow(u.id), undefined);
  });

  test('activateSubscription itself refuses to replace a lifetime row unless granting lifetime', async () => {
    const u = addUser();
    await grant(ADMIN, u.id, { plan_id: PREMIUM, reason: 'valid reason' });
    await assert.rejects(SubscriptionService.activateSubscription(u.id, VIP, 'month'), (e) => e.code === 'LIFETIME');
    assert.equal(lifetimeRow(u.id).plan_id, PREMIUM);
  });

  test('max_uses, expiry, deactivation and one_time_per_user are honoured', async () => {
    const [a, b, c2] = [addUser(), addUser(), addUser()];
    const one = lifeCode({ max_uses: 1 });
    assert.equal((await order(a, one.code)).status, 200);
    const exhausted = await order(b, one.code);
    assert.equal(exhausted.status, 400);
    assert.match(exhausted.body.error, /usage limit/);
    assert.equal(t.subs.rows.filter((s) => s.user_id === b.id).length, 0);

    const expired = lifeCode({ expires_at: new Date(Date.now() - 1000) });
    assert.equal((await order(c2, expired.code)).body.error, 'This promo code is not valid');
    const off = lifeCode({ is_active: false });
    assert.equal((await order(c2, off.code)).body.error, 'This promo code is not valid');

    const d = addUser();
    const once = lifeCode({ max_uses: null, one_time_per_user: true, allowed_user_ids: [d.id] });
    assert.equal((await order(d, once.code)).status, 200);
    await SubscriptionService.getCurrentSubscription(d.id);
    // the user loses lifetime, then tries to reuse the one-time code
    await revoke(ADMIN, d.id, { reason: 'valid reason' });
    const again = await order(d, once.code);
    assert.equal(again.status, 400);
    assert.equal(again.body.error, 'You have already used this promo code');
    assert.equal(orderCalls.length, 0);
  });
});
