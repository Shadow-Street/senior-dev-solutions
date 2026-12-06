/**
 * In-memory stand-in for the forum tables (and the few other tables the forum
 * touches), richer than fakeModels.fakeTable: ordering, LIKE, nested and/or,
 * JSON_CONTAINS, GROUP BY with COUNT / MAX, increment, defaults taken from the
 * real model definitions. Tests built on it never need a database.
 */
const crypto = require('crypto');
const { Op, DataTypes } = require('sequelize');

const hooks = { inactive: () => new Set() }; // set by installForumDb
const norm = (v) => (v === undefined ? null : v);
const asNum = (v) => (v instanceof Date ? v.getTime() : v);

function likeRe(pattern) {
  let re = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\' && i + 1 < pattern.length) { re += pattern[i + 1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); i += 1; } else if (ch === '%') re += '.*';
    else if (ch === '_') re += '.';
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'is');
}

function matches(row, where) {
  if (!where) return true;
  if (where.attribute && where.attribute.fn === 'JSON_CONTAINS') { // sequelize.where(fn('JSON_CONTAINS', col('tags'), '"x"'), 1)
    const colName = where.attribute.args[0].col;
    const needle = JSON.parse(where.attribute.args[1]);
    return Array.isArray(row[colName]) && row[colName].includes(needle);
  }
  if (where.attribute && where.attribute.fn === 'JSON_UNQUOTE') { // JSON_UNQUOTE(JSON_EXTRACT(data, '$.key')) = value
    const inner = where.attribute.args[0];
    const key = inner.args[1].replace('$.', '');
    const data = row[inner.args[0].col];
    return Boolean(data) && String(data[key]) === String(where.logic);
  }
  if (where.attribute && where.attribute.fn === 'JSON_SEARCH') { // JSON_SEARCH(attachments, 'one', key, NULL, '$[*].key') IS NOT NULL
    const colName = where.attribute.args[0].col;
    const needle = where.attribute.args[2];
    return Array.isArray(row[colName]) && row[colName].some((a) => a && a.key === needle);
  }
  for (const s of Object.getOwnPropertySymbols(where)) {
    if (s === Op.or && !where[s].some((w) => matches(row, w))) return false;
    if (s === Op.and && !where[s].every((w) => matches(row, w))) return false;
  }
  return Object.entries(where).every(([key, cond]) => {
    const val = norm(row[key]);
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
      const syms = Object.getOwnPropertySymbols(cond);
      if (syms.length) {
        return syms.every((s) => {
          const arg = cond[s];
          if (s === Op.in) return arg.map(String).includes(String(val));
          if (s === Op.notIn && arg && arg.val) { // sequelize.literal('(SELECT id ... FROM users WHERE status ...)')
            if (!/FROM users/.test(arg.val)) throw new Error('forumFake: unsupported literal');
            return !hooks.inactive().has(String(val));
          }
          if (s === Op.notIn) return !arg.map(String).includes(String(val));
          if (s === Op.ne) return arg === null ? val !== null : String(val) !== String(arg);
          if (s === Op.gte) return val !== null && asNum(val) >= asNum(arg);
          if (s === Op.lte) return val !== null && asNum(val) <= asNum(arg);
          if (s === Op.gt) return val !== null && asNum(val) > asNum(arg);
          if (s === Op.lt) return val !== null && asNum(val) < asNum(arg);
          if (s === Op.like) return val !== null && likeRe(String(arg)).test(String(val));
          throw new Error(`forumFake: unsupported operator ${String(s)}`);
        });
      }
    }
    if (cond instanceof Date) return val !== null && new Date(val).getTime() === cond.getTime();
    return norm(cond) === val || (val !== null && cond !== null && typeof cond !== 'object' && String(cond) === String(val));
  });
}

const cmp = (a, b) => {
  const x = asNum(norm(a));
  const y = asNum(norm(b));
  if (x === y) return 0;
  if (x === null) return -1;
  if (y === null) return 1;
  return x < y ? -1 : 1;
};

function sortRows(rows, order) {
  if (!order || !order.length) return rows;
  return [...rows].sort((a, b) => {
    for (const [field, dir] of order) {
      if (typeof field !== 'string') continue; // fn / literal orders are handled by group()
      const c = cmp(a[field], b[field]);
      if (c) return dir === 'DESC' ? -c : c;
    }
    return 0;
  });
}

function group(rows, opts) {
  const keyOf = (r, g) => {
    if (typeof g === 'string') return r[g];
    if (g && g.fn === 'DATE') return new Date(r[g.args[0].col]).toISOString().slice(0, 10);
    throw new Error('forumFake: unsupported group');
  };
  const buckets = new Map();
  for (const r of rows) {
    const k = opts.group.map((g) => keyOf(r, g)).join('|');
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(r);
  }
  const out = [];
  for (const members of buckets.values()) {
    const rec = {};
    opts.group.forEach((g) => { if (typeof g === 'string') rec[g] = members[0][g]; });
    for (const attr of opts.attributes || []) {
      if (!Array.isArray(attr)) { if (typeof attr === 'string') rec[attr] = members[0][attr]; continue; }
      const [fnObj, alias] = attr;
      if (fnObj.fn === 'COUNT') rec[alias] = members.length;
      else if (fnObj.fn === 'MAX') rec[alias] = members.map((m) => m[fnObj.args[0].col]).filter((v) => v != null).sort().pop() ?? null;
      else if (fnObj.fn === 'DATE') rec[alias] = keyOf(members[0], fnObj);
    }
    rec.get = (k) => rec[k];
    out.push(rec);
  }
  const first = (opts.order || [])[0];
  if (first && first[0] && first[0].val) out.sort((a, b) => (first[1] === 'DESC' ? -1 : 1) * cmp(a[first[0].val], b[first[0].val]));
  else if (first && first[0] && first[0].fn) out.sort((a, b) => cmp(a.day, b.day));
  return out;
}

function table(model, initial = []) {
  const t = { rows: [], model, calls: [] };
  const defaults = () => {
    const d = {};
    for (const [name, attr] of Object.entries(model.rawAttributes || {})) {
      const dv = attr.defaultValue;
      if (dv === undefined) continue;
      if (dv === DataTypes.UUIDV4 || (dv && dv.constructor && /UUIDV4/.test(dv.constructor.name))) d[name] = crypto.randomUUID();
      else if (dv === DataTypes.NOW || (dv && dv.constructor && /NOW/.test(dv.constructor.name))) d[name] = new Date();
      else d[name] = dv;
    }
    return d;
  };
  const wrap = (data) => {
    const row = { ...defaults(), ...data };
    if (!row.id) row.id = crypto.randomUUID();
    for (const name of Object.keys(model.rawAttributes || {})) if (!(name in row)) row[name] = null;
    Object.defineProperty(row, 'update', { enumerable: false, value: async (patch) => { Object.assign(row, patch); return row; } });
    Object.defineProperty(row, 'destroy', { enumerable: false, value: async () => { const i = t.rows.indexOf(row); if (i >= 0) t.rows.splice(i, 1); } });
    Object.defineProperty(row, 'toJSON', { enumerable: false, value: () => ({ ...row }) });
    Object.defineProperty(row, 'get', { enumerable: false, value: (k) => row[k] });
    return row;
  };
  // Reads return detached copies (like Sequelize instances); update / destroy act on the stored row.
  const snap = (r) => {
    if (!r) return r;
    const c = { ...r };
    Object.defineProperty(c, 'update', { enumerable: false, value: async (patch) => { Object.assign(r, patch); Object.assign(c, patch); return c; } });
    Object.defineProperty(c, 'destroy', { enumerable: false, value: () => r.destroy() });
    Object.defineProperty(c, 'toJSON', { enumerable: false, value: () => ({ ...c }) });
    Object.defineProperty(c, 'get', { enumerable: false, value: (k) => c[k] });
    return c;
  };
  t.add = (data) => { const r = wrap(data); t.rows.push(r); return r; };
  t.methods = {
    findOne: async (o = {}) => snap(sortRows(t.rows.filter((r) => matches(r, o.where)), o.order)[0] || null),
    findByPk: async (id) => snap(t.rows.find((r) => String(r.id) === String(id)) || null),
    findAll: async (o = {}) => {
      let rows = t.rows.filter((r) => matches(r, o.where));
      if (o.group) rows = group(rows, o);
      else rows = sortRows(rows, o.order).map(snap);
      return rows.slice(o.offset || 0, (o.offset || 0) + (o.limit || rows.length));
    },
    count: async (o = {}) => t.rows.filter((r) => matches(r, o.where)).length,
    create: async (data) => {
      t.calls.push(['create', data]);
      if (t.unique) for (const cols of t.unique) {
        if (t.rows.some((r) => cols.every((c) => String(r[c]) === String(data[c])))) {
          const e = new Error('Validation error'); e.name = 'SequelizeUniqueConstraintError'; throw e;
        }
      }
      return snap(t.add(data));
    },
    update: async (patch, o = {}) => {
      const hit = t.rows.filter((r) => matches(r, o.where));
      hit.forEach((r) => Object.assign(r, patch));
      return [hit.length];
    },
    destroy: async (o = {}) => {
      const hit = t.rows.filter((r) => matches(r, o.where));
      hit.forEach((r) => t.rows.splice(t.rows.indexOf(r), 1));
      return hit.length;
    },
    increment: async (field, o = {}) => {
      t.rows.filter((r) => matches(r, o.where)).forEach((r) => { r[field] = (Number(r[field]) || 0) + (o.by || 1); });
    },
  };
  t.install = (mock) => { for (const [n, fn] of Object.entries(t.methods)) mock.method(model, n, fn); return t; };
  initial.forEach(t.add);
  return t;
}

const UNIQUE = {
  ForumCommunityMember: [['community_id', 'user_id']],
  ForumVote: [['user_id', 'target_type', 'target_id']],
  ForumSavedPost: [['user_id', 'post_id']],
  ForumFollow: [['follower_id', 'followee_id']],
  ForumProfile: [['user_id'], ['handle']],
  ForumPost: [['slug']],
  ForumCommunity: [['slug'], ['name']],
  ForumTag: [['tag']],
};

/** Installs fakes for every forum model and the supporting ones; returns { T: { Name: table } }. */
function installForumDb(mock, db, extra = {}) {
  const names = ['ForumCommunity', 'ForumCommunityMember', 'ForumPost', 'ForumComment', 'ForumVote', 'ForumSavedPost', 'ForumFollow', 'ForumProfile', 'ForumTag',
    'User', 'Advisor', 'Notification', 'AuditLog', 'ContentReport', 'ModerationAction', 'Stock', 'UserSanction', 'PlatformSetting'];
  const T = {};
  for (const n of names) {
    T[n] = table(db[n]);
    if (UNIQUE[n]) T[n].unique = UNIQUE[n];
    T[n].install(mock);
  }
  hooks.inactive = () => new Set(T.User.rows.filter((u) => u.status && u.status !== 'active').map((u) => String(u.id)));
  // Auth looks users up through findByPk: serve them from the same table.
  mock.method(db.sequelize, 'transaction', async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } }));
  // The two raw SQL queries of the forum (window-function children, grouped discussions) are emulated here.
  mock.method(db.sequelize, 'query', async (sql, opts = {}) => {
    const r = opts.replacements || {};
    if (/ROW_NUMBER/.test(sql)) {
      const ids = r.ids.map(String);
      const order = /like_count DESC/.test(sql) ? [['like_count', 'DESC'], ['created_at', 'ASC'], ['id', 'ASC']] : /created_at DESC/.test(sql) ? [['created_at', 'DESC'], ['id', 'DESC']] : [['created_at', 'ASC'], ['id', 'ASC']];
      const rows = sortRows(T.ForumComment.rows.filter((c) => String(c.post_id) === String(r.post) && ids.includes(String(c.parent_id))), order);
      const seen = new Map();
      return rows.filter((c) => { const k = String(c.parent_id); seen.set(k, (seen.get(k) || 0) + 1); return seen.get(k) <= r.n; }).map((c) => ({ id: c.id }));
    }
    if (/GROUP BY post_id/.test(sql)) {
      const by = new Map();
      for (const c of T.ForumComment.rows.filter((x) => String(x.author_id) === String(r.uid) && x.status === 'published')) {
        const cur = by.get(c.post_id);
        if (!cur || new Date(c.created_at) > cur.last_at) by.set(c.post_id, { post_id: c.post_id, last_at: new Date(c.created_at) });
      }
      let rows = [...by.values()];
      if (r.at) rows = rows.filter((x) => x.last_at < r.at || (x.last_at.getTime() === r.at.getTime() && String(x.post_id) < String(r.pid)));
      rows.sort((a, b) => (b.last_at - a.last_at) || (String(b.post_id) < String(a.post_id) ? -1 : 1));
      return rows.slice(0, r.lim);
    }
    throw new Error(`forumFake: unexpected query ${sql.slice(0, 60)}`);
  });
  const qi = db.sequelize.getQueryInterface();
  mock.method(qi, 'describeTable', async () => ({}));
  Object.assign(T, extra);
  return T;
}

module.exports = { installForumDb, table, matches };
