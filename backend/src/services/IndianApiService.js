/**
 * IndianAPI (stock.indianapi.in) daily snapshots: the NSE/BSE fallback used
 * when DhanHQ is not active.
 *
 * The free plan allows 500 requests a month and 1 request a second, so the app
 * NEVER calls IndianAPI from a user request. A few bulk "list" feeds are fetched
 * on a schedule, normalised, stored in market_feed_snapshots (migration 029),
 * and every reader is served the last good snapshot. A failed fetch keeps the
 * previous snapshot and records the error code.
 *
 * Budget: every request first takes one unit from api_request_usage with an
 * atomic UPDATE ... WHERE count < cap, so restarts and several API servers can
 * never overspend. Each feed is also "claimed" for an hour per attempt, so boot
 * fetches on restart and two servers running the same cron cost nothing extra.
 *
 *   Trading days 15:45 IST   nse_most_active, bse_most_active, trending,
 *                            price_shockers, week52           (~5 x 22 = 110)
 *   Daily 08:00 IST          ipo, news                         (2 x 31 = 62)
 *   Retry 17:15 / 10:00 IST  only feeds whose last attempt in that group failed
 *   Boot                     only feeds that have never been fetched
 *                            => ~175 requests a month of the 450 default cap.
 *
 * Env: INDIANAPI_KEY (required for any fetch), INDIANAPI_MONTHLY_CAP (default 450,
 * never above the provider's 500), INDIANAPI_SYNC=on runs the schedule on this
 * server. Opt-in on purpose: set it on exactly ONE instance per key. The budget
 * counter lives in this database, so a second environment (staging, a laptop)
 * using the same key would spend the same provider quota unseen; give each
 * environment its own key. Manual admin refreshes have their own sub-cap
 * (MANUAL_CAP a month) inside the main cap, so they cannot starve the schedule.
 *
 * Tickers from IndianAPI are Reuters RICs (VODA.NS = Vodafone Idea), not NSE
 * symbols. Rows are linked to the stock master by ISIN, then NSE code, then
 * company name; rows that cannot be linked keep symbol: null and their RIC.
 * Rows stored unlinked (e.g. fetched before the master's first sync) are linked
 * again at read time, so linking never depends on fetch timing.
 */
const cron = require('node-cron');
const { QueryTypes } = require('sequelize');
const db = require('../models');

const BASE_URL = 'https://stock.indianapi.in';
const SPACING_MS = 1100;            // provider limit: 1 request / second
const TIMEOUT_MS = 15000;
const CLAIM_MS = 60 * 60 * 1000;    // one scheduled attempt per feed per hour, across servers
const MANUAL_CLAIM_MS = 10 * 60 * 1000;
const MANUAL_CAP = 30;
const PROVIDER_LIMIT = 500;
const MAX_BODY = 2 * 1024 * 1024;
const STALE_MS = 80 * 60 * 60 * 1000; // Friday's close is still current on Monday afternoon
const CACHE_MS = 5 * 60 * 1000;
const LIST_MAX = 50;
const STOP_CODES = new Set(['rate_limited', 'budget_exhausted', 'http_401', 'http_403']);

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v, max = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const httpUrl = (v) => {
  const s = str(v, 1000);
  return s && /^https?:\/\//i.test(s) ? s : null;
};
const arr = (v) => (Array.isArray(v) ? v.slice(0, LIST_MAX) : []);
const exchangeOf = (t) => (/^(NSI|NSE)$/i.test(String(t || '')) ? 'NSE' : 'BSE');

/** UTC 'YYYY-MM-DD HH:MM:SS' for raw replacements (a Date would be formatted in server local time). */
const utc = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

// ---- symbol linking -------------------------------------------------------

const normName = (s) => String(s || '').toLowerCase()
  .replace(/&/g, ' and ')
  .replace(/\(.*?\)/g, ' ')
  .replace(/\b(ltd|limited|the|inc|co|corp|corporation|company)\b\.?/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();
const nameKeys = (s) => {
  const n = normName(s);
  if (!n) return [];
  return [...new Set([n, n.replace(/ /g, ''), n.replace(/ india$/, '')])];
};

/** Resolver over the active NSE/BSE equity master: (exchange, {isin, nseCode, name}) -> symbol | null. */
async function buildResolver() {
  const rows = await db.Stock.findAll({
    where: { is_active: true, instrument_type: 'EQUITY' },
    attributes: ['symbol', 'name', 'exchange', 'isin', 'base_symbol'],
    raw: true,
  });
  const byIsin = new Map();
  const byCode = new Map();
  const byName = new Map();
  const put = (map, key, symbol) => {
    // Two different listings under one key: ambiguous, link neither.
    map.set(key, map.has(key) && map.get(key) !== symbol ? null : symbol);
  };
  for (const r of rows) {
    if (r.exchange !== 'NSE' && r.exchange !== 'BSE') continue;
    if (r.isin) put(byIsin, `${r.exchange}:${r.isin}`, r.symbol);
    if (r.base_symbol) put(byCode, `${r.exchange}:${r.base_symbol}`, r.symbol);
    for (const k of nameKeys(r.name)) put(byName, `${r.exchange}:${k}`, r.symbol);
  }
  return (exchange, { isin, nseCode, name }) => {
    if (isin && byIsin.get(`${exchange}:${isin}`)) return byIsin.get(`${exchange}:${isin}`);
    if (nseCode && exchange === 'NSE' && byCode.get(`NSE:${nseCode}`)) return byCode.get(`NSE:${nseCode}`);
    for (const k of nameKeys(name)) {
      const hit = byName.get(`${exchange}:${k}`);
      if (hit) return hit;
    }
    return null;
  };
}

// ---- normalisation --------------------------------------------------------

/** One IndianAPI stock row (any of the list feeds) in the app's quote shape, or null if unusable. */
function toQuote(exchange, x, resolve) {
  if (!x || typeof x !== 'object') return null;
  const name = str(x.company) || str(x.company_name) || str(x.displayName);
  const price = num(x.price);
  if (!name || !(price > 0)) return null;
  return {
    symbol: resolve(exchange, { isin: str(x.isInId, 12), nseCode: str(x.nseCode, 40), name }),
    ric: str(x.ric, 30) || str(x.ticker, 30),
    isin: str(x.isInId, 12), // kept so read-time linking works; stripped before serving
    nse_code: str(x.nseCode, 40),
    name,
    exchange,
    current_price: price,
    change: num(x.net_change ?? x.netChange),
    change_percent: num(x.percent_change ?? x.percentChange),
    volume: num(x.volume),
    high: num(x.high),
    low: num(x.low),
    open: num(x.open),
    year_high: num(x['52_week_high'] ?? x.year_high ?? x.yhigh),
    year_low: num(x['52_week_low'] ?? x.year_low ?? x.ylow),
    currency: 'INR',
  };
}
const quotes = (exchange, list, resolve) => arr(list).map((x) => toQuote(exchange, x, resolve)).filter(Boolean);

const IPO_FIELDS = ['symbol', 'name', 'status', 'additional_text', 'bidding_start_date', 'bidding_end_date', 'listing_date'];
const IPO_NUMBERS = ['min_price', 'max_price', 'issue_price', 'listing_gains', 'listing_price', 'lot_size'];
const toIpo = (x) => {
  if (!x || !str(x.name)) return null;
  const out = { is_sme: Boolean(x.is_sme), document_url: httpUrl(x.document_url) };
  for (const f of IPO_FIELDS) out[f] = str(x[f]);
  for (const f of IPO_NUMBERS) out[f] = num(x[f]);
  return out;
};
const toNews = (x) => {
  if (!x || !str(x.title) || !httpUrl(x.url)) return null;
  return {
    title: str(x.title, 500),
    summary: str(x.summary, 2000),
    url: httpUrl(x.url),
    image_url: httpUrl(x.image_url),
    pub_date: str(x.pub_date, 40),
    source: str(x.source, 100),
  };
};

/**
 * Feed name -> IndianAPI path, schedule group and parser. A parser returns the
 * stored payload: an object of lists (all lists empty = bad response, rejected).
 */
const FEEDS = {
  nse_most_active: { path: '/NSE_most_active', group: 'close', parse: (b, r) => ({ items: quotes('NSE', b, r) }) },
  bse_most_active: { path: '/BSE_most_active', group: 'close', parse: (b, r) => ({ items: quotes('BSE', b, r) }) },
  trending: {
    path: '/trending',
    group: 'close',
    parse: (b, r) => {
      const t = (b && b.trending_stocks) || {};
      const side = (list) => arr(list).map((x) => toQuote(exchangeOf(x && x.exchange_type), x, r)).filter(Boolean);
      return { gainers: side(t.top_gainers), losers: side(t.top_losers) };
    },
  },
  price_shockers: {
    path: '/price_shockers',
    group: 'close',
    parse: (b, r) => ({ nse: quotes('NSE', b && b.NSE_PriceShocker, r), bse: quotes('BSE', b && b.BSE_PriceShocker, r) }),
  },
  week52: {
    path: '/fetch_52_week_high_low_data',
    group: 'close',
    parse: (b, r) => {
      const side = (ex, o) => ({ highs: quotes(ex, o && o.high52Week, r), lows: quotes(ex, o && o.low52Week, r) });
      const nse = side('NSE', b && b.NSE_52WeekHighLow);
      const bse = side('BSE', b && b.BSE_52WeekHighLow);
      return { nse_highs: nse.highs, nse_lows: nse.lows, bse_highs: bse.highs, bse_lows: bse.lows };
    },
  },
  ipo: {
    path: '/ipo',
    group: 'daily',
    parse: (b) => {
      const out = {};
      for (const k of ['upcoming', 'active', 'pre_apply', 'closed', 'listed']) out[k] = arr(b && b[k]).map(toIpo).filter(Boolean);
      return out;
    },
  },
  news: { path: '/news', group: 'daily', parse: (b) => ({ items: arr(b).map(toNews).filter(Boolean) }) },
};

const hasItems = (payload) => Object.values(payload || {}).some((l) => Array.isArray(l) && l.length > 0);

class IndianApiService {
  constructor({ fetchImpl, sleep, now } = {}) {
    this.fetchImpl = fetchImpl || ((...a) => fetch(...a));
    this.sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = now || (() => new Date());
    this.running = null;
    this.cache = null; // { at, rows: Map(feed -> row) }
    this.resolverCache = null; // { at, promise }
  }

  get key() { return process.env.INDIANAPI_KEY || ''; }
  get enabled() { return Boolean(this.key); }
  get cap() {
    const n = Number.parseInt(process.env.INDIANAPI_MONTHLY_CAP, 10);
    return Number.isInteger(n) && n >= 0 ? Math.min(n, PROVIDER_LIMIT) : 450;
  }
  usageKey(kind = 'indianapi') { return `${kind}:${this.now().toISOString().slice(0, 7)}`; }

  /** Take one request from this month's budget (and the manual sub-cap for admin refreshes). */
  async reserve({ manual = false } = {}) {
    if (manual && !(await this.take(this.usageKey('indianapi-manual'), MANUAL_CAP))) return false;
    return this.take(this.usageKey(), this.cap);
  }

  /** Atomic counter increment while count < cap. False when the cap is reached. */
  async take(key, cap) {
    const at = utc(this.now());
    await db.sequelize.query(
      'INSERT IGNORE INTO api_request_usage (id, usage_key, count, created_at, updated_at) VALUES (UUID(), ?, 0, ?, ?)',
      { replacements: [key, at, at], type: QueryTypes.INSERT },
    );
    const [, affected] = await db.sequelize.query(
      'UPDATE api_request_usage SET count = count + 1, updated_at = ? WHERE usage_key = ? AND count < ?',
      { replacements: [at, key, cap], type: QueryTypes.UPDATE },
    );
    return affected === 1;
  }

  /** Claim a feed for one attempt. False if any server attempted it within `windowMs`. */
  async claim(feed, windowMs) {
    const now = this.now();
    const at = utc(now);
    await db.sequelize.query(
      'INSERT IGNORE INTO market_feed_snapshots (id, feed, created_at, updated_at) VALUES (UUID(), ?, ?, ?)',
      { replacements: [feed, at, at], type: QueryTypes.INSERT },
    );
    const [, affected] = await db.sequelize.query(
      'UPDATE market_feed_snapshots SET attempted_at = ?, updated_at = ? WHERE feed = ? AND (attempted_at IS NULL OR attempted_at < ?)',
      { replacements: [at, at, feed, utc(new Date(now.getTime() - windowMs))], type: QueryTypes.UPDATE },
    );
    return affected === 1;
  }

  async recordError(feed, code) {
    await db.MarketFeedSnapshot.update({ last_error: code, updated_at: this.now() }, { where: { feed } });
    console.warn(`[IndianAPI] ${feed} failed: ${code}`);
    return code;
  }

  /** One feed: claim, take budget, fetch, normalise, store. Returns 'ok' or an error code. */
  async fetchFeed(feed, { windowMs = CLAIM_MS, manual = false, getResolver }) {
    const spec = FEEDS[feed];
    if (!(await this.claim(feed, windowMs))) return 'recently_attempted';
    // Stock-master lookup first: a DB problem must not cost a provider request.
    const resolve = spec.group === 'close' ? await getResolver() : null;
    if (!(await this.reserve({ manual }))) return this.recordError(feed, 'budget_exhausted');

    let res;
    try {
      res = await this.fetchImpl(BASE_URL + spec.path, {
        headers: { 'x-api-key': this.key, accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error', // never re-send x-api-key to another host
      });
    } catch (e) {
      return this.recordError(feed, e && e.name === 'TimeoutError' ? 'timeout' : 'network_error');
    }
    if (res.status === 429) return this.recordError(feed, 'rate_limited');
    if (!res.ok) return this.recordError(feed, `http_${res.status}`);

    if (Number(res.headers.get('content-length')) > MAX_BODY) return this.recordError(feed, 'response_too_large');
    let payload;
    try {
      const text = await res.text();
      if (text.length > MAX_BODY) return this.recordError(feed, 'response_too_large');
      payload = spec.parse(JSON.parse(text), resolve);
    } catch {
      return this.recordError(feed, 'invalid_response');
    }
    if (!hasItems(payload)) return this.recordError(feed, 'empty_response');

    const now = this.now();
    await db.MarketFeedSnapshot.update({ payload, fetched_at: now, last_error: null, updated_at: now }, { where: { feed } });
    this.cache = null;
    return 'ok';
  }

  /**
   * Fetch the given feeds one at a time (1 req/s). One run at a time per server:
   * a call made during a run waits for it, then runs its own feeds (feeds the
   * first run just fetched are then skipped by the claim).
   * Stops early on rate limiting, an exhausted budget or a rejected key.
   */
  refresh(feeds = Object.keys(FEEDS), { windowMs = CLAIM_MS, manual = false } = {}) {
    if (!this.enabled) return Promise.resolve({ disabled: true });
    if (this.running) {
      const again = () => this.refresh(feeds, { windowMs, manual });
      return this.running.then(again, again);
    }
    this.running = (async () => {
      let resolver = null;
      const getResolver = async () => (resolver = resolver || (await buildResolver()));
      const results = {};
      const list = feeds.filter((f) => Object.hasOwn(FEEDS, f));
      for (const [i, feed] of list.entries()) {
        if (i > 0) await this.sleep(SPACING_MS);
        let code;
        try {
          code = await this.fetchFeed(feed, { windowMs, manual, getResolver });
        } catch (e) {
          console.error(`[IndianAPI] ${feed} store failed:`, e && e.name);
          code = 'store_failed';
        }
        results[feed] = code;
        if (STOP_CODES.has(code)) break;
      }
      return results;
    })().finally(() => { this.running = null; });
    return this.running;
  }

  /** Feeds of a schedule group whose last attempt failed (same-day retry). */
  async failedFeeds(group) {
    const rows = await db.MarketFeedSnapshot.findAll({ attributes: ['feed', 'last_error'], raw: true });
    const failed = new Set(rows.filter((r) => r.last_error && r.last_error !== 'budget_exhausted').map((r) => r.feed));
    return Object.keys(FEEDS).filter((f) => FEEDS[f].group === group && failed.has(f));
  }

  /** Feeds that have never been fetched successfully (boot catch-up). */
  async missingFeeds() {
    const rows = await db.MarketFeedSnapshot.findAll({ attributes: ['feed', 'fetched_at'], raw: true });
    const have = new Set(rows.filter((r) => r.fetched_at).map((r) => r.feed));
    return Object.keys(FEEDS).filter((f) => !have.has(f));
  }

  start() {
    if (this.started || !this.enabled || process.env.INDIANAPI_SYNC !== 'on') return;
    this.started = true;
    const group = (g) => Object.keys(FEEDS).filter((f) => FEEDS[f].group === g);
    const run = (feeds) => this.refresh(feeds).catch((e) => console.error('[IndianAPI] refresh failed:', e && e.name));
    const boot = setTimeout(() => {
      this.missingFeeds().then((f) => f.length && run(f)).catch((e) => console.error('[IndianAPI] boot check failed:', e && e.name));
    }, 20 * 1000);
    if (boot.unref) boot.unref();
    const tz = { timezone: 'Asia/Kolkata' };
    this.tasks = [
      cron.schedule('45 15 * * 1-5', () => run(group('close')), tz),
      cron.schedule('0 8 * * *', () => run(group('daily')), tz),
      cron.schedule('15 17 * * 1-5', () => this.failedFeeds('close').then((f) => f.length && run(f)), tz),
      cron.schedule('0 10 * * *', () => this.failedFeeds('daily').then((f) => f.length && run(f)), tz),
    ];
  }

  // ---- readers --------------------------------------------------------------

  /** All snapshot rows, cached in memory for a few minutes (rows change a few times a day). */
  rows() {
    if (this.cache && this.now() - this.cache.at < CACHE_MS) return this.cache.rows;
    // The promise is cached, so concurrent readers after expiry share one query.
    const rows = db.MarketFeedSnapshot.findAll({ raw: true }).then((list) => new Map(list.map((r) => [r.feed, r])));
    this.cache = { at: this.now(), rows };
    rows.catch(() => { if (this.cache && this.cache.rows === rows) this.cache = null; });
    return rows;
  }

  isStale(fetchedAt) {
    return !fetchedAt || this.now() - new Date(fetchedAt) > STALE_MS;
  }

  /**
   * Stock-master resolver for read-time linking, shared by concurrent readers and
   * rebuilt at most once per CACHE_MS. Null on failure: stored symbols are served.
   */
  async readResolver() {
    let c = this.resolverCache;
    if (!c || this.now() - c.at >= CACHE_MS) {
      const entry = { at: this.now(), promise: buildResolver() };
      entry.promise.catch(() => { if (this.resolverCache === entry) this.resolverCache = null; });
      c = this.resolverCache = entry;
    }
    try { return await c.promise; } catch { return null; }
  }

  /** Quote feeds: fill symbol: null rows from the current stock master; drop isin/nse_code. */
  async link(payload) {
    if (!payload || typeof payload !== 'object') return payload;
    const lists = Object.entries(payload).filter(([, l]) => Array.isArray(l));
    const rows = lists.flatMap(([, l]) => l).filter((q) => q && typeof q === 'object');
    const resolve = rows.some((q) => !q.symbol) ? await this.readResolver() : null;
    const out = { ...payload };
    for (const [k, l] of lists) {
      out[k] = l.map((q) => {
        if (!q || typeof q !== 'object') return q;
        const { isin, nse_code: nseCode, ...rest } = q;
        if (!rest.symbol && resolve) rest.symbol = resolve(rest.exchange, { isin, nseCode, name: rest.name });
        return rest;
      });
    }
    return out;
  }

  /** Public read of one feed's last good snapshot, or null. */
  async getFeed(feed) {
    if (!Object.hasOwn(FEEDS, feed)) return null;
    const row = (await this.rows()).get(feed);
    if (!row || !row.fetched_at) return null;
    let data = parsePayload(row.payload);
    if (FEEDS[feed].group === 'close') data = await this.link(data);
    return { feed, data, fetched_at: row.fetched_at, stale: this.isStale(row.fetched_at), source: 'IndianAPI' };
  }

  /**
   * Dashboard payload in the /stocks/market-data shape, or null when there is no
   * snapshot. Only rows linked to a stock master symbol are listed (the UI keys
   * and links rows by symbol).
   */
  async marketView() {
    const [active, bseActive, trending, shockers] = await Promise.all(
      ['nse_most_active', 'bse_most_active', 'trending', 'price_shockers'].map((f) => this.getFeed(f)),
    );
    if (!active && !trending) return null;
    const linked = (l) => (Array.isArray(l) ? l.filter((q) => q && q.symbol) : []);
    const most = linked(active && active.data.items);
    const gainers = linked(trending && trending.data.gainers);
    const losers = linked(trending && trending.data.losers);
    const seen = new Set();
    const stocks = [...most, ...gainers, ...losers].filter((q) => !seen.has(q.symbol) && seen.add(q.symbol));
    const used = [active, trending].filter(Boolean);
    const oldest = used.map((f) => new Date(f.fetched_at)).sort((a, b) => a - b)[0];
    const shock = linked(shockers && shockers.data.nse);
    return {
      stocks,
      gainers,
      losers,
      indices: [],
      most_active: most,
      most_active_bse: linked(bseActive && bseActive.data.items),
      trending: shock.length ? shock : gainers,
      heatmap: stocks,
      meta: {
        provider: 'IndianAPI',
        symbol_count: stocks.length,
        fetched_at: oldest.toISOString(),
        snapshot_at: oldest.toISOString(),
        stale: used.some((f) => f.stale),
        market_open: false,
        delayed: true, // end-of-day snapshot, not live prices
      },
    };
  }

  /** Admin status: budget and per-feed state. Never includes the key. */
  async status() {
    const key = this.usageKey();
    const [usage, manual, list] = await Promise.all([
      db.ApiRequestUsage.findOne({ where: { usage_key: key }, raw: true }),
      db.ApiRequestUsage.findOne({ where: { usage_key: this.usageKey('indianapi-manual') }, raw: true }),
      db.MarketFeedSnapshot.findAll({ attributes: ['feed', 'fetched_at', 'attempted_at', 'last_error'], raw: true }),
    ]);
    const byFeed = new Map(list.map((r) => [r.feed, r]));
    return {
      configured: this.enabled,
      schedule_enabled: Boolean(this.started),
      period: key.split(':')[1],
      used: usage ? Number(usage.count) : 0,
      cap: this.cap,
      manual_used: manual ? Number(manual.count) : 0,
      manual_cap: MANUAL_CAP,
      provider_limit: PROVIDER_LIMIT,
      running: Boolean(this.running),
      feeds: Object.keys(FEEDS).map((feed) => {
        const r = byFeed.get(feed) || {};
        return {
          feed,
          group: FEEDS[feed].group,
          fetched_at: r.fetched_at || null,
          attempted_at: r.attempted_at || null,
          last_error: r.last_error || null,
          stale: this.isStale(r.fetched_at),
        };
      }),
    };
  }
}

// mysql2 returns JSON columns parsed; raw queries on some setups return strings.
function parsePayload(p) {
  if (typeof p !== 'string') return p;
  try { return JSON.parse(p); } catch { return null; }
}

const IndianApi = new IndianApiService();

module.exports = { IndianApi, IndianApiService, FEEDS, MANUAL_CLAIM_MS, toQuote, nameKeys };
