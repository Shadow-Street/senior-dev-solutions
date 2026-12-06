/**
 * Value for app.set('trust proxy', ...) from the TRUST_PROXY environment variable.
 *   unset / "" / "false" -> false (default: req.ip is the direct peer)
 *   "true"               -> true (trust every hop; only behind a proxy you control)
 *   "1", "2" ...         -> number of trusted hops (nginx in front of Node: 1)
 *   anything else        -> passed through (e.g. "loopback", "uniquelocal", "10.0.0.0/8")
 */
function parseTrustProxy(value) {
  if (value === undefined || value === null) return false;
  const v = String(value).trim();
  if (v === '' || v.toLowerCase() === 'false') return false;
  if (v.toLowerCase() === 'true') return true;
  if (/^\d{1,2}$/.test(v)) return Number(v);
  return v;
}

module.exports = { parseTrustProxy };
