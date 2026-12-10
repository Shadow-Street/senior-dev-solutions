const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, db, USERS, bearer, stubUserLookup } = require('./helpers');
const { fakeTable } = require('./fakeModels');
const { IndianApi, IndianApiService, toQuote } = require('../src/services/IndianApiService');

const KEY = 'test-indianapi-key-000000000000000000000000000000';
const NOW = new Date('2026-12-08T10:30:00Z');
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const MASTER = [
  { symbol: 'IDEA.NS', name: 'Vodafone Idea', exchange: 'NSE', isin: 'INE669E01016', base_symbol: 'IDEA', is_active: true, instrument_type: 'EQUITY' },
  { symbol: 'TECHM.NS', name: 'Tech Mahindra', exchange: 'NSE', isin: 'INE669C01036', base_symbol: 'TECHM', is_active: true, instrument_type: 'EQUITY' },
  { symbol: 'RRKABEL.BO', name: 'RR Kabel', exchange: 'BSE', isin: 'INE777K01022', base_symbol: 'RRKABEL', is_active: true, instrument_type: 'EQUITY' },
  { symbol: 'DATAPATTNS.BO', name: 'Data Patterns', exchange: 'BSE', isin: 'INE0IX101010', base_symbol: 'DATAPATTNS', is_active: true, instrument_type: 'EQUITY' },
];
const MOST_ACTIVE = [
  { ticker: 'VODA.NS', company: 'Vodafone Idea', price: 11.83, percent_change: 1.63, net_change: 0.19, volume: 374117037, high: 12.07, low: 11.55, open: 11.59, '52_week_high': 15.79, '52_week_low': 8.13 },
  { ticker: 'KTKM.NS', company: 'Kotak Mahindra Bank', price: 1800, percent_change: -0.5, net_change: -9, volume: 100 },
  { ticker: 'BAD.NS', company: 'No Price Ltd', price: 0 },
];
const TRENDING = { trending_stocks: {
  top_gainers: [{ company_name: 'Data Patterns (India)', ric: 'DATP.BO', price: '4806.40', percent_change: '9.26', net_change: '407.40', exchange_type: 'BSE', volume: '492045', year_high: '5000', year_low: '2131' }],
  top_losers: [{ company_name: 'R R Kabel', ric: 'RRKA.BO', price: '1200', percent_change: '-4', net_change: '-50', exchange_type: 'BSE' }],
} };
const BODIES = {
  '/NSE_most_active': MOST_ACTIVE,
  '/trending': TRENDING,
  '/price_shockers': { NSE_PriceShocker: [{ displayName: 'Tech Mahindra', ric: 'TEML.NS', nseCode: 'TECHM', isInId: 'INE669C01036', price: '956', percentChange: '-0.73', netChange: '-7.05' }], BSE_PriceShocker: [] },
  '/news': [{ title: 'Markets rise', summary: 's', url: 'https://www.livemint.com/a', image_url: 'javascript:alert(1)', pub_date: '2026-12-08', source: 'LiveMint' }, { title: 'No url', url: 'ftp://x' }],
};

let snaps;
let usage;
let fetches;
let audits;

/** Emulates the four raw statements the service issues (budget + claim). */
function fakeSql(sql, { replacements: r }) {
  if (sql.startsWith('INSERT IGNORE INTO api_request_usage')) {
    if (!usage.has(r[0])) usage.set(r[0], 0);
    return [undefined, 1];
  }
  if (sql.startsWith('UPDATE api_request_usage')) {
    const [, key, cap] = r;
    if (usage.get(key) < cap) { usage.set(key, usage.get(key) + 1); return [undefined, 1]; }
    return [undefined, 0];
  }
  if (sql.startsWith('INSERT IGNORE INTO market_feed_snapshots')) {
    if (!snaps.rows.some((x) => x.feed === r[0])) snaps.add({ id: `id-${r[0]}`, feed: r[0], payload: null, fetched_at: null, attempted_at: null, last_error: null });
    return [undefined, 1];
  }
  if (sql.startsWith('UPDATE market_feed_snapshots')) {
    const [at, , feed, cutoff] = r;
    const row = snaps.rows.find((x) => x.feed === feed);
    if (row.attempted_at && row.attempted_at >= cutoff) return [undefined, 0];
    row.attempted_at = at;
    return [undefined, 1];
  }
  throw new Error(`unexpected SQL: ${sql}`);
}

function fetchImpl(handler = (path) => jsonRes(200, BODIES[path] || [])) {
  return async (url, opts) => {
    const path = new URL(url).pathname;
    fetches.push({ path, key: opts.headers['x-api-key'], redirect: opts.redirect });
    return handler(path);
  };
}

const service = (extra = {}) => new IndianApiService({ fetchImpl: fetchImpl(), sleep: async () => {}, now: () => NOW, ...extra });

beforeEach(() => {
  process.env.INDIANAPI_KEY = KEY;
  delete process.env.INDIANAPI_MONTHLY_CAP;
  snaps = fakeTable().install(mock, db.MarketFeedSnapshot);
  fakeTable(MASTER).install(mock, db.Stock);
  usage = new Map();
  fetches = [];
  audits = [];
  mock.method(db.sequelize, 'query', async (sql, opts) => fakeSql(sql, opts));
  mock.method(db.ApiRequestUsage, 'findOne', async ({ where }) => (usage.has(where.usage_key) ? { count: usage.get(where.usage_key) } : null));
  mock.method(db.AuditLog, 'create', async (row) => { audits.push(row); return row; });
  stubUserLookup();
  Object.assign(IndianApi, { fetchImpl: fetchImpl(), sleep: async () => {}, now: () => NOW, cache: null, resolverCache: null, running: null });
});

afterEach(() => {
  process.env.INDIANAPI_KEY = '';
  mock.restoreAll();
});

// ---- normalisation and linking ----------------------------------------------

test('quotes: string numbers become numbers, unusable rows are dropped', () => {
  const q = toQuote('BSE', TRENDING.trending_stocks.top_gainers[0], () => 'X.BO');
  assert.equal(q.current_price, 4806.4);
  assert.equal(q.change_percent, 9.26);
  assert.equal(q.volume, 492045);
  assert.equal(q.year_high, 5000);
  assert.equal(q.ric, 'DATP.BO');
  assert.equal(toQuote('NSE', { company: 'X', price: '0' }, () => null), null);
  assert.equal(toQuote('NSE', { price: 10 }, () => null), null);
});

test('refresh links RIC rows to master symbols by ISIN, NSE code and name; unknown names stay unlinked', async () => {
  const svc = service();
  const out = await svc.refresh(['nse_most_active', 'trending', 'price_shockers']);
  assert.deepEqual(out, { nse_most_active: 'ok', trending: 'ok', price_shockers: 'ok' });
  const row = (f) => snaps.rows.find((r) => r.feed === f);
  const active = row('nse_most_active').payload.items;
  assert.deepEqual(active.map((q) => [q.symbol, q.ric]), [['IDEA.NS', 'VODA.NS'], [null, 'KTKM.NS']]);
  assert.equal(row('trending').payload.gainers[0].symbol, 'DATAPATTNS.BO'); // "(India)" ignored
  assert.equal(row('trending').payload.losers[0].symbol, 'RRKABEL.BO'); // "R R Kabel" == "RR Kabel"
  assert.equal(row('price_shockers').payload.nse[0].symbol, 'TECHM.NS');
  assert.ok(fetches.every((f) => f.key === KEY && f.redirect === 'error')); // key never follows a redirect
});

test('news keeps only http(s) links', async () => {
  await service().refresh(['news']);
  const items = snaps.rows.find((r) => r.feed === 'news').payload.items;
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://www.livemint.com/a');
  assert.equal(items[0].image_url, null);
});

// ---- budget, claims, failures -----------------------------------------------

test('the monthly cap is never exceeded: requests past it are not sent', async () => {
  process.env.INDIANAPI_MONTHLY_CAP = '2';
  const out = await service().refresh(['nse_most_active', 'trending', 'price_shockers', 'news']);
  assert.deepEqual(out, { nse_most_active: 'ok', trending: 'ok', price_shockers: 'budget_exhausted' });
  assert.equal(fetches.length, 2);
  assert.equal(usage.get('indianapi:2026-12'), 2);
  assert.equal(snaps.rows.find((r) => r.feed === 'price_shockers').last_error, 'budget_exhausted');
});

test('a feed attempted within the hour (any server, any restart) is not fetched again', async () => {
  await service().refresh(['nse_most_active']);
  const later = service({ now: () => new Date(NOW.getTime() + 30 * 60 * 1000) });
  assert.deepEqual(await later.refresh(['nse_most_active']), { nse_most_active: 'recently_attempted' });
  const next = service({ now: () => new Date(NOW.getTime() + 61 * 60 * 1000) });
  assert.deepEqual(await next.refresh(['nse_most_active']), { nse_most_active: 'ok' });
  assert.equal(fetches.length, 2);
});

test('429 stops the batch and keeps the previous snapshot', async () => {
  snaps.add({ id: 'a', feed: 'nse_most_active', payload: { items: [{ symbol: 'OLD.NS' }] }, fetched_at: new Date('2026-12-07T10:15:00Z'), attempted_at: null, last_error: null });
  const svc = service({ fetchImpl: fetchImpl(() => jsonRes(429, { message: 'Too many' })) });
  const out = await svc.refresh(['nse_most_active', 'trending']);
  assert.deepEqual(out, { nse_most_active: 'rate_limited' });
  const row = snaps.rows.find((r) => r.feed === 'nse_most_active');
  assert.deepEqual(row.payload, { items: [{ symbol: 'OLD.NS' }] });
  assert.equal(row.last_error, 'rate_limited');
  assert.equal(fetches.length, 1);
});

test('empty or malformed responses are rejected and do not replace the snapshot', async () => {
  const svc = service({ fetchImpl: fetchImpl((p) => (p === '/trending' ? jsonRes(200, { trending_stocks: {} }) : jsonRes(200, 'not json shape'))) });
  const out = await svc.refresh(['trending', 'nse_most_active']);
  assert.deepEqual(out, { trending: 'empty_response', nse_most_active: 'empty_response' });
  assert.ok(snaps.rows.every((r) => r.payload === null && r.fetched_at === null));
});

test('without INDIANAPI_KEY nothing is fetched', async () => {
  process.env.INDIANAPI_KEY = '';
  assert.deepEqual(await service().refresh(), { disabled: true });
  assert.equal(fetches.length, 0);
});

// ---- readers ----------------------------------------------------------------

test('market-data serves the IndianAPI snapshot when Dhan is off, without calling IndianAPI', async () => {
  await IndianApi.refresh(['nse_most_active', 'trending', 'price_shockers']);
  fetches = [];
  IndianApi.cache = null;
  const res = await request(app).get('/api/stocks/market-data');
  assert.equal(res.status, 200);
  assert.equal(res.body.meta.provider, 'IndianAPI');
  assert.equal(res.body.meta.delayed, true);
  assert.deepEqual(res.body.stocks.map((s) => s.symbol), ['IDEA.NS', 'DATAPATTNS.BO', 'RRKABEL.BO']); // unlinked Kotak left out
  assert.deepEqual(res.body.gainers.map((s) => s.symbol), ['DATAPATTNS.BO']);
  assert.deepEqual(res.body.trending.map((s) => s.symbol), ['TECHM.NS']);
  assert.deepEqual(res.body.most_active_bse, []); // bse_most_active not fetched in this test
  assert.equal(fetches.length, 0);
  assert.ok(!JSON.stringify(res.body).includes(KEY));
});

test('feeds route: whitelisted names only, last snapshot only', async () => {
  await IndianApi.refresh(['news']);
  fetches = [];
  IndianApi.cache = null;
  const ok = await request(app).get('/api/stocks/feeds/news');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.source, 'IndianAPI');
  assert.equal(ok.body.data.items[0].title, 'Markets rise');
  for (const bad of ['ipo', 'constructor', '__proto__', 'NSE_most_active']) {
    assert.equal((await request(app).get(`/api/stocks/feeds/${bad}`)).status, 404, bad);
  }
  assert.equal(fetches.length, 0);
});

// ---- admin ------------------------------------------------------------------

test('admin status/refresh: admins only, feed whitelisted, refresh audited, key never returned', async () => {
  assert.equal((await request(app).get('/api/admin/market-data/indianapi').set('Authorization', bearer(USERS.user))).status, 403);
  assert.equal((await request(app).post('/api/admin/market-data/indianapi/refresh').set('Authorization', bearer(USERS.user))).status, 403);
  assert.equal((await request(app).get('/api/admin/market-data/indianapi')).status, 401);

  // Refresh spends the shared provider quota: plain admins may read status but not refresh.
  assert.equal((await request(app).post('/api/admin/market-data/indianapi/refresh').set('Authorization', bearer(USERS.admin)).send({})).status, 403);
  const bad = await request(app).post('/api/admin/market-data/indianapi/refresh').set('Authorization', bearer(USERS.superAdmin)).send({ feed: 'toString' });
  assert.equal(bad.status, 400);

  const res = await request(app).post('/api/admin/market-data/indianapi/refresh').set('Authorization', bearer(USERS.superAdmin)).send({ feed: 'news' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.results, { news: 'ok' });
  assert.equal(res.body.status.used, 1);
  assert.equal(res.body.status.manual_used, 1);
  assert.equal(res.body.status.cap, 450);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'market_data.indianapi.refresh');

  const status = await request(app).get('/api/admin/market-data/indianapi').set('Authorization', bearer(USERS.admin));
  assert.equal(status.status, 200);
  assert.equal(status.body.feeds.find((f) => f.feed === 'news').last_error, null);
  assert.ok(!JSON.stringify([res.body, status.body, audits]).includes(KEY));
});

test('admin refresh answers 409 when the key is not configured', async () => {
  process.env.INDIANAPI_KEY = '';
  const res = await request(app).post('/api/admin/market-data/indianapi/refresh').set('Authorization', bearer(USERS.superAdmin)).send({});
  assert.equal(res.status, 409);
  assert.equal(fetches.length, 0);
});

test('manual refreshes have their own monthly sub-cap inside the main cap', async () => {
  usage.set('indianapi-manual:2026-12', 30);
  const out = await service().refresh(['news'], { manual: true });
  assert.deepEqual(out, { news: 'budget_exhausted' });
  assert.equal(fetches.length, 0);
  assert.equal(usage.get('indianapi:2026-12'), undefined); // main budget untouched
  assert.deepEqual(await service({ now: () => new Date(NOW.getTime() + 2 * 3600e3) }).refresh(['news']), { news: 'ok' }); // schedule still runs
});

test('the monthly cap can never be configured above the provider limit', () => {
  process.env.INDIANAPI_MONTHLY_CAP = '5000';
  assert.equal(service().cap, 500);
  process.env.INDIANAPI_MONTHLY_CAP = 'abc';
  assert.equal(service().cap, 450);
});

test('a stock master failure costs no provider request', async () => {
  mock.method(db.Stock, 'findAll', async () => { throw new Error('Unknown column isin'); });
  const out = await service().refresh(['nse_most_active', 'news']);
  assert.deepEqual(out, { nse_most_active: 'store_failed', news: 'ok' }); // news needs no master
  assert.deepEqual(fetches.map((f) => f.path), ['/news']);
  assert.equal(usage.get('indianapi:2026-12'), 1);
});

test('oversized responses are rejected', async () => {
  const big = new Response('[' + '"x",'.repeat(600000) + '"x"]', { status: 200 });
  const out = await service({ fetchImpl: fetchImpl(() => big) }).refresh(['news']);
  assert.deepEqual(out, { news: 'response_too_large' });
});

test('requests are spaced 1.1s apart, including after a skipped feed', async () => {
  const sleeps = [];
  await service().refresh(['nse_most_active']);
  const svc = service({ sleep: async (ms) => { sleeps.push(ms); }, now: () => new Date(NOW.getTime() + 60e3) });
  await svc.refresh(['nse_most_active', 'trending', 'news']);
  assert.deepEqual(sleeps, [1100, 1100]);
});

test('a refresh asked for during a run waits, then fetches its own feeds', async () => {
  const svc = service();
  const [a, b] = await Promise.all([svc.refresh(['trending']), svc.refresh(['news'])]);
  assert.deepEqual(a, { trending: 'ok' });
  assert.deepEqual(b, { news: 'ok' });
});

test('same-day retry picks only failed feeds of the group (not budget stops)', async () => {
  snaps.add({ id: '1', feed: 'trending', last_error: 'timeout' });
  snaps.add({ id: '2', feed: 'nse_most_active', last_error: null });
  snaps.add({ id: '3', feed: 'week52', last_error: 'budget_exhausted' });
  snaps.add({ id: '4', feed: 'news', last_error: 'http_500' });
  assert.deepEqual(await service().failedFeeds('close'), ['trending']);
  assert.deepEqual(await service().failedFeeds('daily'), ['news']);
});

// ---- read-time linking ---------------------------------------------------------

const unlinked = () => snaps.rows.find((r) => r.feed === 'nse_most_active');
async function storeUnlinked() {
  fakeTable([]).install(mock, db.Stock); // master still empty at fetch time
  await service().refresh(['nse_most_active']);
  assert.equal(unlinked().payload.items[0].symbol, null);
  fakeTable(MASTER).install(mock, db.Stock); // master synced afterwards
  IndianApi.cache = null;
  IndianApi.resolverCache = null;
}

test('rows stored with symbol null are linked at read time once the master has the stock', async () => {
  await storeUnlinked();
  const res = await request(app).get('/api/stocks/market-data');
  assert.equal(res.status, 200);
  assert.equal(res.body.meta.provider, 'IndianAPI');
  assert.deepEqual(res.body.most_active.map((q) => q.symbol), ['IDEA.NS']);
  assert.ok(!('isin' in res.body.most_active[0]) && !('nse_code' in res.body.most_active[0]));
  const feed = await request(app).get('/api/stocks/feeds/nse_most_active');
  assert.equal(feed.body.data.items[0].symbol, 'IDEA.NS');
});

test('a resolver failure still serves the stored data', async () => {
  await storeUnlinked();
  mock.method(db.Stock, 'findAll', async () => { throw new Error('db down'); });
  const feed = await request(app).get('/api/stocks/feeds/nse_most_active');
  assert.equal(feed.status, 200);
  assert.equal(feed.body.data.items.length, 2);
  assert.equal(feed.body.data.items[0].symbol, null);
  assert.deepEqual((await IndianApi.marketView()).stocks, []); // nothing linked, but no throw
});

test('the resolver is built once for many concurrent reads', async () => {
  await storeUnlinked();
  let builds = 0;
  mock.method(db.Stock, 'findAll', async () => { builds += 1; return MASTER; });
  const reads = await Promise.all(Array.from({ length: 10 }, () => IndianApi.getFeed('nse_most_active')));
  assert.ok(reads.every((r) => r.data.items[0].symbol === 'IDEA.NS'));
  await IndianApi.getFeed('nse_most_active');
  assert.equal(builds, 1);
});
