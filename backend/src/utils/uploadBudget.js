/**
 * Per-account upload budgets counted in FILES (a multi-file upload costs N).
 * In-memory, fixed window; entries expire with their window. A budget is checked
 * before the upload is parsed (reject early when already exhausted) and charged
 * after it, when the number of files is known.
 */
const WINDOW_MS = 60 * 60 * 1000;
const FORUM_MAX = 30; // files an hour in the forum folder
const GLOBAL_MAX = 200; // files an hour overall (generous: KYC, certificates, chat attachments ...)

const buckets = new Map(); // key -> { count, resetAt }

function live(key) {
  const b = buckets.get(key);
  if (b && b.resetAt > Date.now()) return b;
  if (b) buckets.delete(key);
  if (buckets.size > 50000) for (const [k, v] of buckets) if (v.resetAt <= Date.now()) buckets.delete(k);
  return null;
}

const used = (key) => (live(key) ? live(key).count : 0);

function charge(key, n) {
  const b = live(key) || { count: 0, resetAt: Date.now() + WINDOW_MS };
  b.count += n;
  buckets.set(key, b);
  return b.count;
}

/** Keys and limits that apply to this upload. */
const budgetsFor = (userId, isForum) => [
  ...(isForum ? [{ key: `forum:${userId}`, max: FORUM_MAX }] : []),
  { key: `all:${userId}`, max: GLOBAL_MAX },
];

/** True when any applicable budget is already used up. */
const exhausted = (userId, isForum) => budgetsFor(userId, isForum).some((b) => used(b.key) >= b.max);

/** Charges `n` files; returns false (and refunds) when that would exceed a budget. */
function spend(userId, isForum, n) {
  const list = budgetsFor(userId, isForum);
  for (const b of list) charge(b.key, n);
  if (list.some((b) => used(b.key) > b.max)) {
    for (const b of list) charge(b.key, -n);
    return false;
  }
  return true;
}

module.exports = { exhausted, spend, used, FORUM_MAX, GLOBAL_MAX, _reset: () => buckets.clear(), _charge: charge };
