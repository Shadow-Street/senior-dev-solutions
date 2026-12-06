/**
 * Optional authentication for the public forum reads.
 *
 * middleware/auth.optionalAuthenticate treats an EXPIRED access token as
 * "anonymous", so a signed-in member whose 15-minute token ran out silently
 * looked like a guest and the client never refreshed. Here an expired token is
 * answered with the same 401 the strict `authenticate` gives, which makes the
 * client refresh and replay the request. A malformed or otherwise invalid token
 * is still treated as a guest (it must neither grant access nor break a public
 * page). optionalAuthenticate itself is unchanged.
 */
const jwt = require('jsonwebtoken');
const { optionalAuthenticate } = require('./auth');

function forumOptionalAuth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '') || req.cookies?.accessToken;
  if (token) {
    try {
      jwt.verify(token, process.env.JWT_SECRET);
    } catch (e) {
      // Only an Authorization header can be refreshed and replayed by the client; a stale cookie alone is a guest.
      if (e && e.name === 'TokenExpiredError' && req.headers.authorization) return res.status(401).json({ error: 'Invalid or expired token' });
      // anything else: treat as a guest (optionalAuthenticate below ignores it too)
    }
  }
  return optionalAuthenticate(req, res, next);
}

module.exports = { forumOptionalAuth };
