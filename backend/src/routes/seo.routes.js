/**
 * Crawler-facing routes served by Node, outside /api: server-rendered /forum
 * pages (see ForumSeoService), sitemaps and robots.txt. The production web
 * server must route these paths to Node (docs/deployment/forum-seo.md).
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const Seo = require('../services/ForumSeoService');
const Common = require('../services/ForumCommon');

const router = express.Router();
const limit = rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false, message: 'Too many requests' });

const xml = (fn) => async (req, res) => {
  try {
    if (!(await Common.schemaReady())) return res.status(503).type('text/plain').set('Retry-After', '600').send('Temporarily unavailable');
    const body = await Seo.scope(req, () => fn(req));
    if (body === null) return res.status(404).type('text/plain').send('Not found');
    res.set('Cache-Control', 'public, max-age=600');
    return res.type('application/xml').send(body);
  } catch (e) {
    console.error('[seo.routes.js] sitemap failed:', e.message);
    return res.status(500).type('text/plain').send('Internal server error');
  }
};

router.get('/robots.txt', limit, (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('text/plain').send(Seo.scope(req, () => Seo.robotsTxt()));
});
router.get('/sitemap.xml', limit, xml(() => Seo.sitemapIndex()));
router.get('/sitemaps/static.xml', limit, xml(() => Seo.sitemapStatic()));
router.get('/sitemaps/forum-communities.xml', limit, xml(() => Seo.sitemapCommunities()));
router.get('/sitemaps/forum-users.xml', limit, xml(() => Seo.sitemapUsers()));
router.get(/^\/sitemaps\/forum-posts-(\d{1,4})\.xml$/, limit, xml((req) => {
  const n = Number(req.params[0]);
  return n >= 1 ? Seo.sitemapPosts(n) : null;
}));

// Every /forum URL gets the SPA shell; public pages are rendered, the rest are noindex.
router.get(/^\/forum(\/.*)?$/, limit, Seo.handlePage);

module.exports = router;
