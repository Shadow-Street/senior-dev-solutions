/**
 * Stock master: the `stocks` table (migration 028) is the single source of
 * Indian instrument data (symbol, company, exchange, ISIN, Dhan security id,
 * sector, type, active flag), with Redis in front of it.
 *
 * Keys: canonical app symbols, e.g. RELIANCE.NS (NSE), RELIANCE.BO (BSE),
 * ^NSEI (index), so the unique `symbol` index makes duplicates impossible.
 * A row with security_id is a master row; quote-only rows (US symbols cached
 * by FinDataService) have none and are never returned by search().
 *
 * Cache: every key carries a generation number (`stockmaster:v1:gen`). Any
 * change (sync, admin edit, CRUD write) bumps it with one INCR, so readers
 * stop using every older entry at once; old entries expire by TTL. If Redis is
 * down, lookups read MySQL directly and a missed bump is retried once Redis is
 * back, so a cached entry never outlives a change it did not see.
 *
 * Sync: Dhan's public detailed scrip master (ISIN + company names) is streamed,
 * filtered to supported listings and upserted in chunks. Rows missing from a
 * complete download are marked inactive (never deleted); sector / industry and
 * a known ISIN are never overwritten with blanks.
 */
const crypto = require('crypto');
const cron = require('node-cron');
const { Op } = require('sequelize');
const db = require('../models');
const { redisClient, redisState } = require('./redisClient');
const { InstrumentMaster, parseSymbol, INDEX_ALIASES } = require('./DhanProvider');

const DETAILED_URL = 'https://images.dhan.co/api-data/api-scrip-master-detailed.csv';
const MAX_DOWNLOAD_BYTES = 96 * 1024 * 1024; // ~38 MB today
// Listed shares and units a customer can hold. Left out: bonds/NCDs (N0-NZ, SG, GS, TB), gold
// bonds (GB), MF units (MF/SF, BSE F), govt securities (BSE G) and rights entitlements (BSE R).
const NSE_SERIES = new Set(['EQ', 'BE', 'BZ', 'SM', 'ST', 'RR', 'IV']); // main, trade-for-trade, SME, REIT, InvIT
const BSE_GROUPS = new Set(['A', 'B', 'T', 'X', 'XT', 'Z', 'ZP', 'Y', 'M', 'MT', 'MS', 'NS', 'NT', 'TS', 'P', 'IF', 'E']);
const INDEX_BY_KEY = new Map(Object.entries(INDEX_ALIASES).map(([alias, v]) => [`${v.exchange}:${v.key}`, alias]));
const MIN_EQUITIES = 500; // a download with fewer is truncated or a format change: refuse it

const KEY = 'stockmaster:v1';
const SYMBOL_TTL_S = 24 * 60 * 60;
const MISS_TTL_S = 10 * 60;
const SEARCH_TTL_S = 10 * 60;
const GEN_MEMO_MS = 5000;
const LOCK_TTL_S = 30 * 60;
const CHUNK = 500;
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const MAX_LOOKUP = 50;

const SYMBOL_RE = /^\^?[A-Z0-9&_-]{1,40}(\.(NS|BO))?$/;
const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const MASTER_FIELDS = ['symbol', 'base_symbol', 'name', 'exchange', 'isin', 'security_id', 'sector', 'industry', 'instrument_type', 'series', 'is_active'];
const COLUMNS = ['id', 'symbol', 'base_symbol', 'name', 'exchange', 'isin', 'security_id', 'instrument_type', 'series', 'is_active', 'last_updated', 'currency', 'created_at', 'updated_at'];

class StockMasterError extends Error {
    constructor(status, message, code) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Canonical symbol or null: trims, upper-cases, and refuses anything else. */
function normalizeSymbol(symbol) {
    if (typeof symbol !== 'string') return null;
    const s = symbol.trim().toUpperCase();
    return SYMBOL_RE.test(s) ? s : null;
}

/** Search text or null: 1-50 chars of letters, digits, space, & . - ^ */
function normalizeQuery(q) {
    if (typeof q !== 'string') return null;
    const s = q.replace(/\s+/g, ' ').trim();
    if (!s || s.length > 50 || !/^[A-Za-z0-9 &.\-^]+$/.test(s)) return null;
    return s.toLowerCase();
}

function shape(r) {
    const g = (k) => (typeof r.get === 'function' ? r.get(k) : r[k]);
    const last = g('last_updated');
    return {
        symbol: g('symbol'),
        base_symbol: g('base_symbol') || null,
        name: g('name'),
        exchange: g('exchange') || null,
        isin: g('isin') || null,
        security_id: g('security_id') || null,
        sector: g('sector') && g('sector') !== 'Unknown' ? g('sector') : null,
        industry: g('industry') || null,
        instrument_type: g('instrument_type') || null,
        series: g('series') || null,
        is_active: g('is_active') !== false && g('is_active') !== 0,
        last_updated: last ? new Date(last).toISOString() : null,
    };
}

/** One CSV row of the detailed scrip master -> master row, or null when not a supported listing. */
function toMasterRow(cols, h) {
    const exchange = cols[h.EXCH_ID];
    if (exchange !== 'NSE' && exchange !== 'BSE') return null;
    const segment = cols[h.SEGMENT];
    const instrument = cols[h.INSTRUMENT];
    const key = clean(cols[h.UNDERLYING_SYMBOL]).toUpperCase();
    const securityId = clean(cols[h.SECURITY_ID]);
    if (!key || key.length > 40 || !/^\d{1,9}$/.test(securityId)) return null;
    const series = clean(cols[h.SERIES]).toUpperCase();
    let symbol;
    let type;
    if (segment === 'E' && instrument === 'EQUITY') {
        if (exchange === 'NSE' ? !NSE_SERIES.has(series) : !BSE_GROUPS.has(series)) return null;
        symbol = `${key}.${exchange === 'NSE' ? 'NS' : 'BO'}`;
        type = 'EQUITY';
    } else if (segment === 'I' && instrument === 'INDEX') {
        symbol = INDEX_BY_KEY.get(`${exchange}:${key}`); // only the indices the app can quote
        type = 'INDEX';
        if (!symbol) return null;
    } else {
        return null;
    }
    if (!parseSymbol(symbol) || !SYMBOL_RE.test(symbol)) return null; // must round-trip like the quote APIs expect
    const isin = clean(cols[h.ISIN]).toUpperCase();
    const name = (clean(cols[h.DISPLAY_NAME]) || clean(cols[h.SYMBOL_NAME]) || key).slice(0, 255);
    return {
        symbol,
        base_symbol: key,
        name,
        exchange,
        isin: ISIN_RE.test(isin) ? isin : null,
        security_id: securityId,
        instrument_type: type,
        series: series && series !== 'NA' ? series.slice(0, 10) : null,
    };
}

/** One row per symbol: NSE EQ beats any other series; otherwise the first row wins. */
function dedupe(rows) {
    const out = new Map();
    for (const r of rows) {
        const prev = out.get(r.symbol);
        if (!prev || (prev.series !== 'EQ' && r.series === 'EQ')) out.set(r.symbol, r);
    }
    return [...out.values()];
}

/** Same ranking as the in-memory Dhan search: exact symbol, symbol prefix, name prefix, contains; NSE first. */
function rank(items, text) {
    const q = text.toLowerCase();
    const score = (i) => {
        const base = String(i.base_symbol || i.symbol).toLowerCase();
        const name = String(i.name || '').toLowerCase();
        let r = 3;
        if (base === q || String(i.isin || '').toLowerCase() === q) r = 0;
        else if (base.startsWith(q)) r = 1;
        else if (name.startsWith(q)) r = 2;
        return r * 2 + (i.exchange === 'NSE' ? 0 : 1);
    };
    return items
        .map((i) => [score(i), i])
        .sort((a, b) => a[0] - b[0]
            || String(a[1].base_symbol || '').length - String(b[1].base_symbol || '').length
            || (a[1].symbol < b[1].symbol ? -1 : 1))
        .map(([, i]) => i);
}

class StockMasterService {
    constructor() {
        this.redis = redisClient; // swappable in tests
        this.genMemo = null;
        this.pendingBump = false;
        this.running = false;
        this.lastSync = null;
        this.started = false;
        this.hasRowsMemo = null;
        this.stats = { hits: 0, misses: 0 };
    }

    // ---- cache plumbing (never throws) ---------------------------------------------
    cacheUsable() {
        return Boolean(this.redis && this.redis.isReady);
    }

    async generation() {
        if (!this.cacheUsable()) return null;
        try {
            if (this.pendingBump) {
                this.pendingBump = false;
                this.genMemo = { at: Date.now(), value: String(await this.redis.incr(`${KEY}:gen`)) };
            }
            if (this.genMemo && Date.now() - this.genMemo.at < GEN_MEMO_MS) return this.genMemo.value;
            const value = (await this.redis.get(`${KEY}:gen`)) || '0';
            this.genMemo = { at: Date.now(), value };
            return value;
        } catch {
            return null;
        }
    }

    /** Invalidate every cached lookup and search. */
    async bumpGeneration() {
        this.genMemo = null;
        this.hasRowsMemo = null;
        if (!this.cacheUsable()) { this.pendingBump = true; return; }
        try {
            this.genMemo = { at: Date.now(), value: String(await this.redis.incr(`${KEY}:gen`)) };
        } catch {
            this.pendingBump = true;
        }
    }

    async cacheGet(key) {
        try {
            const raw = await this.redis.get(key);
            return raw === null || raw === undefined ? undefined : JSON.parse(raw);
        } catch {
            return undefined;
        }
    }

    async cacheSet(key, value, ttl) {
        try { await this.redis.setEx(key, ttl, JSON.stringify(value)); } catch { /* cache is optional */ }
    }

    // ---- reads ------------------------------------------------------------------------
    /** One stock by canonical symbol (any row in `stocks`), or null. Cache first, MySQL fallback. */
    async get(symbol) {
        const sym = normalizeSymbol(symbol);
        if (!sym) return null;
        const gen = await this.generation();
        const key = gen === null ? null : `${KEY}:g${gen}:s:${sym}`;
        if (key) {
            const hit = await this.cacheGet(key);
            if (hit !== undefined) { this.stats.hits += 1; return hit; }
        }
        this.stats.misses += 1;
        const row = await db.Stock.findOne({ where: { symbol: sym } });
        const value = row ? shape(row) : null;
        if (key) await this.cacheSet(key, value, value ? SYMBOL_TTL_S : MISS_TTL_S);
        return value;
    }

    /** Several stocks at once (max 50); unknown symbols are left out. */
    async getMany(symbols) {
        const list = [...new Set((Array.isArray(symbols) ? symbols : []).map(normalizeSymbol).filter(Boolean))].slice(0, MAX_LOOKUP);
        if (!list.length) return [];
        const found = new Map();
        const gen = await this.generation();
        const keyOf = (s) => `${KEY}:g${gen}:s:${s}`;
        let missing = list;
        if (gen !== null) {
            try {
                const raws = await this.redis.mGet(list.map(keyOf));
                missing = [];
                list.forEach((s, i) => {
                    if (raws[i] === null || raws[i] === undefined) { missing.push(s); return; }
                    this.stats.hits += 1;
                    const v = JSON.parse(raws[i]);
                    if (v) found.set(s, v);
                });
            } catch {
                missing = list;
            }
        }
        if (missing.length) {
            this.stats.misses += missing.length;
            const rows = await db.Stock.findAll({ where: { symbol: { [Op.in]: missing } } });
            const bySymbol = new Map(rows.map((r) => [String(r.symbol).toUpperCase(), shape(r)]));
            for (const s of missing) {
                const v = bySymbol.get(s) || null;
                if (v) found.set(s, v);
                if (gen !== null) await this.cacheSet(keyOf(s), v, v ? SYMBOL_TTL_S : MISS_TTL_S);
            }
        }
        return list.map((s) => found.get(s)).filter(Boolean);
    }

    /** symbol -> company name for any number of symbols (best effort: names are cosmetic). */
    async names(symbols) {
        const out = new Map();
        const list = Array.isArray(symbols) ? symbols : [];
        try {
            for (let i = 0; i < list.length; i += MAX_LOOKUP) {
                for (const st of await this.getMany(list.slice(i, i + MAX_LOOKUP))) out.set(st.symbol, st.name);
            }
        } catch { /* fall back to whatever the caller has */ }
        return out;
    }

    /**
     * Active master listings matching a symbol, company name or ISIN.
     * @returns {{items: object[], source: 'cache'|'db'}}
     */
    async search(query, opts = {}) {
        const text = normalizeQuery(query);
        if (!text) throw new StockMasterError(400, 'Search with 1-50 letters, digits, spaces, & . -', 'BAD_QUERY');
        const n = Number.parseInt(opts.limit, 10);
        const limit = Number.isFinite(n) && n >= 1 ? Math.min(n, 50) : 20;
        const exchange = opts.exchange ? String(opts.exchange).toUpperCase() : null;
        const type = opts.type ? String(opts.type).toUpperCase() : null;
        if (exchange && !['NSE', 'BSE'].includes(exchange)) throw new StockMasterError(400, 'exchange must be NSE or BSE', 'BAD_EXCHANGE');
        if (type && !['EQUITY', 'INDEX'].includes(type)) throw new StockMasterError(400, 'type must be EQUITY or INDEX', 'BAD_TYPE');

        const gen = await this.generation();
        const key = gen === null ? null : `${KEY}:g${gen}:q:${exchange || '*'}:${type || '*'}:${limit}:${text}`;
        if (key) {
            const hit = await this.cacheGet(key);
            if (hit !== undefined) { this.stats.hits += 1; return { items: hit, source: 'cache' }; }
        }
        this.stats.misses += 1;

        const base = [{ security_id: { [Op.ne]: null } }, { is_active: true }];
        if (exchange) base.push({ exchange });
        if (type) base.push({ instrument_type: type });
        const upper = text.toUpperCase();
        // 1. Symbol prefix (uses idx_stocks_base_symbol) - the common case for tickers.
        const prefixRows = await db.Stock.findAll({
            where: { [Op.and]: [...base, { base_symbol: { [Op.like]: `${likeEscape(upper)}%` } }] },
            order: [['base_symbol', 'ASC']],
            limit: 100,
        });
        let rows = prefixRows;
        // 2. Company name / symbol contains / ISIN, only when the prefix pass is not enough.
        if (prefixRows.length < limit) {
            const contains = `%${likeEscape(text)}%`;
            const more = await db.Stock.findAll({
                where: { [Op.and]: [...base, { [Op.or]: [
                    { name: { [Op.like]: contains } },
                    { base_symbol: { [Op.like]: `%${likeEscape(upper)}%` } },
                    ...(ISIN_RE.test(upper) ? [{ isin: upper }] : []),
                ] }] },
                order: [['name', 'ASC']],
                limit: 200,
            });
            const seen = new Set(prefixRows.map((r) => r.symbol));
            rows = [...prefixRows, ...more.filter((r) => !seen.has(r.symbol))];
        }
        const items = rank(rows.map(shape), text).slice(0, limit);
        if (key) await this.cacheSet(key, items, SEARCH_TTL_S);
        return { items, source: 'db' };
    }

    /** True once a sync has filled the master (memoised for a minute). */
    async hasMasterRows() {
        if (this.hasRowsMemo && Date.now() - this.hasRowsMemo.at < 60000) return this.hasRowsMemo.value;
        const value = (await db.Stock.count({ where: { security_id: { [Op.ne]: null } } })) > 0;
        this.hasRowsMemo = { at: Date.now(), value };
        return value;
    }

    /**
     * For watchlists / portfolios: an Indian (.NS / .BO) equity symbol must be an
     * active master listing once the master is filled. Other symbols (US, indices)
     * and an empty or unreachable master are let through unchanged, so a failed
     * sync never blocks users. Returns the master row when known.
     */
    async checkTradable(symbol) {
        const sym = normalizeSymbol(symbol);
        const parsed = sym && parseSymbol(sym);
        if (!parsed || parsed.kind !== 'equity') return { ok: true, stock: null };
        try {
            if (!(await this.hasMasterRows())) return { ok: true, stock: null };
            const stock = await this.get(sym);
            if (!stock || !stock.security_id) return { ok: false, reason: 'UNKNOWN_STOCK', stock: null };
            if (!stock.is_active) return { ok: false, reason: 'INACTIVE_STOCK', stock };
            return { ok: true, stock };
        } catch {
            return { ok: true, stock: null };
        }
    }

    // ---- writes -----------------------------------------------------------------------
    /** Admin edit of the fields the exchange file does not provide. */
    async update(symbol, input, actor) {
        const sym = normalizeSymbol(symbol);
        const row = sym && await db.Stock.findOne({ where: { symbol: sym } });
        if (!row) throw new StockMasterError(404, 'Stock not found', 'NOT_FOUND');
        const body = input && typeof input === 'object' ? input : {};
        const patch = {};
        for (const field of ['sector', 'industry']) {
            if (body[field] === undefined) continue;
            if (body[field] !== null && typeof body[field] !== 'string') throw new StockMasterError(400, `${field} must be text`, 'BAD_FIELD');
            const v = clean(body[field]);
            if (v.length > 100) throw new StockMasterError(400, `${field} is limited to 100 characters`, 'BAD_FIELD');
            patch[field] = v || null;
        }
        if (body.isin !== undefined) {
            const v = body.isin === null ? '' : String(body.isin).trim().toUpperCase();
            if (v && !ISIN_RE.test(v)) throw new StockMasterError(400, 'ISIN must look like INE002A01018', 'BAD_ISIN');
            patch.isin = v || null;
        }
        if (!Object.keys(patch).length) throw new StockMasterError(400, 'Nothing to update: send sector, industry or isin', 'EMPTY');
        const before = shape(row);
        await row.update({ ...patch, last_updated: new Date() });
        // The afterUpdate hook bumps too; this explicit bump does not depend on hooks running
        // (bulk paths, test fakes). A second bump only costs one extra cache refill.
        await this.bumpGeneration();
        try {
            await db.AuditLog.create({
                user_id: actor ? actor.id : null, action: 'stock_master_update', entity_type: 'stock', entity_id: row.id,
                old_data: before, new_data: patch, description: `Stock master ${sym} edited`,
            });
        } catch (e) {
            console.warn('[StockMaster] audit write failed:', e && e.message);
        }
        return shape(row);
    }

    // ---- sync -------------------------------------------------------------------------
    async download() {
        const loader = new InstrumentMaster({ url: DETAILED_URL });
        const rows = await loader.download({ url: DETAILED_URL, toRow: toMasterRow, maxBytes: MAX_DOWNLOAD_BYTES });
        return dedupe(rows);
    }

    async acquireLock(token) {
        if (!this.cacheUsable()) return true; // no Redis: this.running still stops overlap in this process
        try {
            return (await this.redis.set(`${KEY}:sync-lock`, token, { NX: true, EX: LOCK_TTL_S })) === 'OK';
        } catch {
            return true;
        }
    }

    async releaseLock(token) {
        try {
            if (this.cacheUsable() && (await this.redis.get(`${KEY}:sync-lock`)) === token) await this.redis.del(`${KEY}:sync-lock`);
        } catch { /* expires by TTL */ }
    }

    /**
     * Upsert rows into `stocks` and deactivate master rows the download no longer lists.
     * `updated_at` is pinned (it is the quote-freshness clock FinDataService reads).
     */
    async upsert(rows, startedAt) {
        // Raw replacements format a Date in the server's LOCAL time, but models read DATETIME as
        // UTC (Sequelize default): pass an explicit UTC string so both agree.
        const at = startedAt.toISOString().slice(0, 19).replace('T', ' ');
        const equities = rows.filter((r) => r.instrument_type === 'EQUITY').length;
        if (equities < MIN_EQUITIES) throw new Error(`stock master download looks incomplete (${equities} equities)`);
        const masterWhere = { security_id: { [Op.ne]: null } };
        const beforeTotal = await db.Stock.count({ where: masterWhere });
        const beforeActive = await db.Stock.count({ where: { ...masterWhere, is_active: true } });
        const placeholders = `(${COLUMNS.map(() => '?').join(',')})`;
        for (let i = 0; i < rows.length; i += CHUNK) {
            const chunk = rows.slice(i, i + CHUNK);
            const values = [];
            for (const r of chunk) {
                values.push(crypto.randomUUID(), r.symbol, r.base_symbol, r.name, r.exchange, r.isin, r.security_id,
                    r.instrument_type, r.series, 1, at, 'INR', at, at);
            }
            await db.sequelize.query(
                `INSERT INTO stocks (${COLUMNS.join(',')}) VALUES ${chunk.map(() => placeholders).join(',')}
                 ON DUPLICATE KEY UPDATE base_symbol = VALUES(base_symbol), name = VALUES(name), exchange = VALUES(exchange),
                   isin = COALESCE(VALUES(isin), isin), security_id = VALUES(security_id),
                   instrument_type = VALUES(instrument_type), series = VALUES(series), is_active = 1,
                   last_updated = VALUES(last_updated), updated_at = updated_at`,
                { replacements: values },
            );
        }
        let deactivated = 0;
        // Only trust "missing means delisted" when the download is about as big as what we hold.
        if (rows.length >= beforeActive * 0.8) {
            const [res] = await db.sequelize.query(
                `UPDATE stocks SET is_active = 0, last_updated = ?, updated_at = updated_at
                 WHERE security_id IS NOT NULL AND is_active = 1 AND (last_updated IS NULL OR last_updated < ?)`,
                { replacements: [at, at] },
            );
            deactivated = Number((res && (res.affectedRows ?? res.changedRows)) || 0);
        } else {
            console.warn(`[StockMaster] download has ${rows.length} rows vs ${beforeActive} active; not deactivating anything`);
        }
        const afterTotal = await db.Stock.count({ where: masterWhere });
        return {
            processed: rows.length,
            inserted: Math.max(0, afterTotal - beforeTotal),
            deactivated,
            nse: rows.filter((r) => r.exchange === 'NSE' && r.instrument_type === 'EQUITY').length,
            bse: rows.filter((r) => r.exchange === 'BSE' && r.instrument_type === 'EQUITY').length,
            indices: rows.filter((r) => r.instrument_type === 'INDEX').length,
        };
    }

    /** Download + upsert + invalidate. Throws SYNC_RUNNING when another sync (here or on another server) is going. */
    /** `onLocked` is called once this process holds the sync lock, before the download starts. */
    async sync({ reason = 'manual', onLocked } = {}) {
        if (this.running) throw new StockMasterError(409, 'A stock master sync is already running', 'SYNC_RUNNING');
        this.running = true;
        const token = crypto.randomUUID();
        let locked = false;
        const startedAt = new Date(Math.floor(Date.now() / 1000) * 1000); // DATETIME has second precision
        try {
            locked = await this.acquireLock(token);
            if (!locked) throw new StockMasterError(409, 'A stock master sync is already running', 'SYNC_RUNNING');
            if (onLocked) onLocked();
            const rows = await this.download();
            const result = await this.upsert(rows, startedAt);
            await this.bumpGeneration();
            this.lastSync = { at: new Date().toISOString(), ok: true, reason, duration_ms: Date.now() - startedAt.getTime(), ...result };
            console.log(`[StockMaster] sync ok (${reason}): ${result.processed} listings, ${result.inserted} new, ${result.deactivated} deactivated`);
            return this.lastSync;
        } catch (e) {
            if (e instanceof StockMasterError && e.code === 'SYNC_RUNNING') throw e;
            this.lastSync = { at: new Date().toISOString(), ok: false, reason, error: String(e && e.message).slice(0, 300) };
            console.error(`[StockMaster] sync failed (${reason}): ${e && e.message}`);
            throw e;
        } finally {
            if (locked) await this.releaseLock(token);
            if (this.lastSync && this.cacheUsable()) {
                try { await this.redis.set(`${KEY}:last-sync`, JSON.stringify(this.lastSync)); } catch { /* status only */ }
            }
            this.running = false;
        }
    }

    /** Boot-time: sync only when the master is empty or older than a day. */
    async syncIfStale() {
        // Every sync stamps each active master row, so the OLDEST one dates the last full sync;
        // an admin edit (which stamps a single row) cannot make a stale master look fresh.
        const oldest = await db.Stock.min('last_updated', { where: { security_id: { [Op.ne]: null }, is_active: true } });
        if (oldest && Date.now() - new Date(oldest).getTime() < STALE_AFTER_MS) return null;
        return this.sync({ reason: oldest ? 'stale' : 'initial' });
    }

    /** Background job: once shortly after boot (if stale), then daily at 06:30 IST before the market opens. */
    start() {
        if (this.started || process.env.STOCK_MASTER_SYNC === 'off') return;
        this.started = true;
        const boot = setTimeout(() => {
            this.syncIfStale().catch(() => { /* logged in sync() */ });
        }, 30 * 1000);
        if (boot.unref) boot.unref();
        this.task = cron.schedule('30 6 * * *', () => {
            this.sync({ reason: 'daily' }).catch(() => { /* logged in sync() */ });
        }, { timezone: 'Asia/Kolkata' });
    }

    async status() {
        const master = { security_id: { [Op.ne]: null } };
        const [total, active, nse, bse, indices] = await Promise.all([
            db.Stock.count({ where: master }),
            db.Stock.count({ where: { ...master, is_active: true } }),
            db.Stock.count({ where: { ...master, is_active: true, exchange: 'NSE', instrument_type: 'EQUITY' } }),
            db.Stock.count({ where: { ...master, is_active: true, exchange: 'BSE', instrument_type: 'EQUITY' } }),
            db.Stock.count({ where: { ...master, is_active: true, instrument_type: 'INDEX' } }),
        ]);
        let lastSync = this.lastSync;
        if (!lastSync && this.cacheUsable()) {
            try { lastSync = JSON.parse((await this.redis.get(`${KEY}:last-sync`)) || 'null'); } catch { lastSync = null; }
        }
        return {
            total, active, inactive: total - active, nse, bse, indices,
            last_sync: lastSync || null,
            running: this.running,
            redis: redisState(),
            cache: { ...this.stats },
        };
    }
}

const StockMaster = new StockMasterService();

// Keep the cache honest when rows change outside this service (admin CRUD, quote write-through).
// Price-only updates (the hot path) touch no master field and cost nothing.
const touchesMaster = (options) => Array.isArray(options && options.fields) && options.fields.some((f) => MASTER_FIELDS.includes(f));
db.Stock.addHook('afterCreate', 'stockMasterCreate', (row) => {
    if (row && row.security_id) return StockMaster.bumpGeneration();
    // A new quote-only row: drop a cached "not found" for that symbol.
    return StockMaster.generation().then((gen) => {
        if (gen !== null && row && row.symbol) return StockMaster.redis.del(`${KEY}:g${gen}:s:${String(row.symbol).toUpperCase()}`);
        return null;
    }).catch(() => null);
});
db.Stock.addHook('afterUpdate', 'stockMasterUpdate', (_row, options) => (touchesMaster(options) ? StockMaster.bumpGeneration() : null));
db.Stock.addHook('afterDestroy', 'stockMasterDestroy', () => StockMaster.bumpGeneration());
db.Stock.addHook('afterBulkUpdate', 'stockMasterBulkUpdate', (options) => (touchesMaster(options) ? StockMaster.bumpGeneration() : null));
db.Stock.addHook('afterBulkDestroy', 'stockMasterBulkDestroy', () => StockMaster.bumpGeneration());
db.Stock.addHook('afterBulkCreate', 'stockMasterBulkCreate', () => StockMaster.bumpGeneration());

module.exports = { StockMaster, StockMasterService, StockMasterError, toMasterRow, dedupe, rank, normalizeSymbol, normalizeQuery, shape, DETAILED_URL };
