const { test, describe, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, db, USERS, bearer, stubUserLookup } = require('./helpers');
const { fakeTable } = require('./fakeModels');
const {
  StockMaster, StockMasterService, toMasterRow, dedupe, rank, normalizeSymbol, normalizeQuery,
} = require('../src/services/StockMasterService');

// STOCK-1..3: stock master on the `stocks` table, Redis cache-first with MySQL fallback.

/** Minimal Redis stand-in: the commands the service uses, plus an up/down switch. */
function fakeRedis() {
  const store = new Map();
  const r = {
    isReady: true,
    store,
    calls: [],
    async get(k) { r.calls.push(['get', k]); if (!r.isReady) throw new Error('down'); return store.has(k) ? store.get(k) : null; },
    async setEx(k, ttl, v) { r.calls.push(['setEx', k, ttl]); if (!r.isReady) throw new Error('down'); store.set(k, v); return 'OK'; },
    async mGet(keys) { r.calls.push(['mGet', keys]); if (!r.isReady) throw new Error('down'); return keys.map((k) => (store.has(k) ? store.get(k) : null)); },
    async incr(k) { if (!r.isReady) throw new Error('down'); const v = Number(store.get(k) || 0) + 1; store.set(k, String(v)); return v; },
    async set(k, v, o = {}) { if (!r.isReady) throw new Error('down'); if (o.NX && store.has(k)) return null; store.set(k, v); return 'OK'; },
    async del(k) { store.delete(k); return 1; },
  };
  return r;
}

const HEADER = 'EXCH_ID,SEGMENT,SECURITY_ID,ISIN,INSTRUMENT,UNDERLYING_SECURITY_ID,UNDERLYING_SYMBOL,SYMBOL_NAME,DISPLAY_NAME,INSTRUMENT_TYPE,SERIES'.split(',');
const H = Object.fromEntries(HEADER.map((c, i) => [c, i]));
const csv = (line) => line.split(',');

const master = (over) => ({
  symbol: 'RELIANCE.NS', base_symbol: 'RELIANCE', name: 'Reliance Industries', exchange: 'NSE', isin: 'INE002A01018',
  security_id: '2885', instrument_type: 'EQUITY', series: 'EQ', is_active: true, sector: null, industry: null, last_updated: new Date('2026-12-08T01:00:00Z'), ...over,
});

let T;
let redis;
beforeEach(() => {
  stubUserLookup();
  T = fakeTable([
    master(),
    master({ symbol: 'RELIANCE.BO', exchange: 'BSE', security_id: '500325', series: 'A' }),
    master({ symbol: 'RELINFRA.NS', base_symbol: 'RELINFRA', name: 'Reliance Infrastructure', isin: 'INE036A01016', security_id: '553' }),
    master({ symbol: 'TCS.NS', base_symbol: 'TCS', name: 'Tata Consultancy Services', isin: 'INE467B01029', security_id: '11536' }),
    master({ symbol: 'OLDCO.NS', base_symbol: 'OLDCO', name: 'Old Company', isin: null, security_id: '9', is_active: false }),
    // quote-only row (not part of the master)
    { symbol: 'AAPL', name: 'Apple Inc', exchange: 'NASDAQ', security_id: null, is_active: true },
  ]);
  T.install(mock, db.Stock);
  redis = fakeRedis();
  StockMaster.redis = redis;
  StockMaster.genMemo = null;
  StockMaster.pendingBump = false;
  StockMaster.hasRowsMemo = null;
  StockMaster.running = false;
  StockMaster.lastSync = null;
});
afterEach(() => mock.restoreAll());

describe('parsing the Dhan detailed scrip master', () => {
  test('keeps NSE equity/SME/REIT series and BSE equity groups with ISIN; maps app indices; drops the rest', () => {
    const rel = toMasterRow(csv('NSE,E,2885,INE002A01018,EQUITY,,RELIANCE,RELIANCE INDUSTRIES LTD,Reliance Industries,ES,EQ'), H);
    assert.deepEqual(rel, { symbol: 'RELIANCE.NS', base_symbol: 'RELIANCE', name: 'Reliance Industries', exchange: 'NSE', isin: 'INE002A01018', security_id: '2885', instrument_type: 'EQUITY', series: 'EQ' });
    assert.equal(toMasterRow(csv('BSE,E,500325,INE002A01018,EQUITY,,RELIANCE,RELIANCE INDUSTRIES LTD.,Reliance Industries,ES,A'), H).symbol, 'RELIANCE.BO');
    assert.equal(toMasterRow(csv('NSE,E,2031,INE101A01026,EQUITY,,M&M,MAHINDRA & MAHINDRA LTD,Mahindra & Mahindra,ES,EQ'), H).symbol, 'M&M.NS');
    const nifty = toMasterRow(csv('NSE,I,13,NA,INDEX,13,NIFTY,NIFTY,Nifty 50,INDEX,NA'), H);
    assert.equal(nifty.symbol, '^NSEI');
    assert.equal(nifty.isin, null, 'NA is not an ISIN');
    assert.equal(nifty.series, null);
    // SME, trade-for-trade, REIT/InvIT and BSE SME groups are listed shares/units too
    for (const [line, sym] of [
      ['NSE,E,7,INE0SKP01010,EQUITY,,SKP,SKP BEARING,SKP Bearing,ES,SM', 'SKP.NS'],
      ['NSE,E,8,INE000Z01011,EQUITY,,ORTEL,ORTEL COMM,Ortel,ES,BZ', 'ORTEL.NS'],
      ['NSE,E,9,INE0CCU25019,EQUITY,,MINDSPACE,MINDSPACE REIT,Mindspace REIT,ES,RR', 'MINDSPACE.NS'],
      ['BSE,E,10,INE0TRN01018,EQUITY,,TRANSPACT,TRANSPACT,Transpact,ES,MS', 'TRANSPACT.BO'],
    ]) assert.equal(toMasterRow(csv(line), H)?.symbol, sym, line);
    // not supported: govt securities, debt group, derivatives, unknown index, other exchanges, bad ids/symbols
    for (const line of [
      'NSE,E,1,IN0020200054,EQUITY,,GS2030,GOI,GOI,ES,SG',
      'BSE,E,2,INE000000000,EQUITY,,BOND1,BOND,BOND,ES,F',
      'NSE,D,3,NA,FUTSTK,,RELIANCE,RELIANCE,Reliance Fut,FUT,NA',
      'NSE,I,4,NA,INDEX,4,NIFTY MIDCAP 150,NIFTY MIDCAP 150,Nifty Midcap,INDEX,NA',
      'MCX,E,5,NA,EQUITY,,GOLD,GOLD,Gold,ES,EQ',
      'NSE,E,abc,INE002A01018,EQUITY,,RELIANCE,R,R,ES,EQ',
      'NSE,E,6,INE002A01018,EQUITY,,TWO WORDS,X,X,ES,EQ',
    ]) {
      assert.equal(toMasterRow(csv(line), H), null, line);
    }
    // a malformed ISIN is dropped, not stored
    assert.equal(toMasterRow(csv('NSE,E,7,BADISIN,EQUITY,,XYZ,XYZ LTD,Xyz,ES,BE'), H).isin, null);
  });

  test('one row per symbol: an NSE EQ row beats a BE row', () => {
    const rows = dedupe([
      { symbol: 'ABC.NS', series: 'BE', security_id: '1' },
      { symbol: 'ABC.NS', series: 'EQ', security_id: '2' },
      { symbol: 'ABC.BO', series: 'A', security_id: '3' },
      { symbol: 'ABC.BO', series: 'B', security_id: '4' },
    ]);
    assert.deepEqual(rows.map((r) => r.security_id).sort(), ['2', '3']);
  });

  test('ranking: exact symbol, then prefix, then name prefix, then contains; NSE first', () => {
    const items = [
      { symbol: 'X.NS', base_symbol: 'XRELIANCE', name: 'Something', exchange: 'NSE' },
      { symbol: 'RELINFRA.NS', base_symbol: 'RELINFRA', name: 'Reliance Infra', exchange: 'NSE' },
      { symbol: 'RELIANCE.BO', base_symbol: 'RELIANCE', name: 'Reliance Industries', exchange: 'BSE' },
      { symbol: 'RELIANCE.NS', base_symbol: 'RELIANCE', name: 'Reliance Industries', exchange: 'NSE' },
    ];
    assert.deepEqual(rank(items, 'reliance').map((i) => i.symbol), ['RELIANCE.NS', 'RELIANCE.BO', 'RELINFRA.NS', 'X.NS']);
  });

  test('symbol and query normalisation refuse junk', () => {
    assert.equal(normalizeSymbol(' reliance.ns '), 'RELIANCE.NS');
    assert.equal(normalizeSymbol('^nsei'), '^NSEI');
    for (const bad of ['', 'DROP TABLE', 'A;B', 'X'.repeat(60), null, 5, '../x']) assert.equal(normalizeSymbol(bad), null, String(bad));
    assert.equal(normalizeQuery('  Tata   Consultancy '), 'tata consultancy');
    for (const bad of ['', '   ', '<script>', 'a%b', 'x'.repeat(51), 7]) assert.equal(normalizeQuery(bad), null, String(bad));
  });
});

describe('search', () => {
  test('finds by symbol, company name and ISIN; only active master rows; filters work', async () => {
    let r = await StockMaster.search('reliance');
    assert.deepEqual(r.items.map((i) => i.symbol), ['RELIANCE.NS', 'RELIANCE.BO', 'RELINFRA.NS']);
    assert.equal(r.source, 'db');
    assert.deepEqual(Object.keys(r.items[0]).sort(), ['base_symbol', 'exchange', 'industry', 'instrument_type', 'is_active', 'isin', 'last_updated', 'name', 'sector', 'security_id', 'series', 'symbol']);
    assert.deepEqual((await StockMaster.search('tata consult')).items.map((i) => i.symbol), ['TCS.NS']);
    assert.deepEqual((await StockMaster.search('INE467B01029')).items.map((i) => i.symbol), ['TCS.NS']);
    assert.equal((await StockMaster.search('apple')).items.length, 0, 'quote-only rows are not master rows');
    assert.equal((await StockMaster.search('oldco')).items.length, 0, 'inactive listings are hidden');
    assert.deepEqual((await StockMaster.search('reliance', { exchange: 'bse' })).items.map((i) => i.symbol), ['RELIANCE.BO']);
    assert.deepEqual((await StockMaster.search('reliance', { limit: 1 })).items.map((i) => i.symbol), ['RELIANCE.NS']);
  });

  test('bad input is a 400-style error, never a query', async () => {
    for (const [q, o, code] of [['', {}, 'BAD_QUERY'], ['a%', {}, 'BAD_QUERY'], ['tcs', { exchange: 'NYSE' }, 'BAD_EXCHANGE'], ['tcs', { type: 'FUT' }, 'BAD_TYPE']]) {
      await assert.rejects(StockMaster.search(q, o), (e) => e.status === 400 && e.code === code);
    }
    assert.equal(T.calls.filter((c) => c[0] === 'findAll').length, 0);
  });

  test('repeat searches come from Redis until the master changes', async () => {
    await StockMaster.search('reliance');
    const dbCalls = () => T.calls.filter((c) => c[0] === 'findAll').length;
    const before = dbCalls();
    const again = await StockMaster.search('RELIANCE');
    assert.equal(again.source, 'cache');
    assert.equal(dbCalls(), before, 'served without MySQL');
    await StockMaster.bumpGeneration();
    assert.equal((await StockMaster.search('reliance')).source, 'db', 'a change invalidates cached searches');
  });
});

describe('lookup cache', () => {
  test('miss -> MySQL -> cached; hit skips MySQL; unknown symbols are negatively cached', async () => {
    const finds = mock.method(db.Stock, 'findOne', async ({ where }) => T.rows.find((r) => r.symbol === where.symbol) || null);
    assert.equal((await StockMaster.get('reliance.ns')).isin, 'INE002A01018');
    assert.equal((await StockMaster.get('RELIANCE.NS')).name, 'Reliance Industries');
    assert.equal(finds.mock.callCount(), 1, 'second read is a cache hit');
    assert.equal(await StockMaster.get('NOPE.NS'), null);
    assert.equal(await StockMaster.get('NOPE.NS'), null);
    assert.equal(finds.mock.callCount(), 2, 'not-found answers are cached too');
    const neg = redis.calls.find((c) => c[0] === 'setEx' && c[1].endsWith(':s:NOPE.NS'));
    assert.equal(neg[2], 600, 'short TTL for not-found');
    assert.equal(await StockMaster.get('bad symbol!'), null);
    assert.equal(finds.mock.callCount(), 2, 'invalid symbols never reach MySQL');
  });

  test('getMany uses one MGET, fetches only misses, keeps order, drops unknowns, caps at 50', async () => {
    await StockMaster.get('TCS.NS');
    T.calls.length = 0;
    const items = await StockMaster.getMany(['reliance.bo', 'TCS.NS', 'NOPE.NS', 'TCS.NS']);
    assert.deepEqual(items.map((i) => i.symbol), ['RELIANCE.BO', 'TCS.NS']);
    const findAll = T.calls.filter((c) => c[0] === 'findAll');
    assert.equal(findAll.length, 1);
    assert.equal(redis.calls.filter((c) => c[0] === 'mGet').length, 1);
    const many = Array.from({ length: 80 }, (_, i) => `S${i}.NS`);
    await StockMaster.getMany(many);
    assert.equal(redis.calls.filter((c) => c[0] === 'mGet').pop()[1].length, 50);
  });

  test('Redis down: every read falls back to MySQL without errors; a missed invalidation is applied once Redis returns', async () => {
    const finds = mock.method(db.Stock, 'findOne', async ({ where }) => T.rows.find((r) => r.symbol === where.symbol) || null);
    await StockMaster.get('TCS.NS'); // cached under generation 0
    redis.isReady = false;
    assert.equal((await StockMaster.get('TCS.NS')).symbol, 'TCS.NS');
    assert.equal((await StockMaster.search('tcs')).source, 'db');
    assert.equal((await StockMaster.getMany(['TCS.NS'])).length, 1);
    await StockMaster.bumpGeneration(); // a change while Redis is down
    assert.equal(StockMaster.pendingBump, true);
    redis.isReady = true;
    StockMaster.genMemo = null;
    const calls = finds.mock.callCount();
    await StockMaster.get('TCS.NS');
    assert.equal(finds.mock.callCount(), calls + 1, 'the old cached entry is not trusted after a missed change');
    assert.equal(StockMaster.pendingBump, false);
  });

  test('a Redis command error (not just "down") is also a fallback, never a failure', async () => {
    mock.method(redis, 'get', async () => { throw new Error('READONLY'); });
    mock.method(db.Stock, 'findOne', async () => T.rows[0]);
    assert.equal((await StockMaster.get('RELIANCE.NS')).symbol, 'RELIANCE.NS');
    assert.equal((await StockMaster.search('reliance')).items.length, 3);
  });

  test('model hooks: price-only writes keep the cache; master field writes invalidate it', async () => {
    await StockMaster.generation();
    const gen = () => redis.store.get('stockmaster:v1:gen') || '0';
    const g0 = gen();
    await db.Stock.runHooks('afterUpdate', {}, { fields: ['current_price', 'change', 'volume'] });
    assert.equal(gen(), g0);
    await db.Stock.runHooks('afterUpdate', {}, { fields: ['sector'] });
    assert.notEqual(gen(), g0);
    const g1 = gen();
    await db.Stock.runHooks('afterBulkUpdate', { fields: ['current_price'] });
    assert.equal(gen(), g1);
    await db.Stock.runHooks('afterCreate', { symbol: 'NEW.NS', security_id: null }, {});
    assert.equal(gen(), g1, 'a quote-only insert only clears its own not-found entry');
    await db.Stock.runHooks('afterDestroy', {}, {});
    assert.notEqual(gen(), g1);
  });
});

describe('sync', () => {
  const rows = (n, over = {}) => Array.from({ length: n }, (_, i) => ({
    symbol: `S${i}.NS`, base_symbol: `S${i}`, name: `Co ${i}`, exchange: 'NSE', isin: null, security_id: String(i + 1), instrument_type: 'EQUITY', series: 'EQ', ...over,
  }));

  test('upserts in chunks, never clears sector/ISIN, pins the quote clock, deactivates delisted rows', async () => {
    const sqls = [];
    mock.method(db.sequelize, 'query', async (sql, opts) => { sqls.push([sql, opts]); return [{ affectedRows: 3 }]; });
    mock.method(db.Stock, 'count', async () => 1000);
    const svc = new StockMasterService();
    svc.redis = fakeRedis();
    const out = await svc.upsert(rows(1200), new Date('2026-12-08T01:00:00Z'));
    const inserts = sqls.filter(([s]) => s.includes('INSERT INTO stocks'));
    assert.equal(inserts.length, 3, '500-row chunks');
    const ins = inserts[0][0];
    assert.match(ins, /ON DUPLICATE KEY UPDATE/);
    assert.match(ins, /isin = COALESCE\(VALUES\(isin\), isin\)/);
    assert.match(ins, /updated_at = updated_at/);
    assert.doesNotMatch(ins, /sector|industry/, 'admin-maintained fields are never touched');
    assert.equal(inserts[0][1].replacements.length, 500 * 14);
    // timestamps go in as UTC strings (a Date replacement would be written in local time)
    assert.equal(inserts[0][1].replacements[10], '2026-12-08 01:00:00');
    const deact = sqls.find(([s]) => s.startsWith('UPDATE stocks SET is_active = 0'));
    assert.ok(deact, 'rows missing from a full download are deactivated');
    assert.match(deact[0], /updated_at = updated_at/);
    assert.deepEqual(deact[1].replacements, ['2026-12-08 01:00:00', '2026-12-08 01:00:00']);
    assert.equal(out.deactivated, 3);
    assert.equal(out.processed, 1200);
  });

  test('a much smaller download deactivates nothing; a truncated one is refused', async () => {
    const sqls = [];
    mock.method(db.sequelize, 'query', async (sql) => { sqls.push(sql); return [{ affectedRows: 0 }]; });
    mock.method(db.Stock, 'count', async () => 9000);
    const svc = new StockMasterService();
    await svc.upsert(rows(600), new Date());
    assert.ok(!sqls.some((s) => s.startsWith('UPDATE stocks SET is_active = 0')));
    await assert.rejects(svc.upsert(rows(100), new Date()), /looks incomplete/);
  });

  test('boot sync: staleness is the OLDEST active master row, so one admin edit cannot hide a stale master', async () => {
    const svc = new StockMasterService();
    let asked;
    const min = mock.method(db.Stock, 'min', async (col, opts) => { asked = [col, opts.where.is_active]; return min.value; });
    const sync = mock.method(svc, 'sync', async ({ reason }) => reason);
    min.value = new Date(Date.now() - 3 * 86400000); // a row edited today would not change the minimum
    assert.equal(await svc.syncIfStale(), 'stale');
    assert.deepEqual(asked, ['last_updated', true]);
    min.value = new Date(Date.now() - 3600 * 1000);
    assert.equal(await svc.syncIfStale(), null);
    min.value = null;
    assert.equal(await svc.syncIfStale(), 'initial');
    assert.equal(sync.mock.callCount(), 2);
  });

  test('one sync at a time (here and across servers); failures are recorded; success invalidates the cache', async () => {
    const svc = new StockMasterService();
    svc.redis = fakeRedis();
    let release;
    mock.method(svc, 'download', () => new Promise((r) => { release = r; }));
    mock.method(svc, 'upsert', async () => ({ processed: 600, inserted: 600, deactivated: 0, nse: 600, bse: 0, indices: 0 }));
    const first = svc.sync();
    await assert.rejects(svc.sync(), (e) => e.code === 'SYNC_RUNNING');
    await new Promise((r) => setImmediate(r));
    release(rows(600));
    const ok = await first;
    assert.equal(ok.ok, true);
    assert.equal(svc.redis.store.get('stockmaster:v1:gen'), '1');
    assert.equal(svc.redis.store.has('stockmaster:v1:sync-lock'), false, 'lock released');
    assert.equal(JSON.parse(svc.redis.store.get('stockmaster:v1:last-sync')).ok, true);

    svc.redis.store.set('stockmaster:v1:sync-lock', 'other-server');
    let lockedCalls = 0;
    await assert.rejects(svc.sync({ onLocked: () => { lockedCalls += 1; } }), (e) => e.code === 'SYNC_RUNNING');
    assert.equal(lockedCalls, 0, 'onLocked is not called without the lock');
    assert.equal(svc.running, false);
    svc.redis.store.delete('stockmaster:v1:sync-lock');

    mock.method(svc, 'download', async () => { throw new Error('HTTP 503'); });
    await assert.rejects(svc.sync(), /HTTP 503/);
    assert.equal(svc.lastSync.ok, false);
    assert.match(svc.lastSync.error, /503/);
    assert.equal(svc.running, false);
  });
});

describe('admin edit', () => {
  test('edits sector / industry / ISIN only, validates, audits, invalidates', async () => {
    const row = { ...master(), id: 'r1', update: async function (p) { Object.assign(this, p); } };
    mock.method(db.Stock, 'findOne', async ({ where }) => (where.symbol === 'RELIANCE.NS' ? row : null));
    const audit = mock.method(db.AuditLog, 'create', async () => ({}));
    const out = await StockMaster.update('reliance.ns', { sector: '  Energy ', industry: 'Refineries', isin: 'ine002a01018', name: 'HACK', security_id: '1' }, USERS.admin);
    assert.equal(out.sector, 'Energy');
    assert.equal(out.industry, 'Refineries');
    assert.equal(row.name, 'Reliance Industries', 'name is exchange-owned');
    assert.equal(row.security_id, '2885');
    assert.equal(audit.mock.callCount(), 1);
    assert.equal(redis.store.get('stockmaster:v1:gen'), '1');
    for (const [body, code] of [[{ isin: 'XX' }, 'BAD_ISIN'], [{ sector: 'x'.repeat(101) }, 'BAD_FIELD'], [{ sector: 5 }, 'BAD_FIELD'], [{}, 'EMPTY']]) {
      await assert.rejects(StockMaster.update('RELIANCE.NS', body, USERS.admin), (e) => e.code === code, code);
    }
    await assert.rejects(StockMaster.update('NOPE.NS', { sector: 'x' }, USERS.admin), (e) => e.status === 404);
    const cleared = await StockMaster.update('RELIANCE.NS', { sector: '', isin: null }, USERS.admin);
    assert.equal(cleared.sector, null);
    assert.equal(cleared.isin, null);
  });
});

describe('routes', () => {
  test('master search / lookup / get are public; edit is admin only', async () => {
    let res = await request(app).get('/api/stocks/master/search').query({ q: 'reliance', limit: 2 });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((i) => i.symbol), ['RELIANCE.NS', 'RELIANCE.BO']);
    assert.equal((await request(app).get('/api/stocks/master/search').query({ q: '<x>' })).body.code, 'BAD_QUERY');
    res = await request(app).get('/api/stocks/master/lookup').query({ symbols: 'TCS.NS,RELIANCE.BO' });
    assert.deepEqual(res.body.items.map((i) => i.symbol), ['TCS.NS', 'RELIANCE.BO']);
    assert.equal((await request(app).get('/api/stocks/master/lookup')).status, 400);
    assert.equal((await request(app).get('/api/stocks/master/lookup').query({ symbols: Array.from({ length: 51 }, (_, i) => `S${i}`).join(',') })).status, 400);
    mock.method(db.Stock, 'findOne', async ({ where }) => T.rows.find((r) => r.symbol === where.symbol) || null);
    assert.equal((await request(app).get('/api/stocks/master/TCS.NS')).body.name, 'Tata Consultancy Services');
    assert.equal((await request(app).get('/api/stocks/master/NOPE.NS')).status, 404);
    assert.equal((await request(app).patch('/api/stocks/master/TCS.NS').send({ sector: 'IT' })).status, 401);
    assert.equal((await request(app).patch('/api/stocks/master/TCS.NS').set('Authorization', bearer(USERS.user)).send({ sector: 'IT' })).status, 403);
  });

  test('/stocks/search serves the master, and the old table search only while the master is empty', async () => {
    let res = await request(app).get('/api/stocks/search').query({ q: 'tcs' });
    assert.deepEqual(res.body.map((s) => s.symbol), ['TCS.NS']);
    T.rows.splice(0, T.rows.length, { symbol: 'AAPL', name: 'Apple Inc', security_id: null, is_active: true });
    StockMaster.hasRowsMemo = null;
    StockMaster.genMemo = null;
    redis.store.clear();
    res = await request(app).get('/api/stocks/search').query({ q: 'apple' });
    assert.deepEqual(res.body.map((s) => s.symbol), ['AAPL']);
  });

  test('admin status and sync: admin only, 202, 409 while running', async () => {
    assert.equal((await request(app).get('/api/admin/stock-master/status')).status, 401);
    assert.equal((await request(app).get('/api/admin/stock-master/status').set('Authorization', bearer(USERS.user))).status, 403);
    const res = await request(app).get('/api/admin/stock-master/status').set('Authorization', bearer(USERS.admin));
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 5);
    assert.equal(res.body.active, 4);
    assert.equal(res.body.inactive, 1);
    assert.equal(res.body.indices, 0);
    const audit = mock.method(db.AuditLog, 'create', async () => ({}));
    let finish;
    const sync = mock.method(StockMaster, 'sync', ({ onLocked }) => { onLocked(); return new Promise((r) => { finish = r; }); });
    assert.equal((await request(app).post('/api/admin/stock-master/sync').set('Authorization', bearer(USERS.admin))).status, 202, 'answers once locked, before the download ends');
    assert.equal(sync.mock.callCount(), 1);
    assert.equal(audit.mock.callCount(), 1);
    finish({ ok: true });
    // another server holds the Redis lock: refused, not reported as started, not audited
    sync.mock.mockImplementation(async () => { throw Object.assign(new Error('busy'), { code: 'SYNC_RUNNING' }); });
    const elsewhere = await request(app).post('/api/admin/stock-master/sync').set('Authorization', bearer(USERS.admin));
    assert.deepEqual([elsewhere.status, elsewhere.body.code], [409, 'SYNC_RUNNING']);
    assert.equal(audit.mock.callCount(), 1);
    StockMaster.running = true;
    const busy = await request(app).post('/api/admin/stock-master/sync').set('Authorization', bearer(USERS.admin));
    assert.equal(busy.status, 409);
    assert.equal(busy.body.code, 'SYNC_RUNNING');
    StockMaster.running = false;
  });
});

describe('watchlist and portfolio use the master', () => {
  beforeEach(() => {
    mock.method(db.Stock, 'findOne', async ({ where }) => T.rows.find((r) => r.symbol === where.symbol) || null);
  });

  test('watchlist: unknown or delisted NSE/BSE symbols are refused; bare and US symbols still work', async () => {
    let stored = { id: 'w1', user_id: USERS.user.id, stocks: [], is_default: true };
    mock.method(db.Watchlist, 'findOne', async () => ({ ...stored }));
    mock.method(db.Watchlist, 'update', async (values) => { stored = { ...stored, ...values }; return [1]; });
    const add = (symbol) => request(app).post('/api/watchlists').set('Authorization', bearer(USERS.user)).send({ symbol });
    assert.equal((await add('TCS.NS')).status, 200);
    let res = await add('NOPE.NS');
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'UNKNOWN_STOCK');
    res = await add('OLDCO.NS');
    assert.equal(res.body.code, 'INACTIVE_STOCK');
    assert.equal((await add('AAPL')).status, 200);
    assert.deepEqual(stored.stocks, ['TCS.NS', 'AAPL']);
  });

  test('an empty master (before the first sync) never blocks adds', async () => {
    T.rows.splice(0, T.rows.length);
    let stored = { id: 'w1', user_id: USERS.user.id, stocks: [], is_default: true };
    mock.method(db.Watchlist, 'findOne', async () => ({ ...stored }));
    mock.method(db.Watchlist, 'update', async (values) => { stored = { ...stored, ...values }; return [1]; });
    const res = await request(app).post('/api/watchlists').set('Authorization', bearer(USERS.user)).send({ symbol: 'NEWLY.NS' });
    assert.equal(res.status, 200);
  });

  test('portfolio: validates symbol, quantity and price, and checks the listing', async () => {
    mock.method(db.Portfolio, 'findOne', async () => ({ id: 'p1', user_id: USERS.user.id }));
    mock.method(db.PortfolioHolding, 'findOne', async () => null);
    const created = mock.method(db.PortfolioHolding, 'create', async (v) => v);
    const add = (body) => request(app).post('/api/portfolios').set('Authorization', bearer(USERS.user)).send(body);
    for (const body of [{ symbol: 'TCS.NS', quantity: -1, price: 10 }, { symbol: 'TCS.NS', quantity: 1, price: 'abc' },
      { symbol: 'TCS.NS', quantity: 1e12, price: 1 }, { symbol: '<script>', quantity: 1, price: 1 }, { symbol: { a: 1 }, quantity: 1, price: 1 }]) {
      assert.equal((await add(body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await add({ symbol: 'NOPE.NS', quantity: 1, price: 1 })).body.code, 'UNKNOWN_STOCK');
    assert.equal(created.mock.callCount(), 0);
    assert.equal((await add({ symbol: ' tcs.ns ', quantity: '2', price: '3500.5' })).status, 200);
    assert.equal(created.mock.calls[0].arguments[0].stock_symbol, 'TCS.NS');
    assert.equal(created.mock.calls[0].arguments[0].cost_basis, 7001);
  });
});
