/**
 * Cursor pagination, sorting maths and slugs for the forum.
 *
 * A cursor is the base64url of a JSON array holding the sort columns of the
 * last item returned (plus its id as the tie-breaker). It is opaque to clients
 * but not secret or signed: it only chooses where the next page starts, so a
 * forged one cannot reveal anything the filters do not already allow.
 */
const crypto = require('crypto');
const { Op } = require('sequelize');
const { ForumError } = require('./forumError');
const { UUID_RE } = require('./forumConstants');

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function parseLimit(value, { def = DEFAULT_LIMIT, max = MAX_LIMIT } = {}) {
  if (value === undefined) return def;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < 1) return def;
  return Math.min(n, max);
}

const encodeCursor = (values) => Buffer.from(JSON.stringify(values)).toString('base64url');

/**
 * Sort columns: [{ field, dir: 'DESC'|'ASC', type: 'date'|'number'|'string'|'uuid' }].
 * Returns the typed values or throws 400 for anything that is not a cursor this sort produced.
 */
function decodeCursor(raw, cols) {
  if (raw === undefined || raw === null || raw === '') return null;
  const bad = () => new ForumError(400, 'Invalid cursor', 'BAD_CURSOR');
  if (typeof raw !== 'string' || raw.length > 400) throw bad();
  let arr;
  try { arr = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')); } catch { throw bad(); }
  if (!Array.isArray(arr) || arr.length !== cols.length) throw bad();
  return arr.map((v, i) => {
    const { type } = cols[i];
    if (type === 'number') { if (typeof v !== 'number' || !Number.isFinite(v)) throw bad(); return v; }
    if (type === 'date') {
      const d = new Date(v);
      if (typeof v !== 'string' || Number.isNaN(d.getTime())) throw bad();
      return d;
    }
    if (type === 'uuid') { if (typeof v !== 'string' || !UUID_RE.test(v)) throw bad(); return v; }
    if (typeof v !== 'string' || v.length > 200) throw bad();
    return v;
  });
}

/** Cursor for `row` under `cols` (dates become ISO strings). */
function cursorFor(row, cols) {
  return encodeCursor(cols.map(({ field, type }) => {
    const v = row[field];
    if (type === 'date') return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
    return v;
  }));
}

/** where-fragment selecting the rows strictly after `values` in the order of `cols`. */
function keysetWhere(cols, values) {
  if (!values) return null;
  const branches = cols.map((col, i) => {
    const cond = {};
    for (let j = 0; j < i; j += 1) cond[cols[j].field] = values[j];
    cond[col.field] = { [col.dir === 'DESC' ? Op.lt : Op.gt]: values[i] };
    return cond;
  });
  return { [Op.or]: branches };
}

const orderFor = (cols) => cols.map(({ field, dir }) => [field, dir]);

/**
 * Runs one keyset page. `find(where, order, limit)` returns rows;
 * returns { rows (<= limit), next_cursor }.
 */
async function page({ cols, cursor, limit, baseWhere = [], find }) {
  const values = decodeCursor(cursor, cols);
  const conds = [...baseWhere];
  const k = keysetWhere(cols, values);
  if (k) conds.push(k);
  const rows = await find(conds.length ? { [Op.and]: conds } : {}, orderFor(cols), limit + 1);
  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;
  return { rows: slice, next_cursor: hasMore && slice.length ? cursorFor(slice[slice.length - 1], cols) : null };
}

// ---- hot ranking ------------------------------------------------------------
const EPOCH_SECONDS = Date.UTC(2024, 0, 1) / 1000;

/** Reddit-style: log of the net score plus recency; stored in forum_posts.hot_rank. */
function hotRank(score, publishedAt) {
  const s = Number(score) || 0;
  const sign = s > 0 ? 1 : s < 0 ? -1 : 0;
  const order = Math.log10(Math.max(Math.abs(s), 1));
  const secs = new Date(publishedAt || Date.now()).getTime() / 1000 - EPOCH_SECONDS;
  return Math.round((sign * order + secs / 45000) * 1e6) / 1e6;
}

// ---- slugs ------------------------------------------------------------------
function slugify(text, max) {
  return String(text || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
}

/** <=80 chars: title words + short random suffix. */
function postSlug(title) {
  const suffix = crypto.randomBytes(4).toString('hex').slice(0, 6);
  const base = slugify(title, 72) || 'post';
  return `${base}-${suffix}`;
}

function excerptOf(body, max = 280) {
  const flat = String(body || '').replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

module.exports = {
  DEFAULT_LIMIT, MAX_LIMIT, parseLimit, encodeCursor, decodeCursor, cursorFor, keysetWhere, orderFor, page,
  hotRank, slugify, postSlug, excerptOf,
};
