/**
 * Server-rendered SEO for the public forum (plan section 7, "SEO").
 *
 * The SPA is a client-rendered app, so crawlers and link previews would see an
 * empty page. These handlers read the built index.html, inject the page's
 * title / description / canonical / Open Graph / Twitter / robots / JSON-LD
 * into <head>, and put a crawlable HTML rendition of the content INSIDE
 * <div id="root"> (ReactDOM.createRoot(...).render replaces it on mount).
 *
 * Only published, everyone-visibility posts in active communities by active
 * authors are rendered with content and `index,follow`. Everything else gets
 * the generic shell with `noindex` and HTTP 404, so private content never
 * appears in the HTML. Every piece of user text is HTML-escaped; JSON-LD has
 * `<`, `>` and `&` escaped so `</script>` can never close the block.
 */
const fs = require('fs');
const { AsyncLocalStorage } = require('async_hooks');
const path = require('path');
const { Op } = require('sequelize');
const db = require('../models');
const storage = require('./StorageService');
const Common = require('./ForumCommon');
const Posts = require('./ForumPostService');
const Communities = require('./ForumCommunityService');
const Users = require('./ForumUserService');
const Platform = require('./PlatformSettingsService');
const { excerptOf } = require('../utils/forumPaging');

const SITE = 'Protocall';
const SITEMAP_PAGE = 45000;
const DEFAULT_INDEX = path.resolve(__dirname, '..', '..', '..', 'dist', 'index.html');

// ---- escaping ------------------------------------------------------------------------
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const jsonLd = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const xmlEsc = esc;
// Absolute origin: PUBLIC_APP_URL, else the request's own protocol + host (protocol honours TRUST_PROXY).
// Without PUBLIC_APP_URL a spoofed Host header could set the canonical URL, so set it in production.
const requestScope = new AsyncLocalStorage();
let warnedNoOrigin = false;
const baseUrl = () => {
  const configured = String(process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');
  if (configured) return configured;
  if (!warnedNoOrigin) {
    warnedNoOrigin = true;
    console.warn('[ForumSeo] PUBLIC_APP_URL is not set: deriving absolute URLs from the request host. Set it in production.');
  }
  const store = requestScope.getStore();
  return store && store.origin ? store.origin : '';
};
const originIsConfigured = () => Boolean(String(process.env.PUBLIC_APP_URL || '').trim());
// Development only: derive the origin from the request, and only for localhost or a configured API host.
const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])$/i;
function requestOrigin(req) {
  if (!req || !req.get) return '';
  const host = String(req.get('host') || '');
  const hostname = host.replace(/:\d+$/, '');
  let allowed = LOCAL_HOST_RE.test(hostname) || /\.localhost$/i.test(hostname);
  try { if (process.env.PUBLIC_API_BASE_URL && new URL(process.env.PUBLIC_API_BASE_URL).host === host) allowed = true; } catch { /* ignore a malformed env value */ }
  return allowed ? `${req.protocol}://${host}` : '';
}
/** Runs fn with the request's origin available to abs(). */
const scope = (req, fn) => requestScope.run({ origin: originIsConfigured() ? '' : requestOrigin(req) }, fn);
const abs = (p) => (/^https?:\/\//i.test(p) ? p : `${baseUrl()}${p}`);

// ---- the SPA shell, cached by mtime ---------------------------------------------------
let shell = null; // { file, mtimeMs, html }

function readShell() {
  const file = process.env.SPA_INDEX_PATH || DEFAULT_INDEX;
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  if (!st.isFile()) return null;
  if (!shell || shell.file !== file || shell.mtimeMs !== st.mtimeMs) {
    shell = { file, mtimeMs: st.mtimeMs, html: fs.readFileSync(file, 'utf8') };
  }
  return shell.html;
}

/**
 * page: { status, title, description, canonical, robots, ogType, image, jsonld[], body (trusted HTML built with esc) }
 */
function renderHtml(html, page) {
  const title = esc(page.title);
  const desc = esc(page.description || '');
  const tags = [
    `<meta name="description" content="${desc}" />`,
    `<meta name="robots" content="${esc(page.robots)}" />`,
  ];
  if (page.canonical) tags.push(`<link rel="canonical" href="${esc(page.canonical)}" />`);
  tags.push(
    `<meta property="og:site_name" content="${SITE}" />`,
    `<meta property="og:type" content="${esc(page.ogType || 'website')}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${desc}" />`,
  );
  if (page.canonical) tags.push(`<meta property="og:url" content="${esc(page.canonical)}" />`);
  const image = page.image || abs('/og-forum.png');
  tags.push(
    `<meta property="og:image" content="${esc(image)}" />`,
    `<meta name="twitter:card" content="${page.image ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${desc}" />`,
    `<meta name="twitter:image" content="${esc(image)}" />`,
  );
  for (const ld of page.jsonld || []) tags.push(`<script type="application/ld+json">${jsonLd(ld)}</script>`);

  let out = html.replace(/<title>[\s\S]*?<\/title>/i, '');
  out = out.replace(/<meta\s+name=["']description["'][^>]*>/gi, '');
  const headTags = `<title>${title}</title>\n${tags.join('\n')}\n</head>`;
  out = out.replace(/<\/head>/i, () => headTags);
  const body = page.body ? `<div id="seo-content">${page.body}</div>` : '';
  const root = /<div id="root">\s*<\/div>/i;
  return root.test(out) ? out.replace(root, () => `<div id="root">${body}</div>`) : out;
}

const GENERIC = (over = {}) => ({
  status: 200, title: `${SITE} Forum`, description: 'Where India\'s investors think out loud. Opinions on stocks, markets and money, from the Protocall community.',
  canonical: null, robots: 'noindex,nofollow', ogType: 'website', jsonld: [], body: '', ...over,
});

// ---- html fragments --------------------------------------------------------------------
const link = (href, text) => `<a href="${esc(abs(href))}">${esc(text)}</a>`;
const authorName = (a) => (a ? a.display_name : 'Member');

function postList(items) {
  if (!items.length) return '';
  return `<ul>${items.map((p) => `<li>${link(p.url, p.title)} <span>by ${esc(authorName(p.author))} in ${esc(p.community.name)}</span><p>${esc(p.excerpt)}</p></li>`).join('')}</ul>`;
}

const breadcrumb = (items) => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: abs(url) })),
});

const itemList = (items) => ({
  '@type': 'ItemList',
  itemListElement: items.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: abs(p.url), name: p.title })),
});

// ---- public checks ---------------------------------------------------------------------
async function authorIsActive(userId) {
  const u = await db.User.findByPk(userId);
  return Boolean(u && (!u.status || u.status === 'active'));
}

// ---- pages -----------------------------------------------------------------------------
const FEEDS = {
  '/forum': { sort: 'hot', title: `${SITE} Forum: investor opinions and discussions`, h1: 'Protocall Forum' },
  '/forum/trending': { sort: 'hot', title: `Trending investor opinions | ${SITE} Forum`, h1: 'Trending opinions' },
  '/forum/new': { sort: 'new', title: `Latest investor opinions | ${SITE} Forum`, h1: 'Latest opinions' },
  '/forum/top': { sort: 'top', t: 'week', title: `Top investor opinions this week | ${SITE} Forum`, h1: 'Top opinions this week' },
};

async function feedPage(pathname) {
  const f = FEEDS[pathname];
  const { items } = await Posts.listFeed(null, { sort: f.sort, t: f.t, limit: '15' });
  const canonical = abs(pathname);
  return GENERIC({
    title: f.title, canonical, robots: 'index,follow,max-image-preview:large',
    description: 'Opinions on Indian and global markets, stocks, IPOs and personal finance from the Protocall investor community. User-generated, not investment advice.',
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'CollectionPage', name: f.h1, url: canonical, isPartOf: { '@type': 'WebSite', name: SITE, url: abs('/') }, mainEntity: itemList(items) },
      breadcrumb([['Forum', '/forum']].concat(pathname === '/forum' ? [] : [[f.h1, pathname]])),
    ],
    body: `<h1>${esc(f.h1)}</h1>${postList(items)}<p>${link('/forum/communities', 'Browse communities')}</p>`,
  });
}

async function communitiesPage() {
  const { items } = await Communities.list(null, { sort: 'popular', limit: '50' });
  const canonical = abs('/forum/communities');
  return GENERIC({
    title: `Investing communities | ${SITE} Forum`, canonical, robots: 'index,follow',
    description: 'Join investing communities on Protocall: Indian market, US market, technical analysis, IPOs, options, commodities and more.',
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Communities', url: canonical, mainEntity: { '@type': 'ItemList', itemListElement: items.map((c, i) => ({ '@type': 'ListItem', position: i + 1, url: abs(`/forum/community/${c.slug}`), name: c.name })) } },
      breadcrumb([['Forum', '/forum'], ['Communities', '/forum/communities']]),
    ],
    body: `<h1>Communities</h1><ul>${items.map((c) => `<li>${link(`/forum/community/${c.slug}`, c.name)}<p>${esc(c.description)}</p></li>`).join('')}</ul>`,
  });
}

async function communityPage(slug) {
  let c;
  try { c = await Communities.detail(null, slug); } catch (e) { if (e.status === 404) return GENERIC({ status: 404 }); throw e; }
  const { items } = await Posts.listFeed(null, { community: slug, sort: 'hot', limit: '15' });
  const canonical = abs(`/forum/community/${c.slug}`);
  const description = excerptOf(c.description || `Discussions in ${c.name} on ${SITE}.`, 160);
  return GENERIC({
    title: `${c.name} community | ${SITE} Forum`, description, canonical, robots: 'index,follow',
    image: c.banner_url ? abs(c.banner_url) : (c.icon_url ? abs(c.icon_url) : null),
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'CollectionPage', name: c.name, description, url: canonical, isPartOf: { '@type': 'WebSite', name: SITE, url: abs('/') }, mainEntity: itemList(items) },
      breadcrumb([['Forum', '/forum'], ['Communities', '/forum/communities'], [c.name, `/forum/community/${c.slug}`]]),
    ],
    body: `<h1>${esc(c.name)}</h1><p>${esc(c.description)}</p><p>${c.member_count} members, ${c.post_count} posts</p>${postList(items)}`,
  });
}

async function userPage(handle) {
  let profile;
  try { profile = await Users.getProfile(null, handle); } catch (e) { if (e.status === 404) return GENERIC({ status: 404 }); throw e; }
  const prow = await Users.profileByHandle(handle);
  if (!(await authorIsActive(prow.user_id))) return GENERIC({ status: 404 });
  const { items } = await Posts.listByAuthor(null, prow.user_id, { limit: '15' });
  const a = profile.author;
  const canonical = abs(`/forum/u/${a.handle}`);
  const description = excerptOf(profile.bio || `${a.display_name} on ${SITE} Forum: ${profile.counts.posts} opinions.`, 160);
  return GENERIC({
    status: 200, title: `${a.display_name} (@${a.handle}) | ${SITE} Forum`, description, canonical,
    robots: items.length ? 'index,follow' : 'noindex,follow', ogType: 'profile', image: a.avatar_url ? abs(a.avatar_url) : null,
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'ProfilePage', url: canonical, dateCreated: profile.joined_at, mainEntity: { '@type': 'Person', name: a.display_name, alternateName: `@${a.handle}`, url: canonical, description: profile.bio || undefined, ...(a.avatar_url ? { image: abs(a.avatar_url) } : {}) } },
      breadcrumb([['Forum', '/forum'], [a.display_name, `/forum/u/${a.handle}`]]),
    ],
    body: `<h1>${esc(a.display_name)}</h1><p>@${esc(a.handle)} - ${esc(a.role_label)}</p><p>${esc(profile.bio)}</p>${postList(items)}`,
  });
}

async function postPage(slug) {
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) return GENERIC({ status: 404 });
  const row = await db.ForumPost.findOne({ where: { slug } });
  if (!row || row.status !== 'published' || row.visibility !== 'everyone') return GENERIC({ status: 404 });
  const community = await db.ForumCommunity.findByPk(row.community_id);
  if (!community || community.status !== 'active' || !(await authorIsActive(row.author_id))) return GENERIC({ status: 404 });

  const post = await require('./ForumShapes').postDetail(row, null);
  let top = await db.ForumComment.findAll({ where: { post_id: row.id, parent_id: null, status: 'published' }, order: [['like_count', 'DESC'], ['id', 'DESC']], limit: 5 });
  const gone = await Common.inactiveAmong(top.map((c) => c.author_id));
  top = top.filter((c) => !gone.has(String(c.author_id)));
  const authors = await Common.loadAuthors(top.map((c) => c.author_id));
  const image = post.attachments.find((a) => a.kind === 'image');
  const canonical = abs(post.url);
  const description = excerptOf(post.body, 160);
  const author = post.author;
  const ld = {
    '@context': 'https://schema.org', '@type': 'DiscussionForumPosting', '@id': canonical, url: canonical,
    headline: post.title.slice(0, 110), text: excerptOf(post.body, 500),
    author: { '@type': 'Person', name: author.display_name, url: abs(`/forum/u/${author.handle}`) },
    datePublished: post.created_at, dateModified: post.edited_at || post.created_at,
    commentCount: post.comment_count,
    interactionStatistic: [
      { '@type': 'InteractionCounter', interactionType: 'https://schema.org/LikeAction', userInteractionCount: post.upvotes },
      { '@type': 'InteractionCounter', interactionType: 'https://schema.org/CommentAction', userInteractionCount: post.comment_count },
    ],
    isPartOf: { '@type': 'CollectionPage', name: community.name, url: abs(`/forum/community/${community.slug}`) },
    ...(image ? { image: abs(image.url) } : {}),
  };
  const comments = top.map((c) => `<li><strong>${esc((authors.get(String(c.author_id)) || {}).display_name || 'Member')}</strong>: ${esc(c.body)}</li>`).join('');
  const related = await Posts.listFeed(null, { community: community.slug, sort: 'hot', limit: '6' });
  return GENERIC({
    title: `${post.title.slice(0, 80)} | ${SITE} Forum`, description, canonical, robots: 'index,follow,max-image-preview:large',
    ogType: 'article', image: image ? abs(image.url) : null,
    jsonld: [ld, breadcrumb([['Forum', '/forum'], [community.name, `/forum/community/${community.slug}`], [post.title.slice(0, 80), post.url]])],
    body: `<article><h1>${esc(post.title)}</h1><p>by ${link(`/forum/u/${author.handle}`, author.display_name)} in ${link(`/forum/community/${community.slug}`, community.name)}</p><div style="white-space:pre-wrap">${esc(post.body)}</div>${comments ? `<h2>Top comments</h2><ul>${comments}</ul>` : ''}</article>${postList(related.items.filter((p) => p.id !== post.id))}`,
  });
}

/** Resolves a /forum URL to a page description; unknown member-only paths get the generic noindex shell. */
async function pageFor(pathname) {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (FEEDS[p]) return feedPage(p);
  if (p === '/forum/communities') return communitiesPage();
  let m = /^\/forum\/community\/([^/]+)$/.exec(p);
  if (m) return communityPage(m[1]);
  m = /^\/forum\/post\/([^/]+)$/.exec(p);
  if (m) return postPage(m[1]);
  m = /^\/forum\/u\/([^/]+)$/.exec(p);
  if (m) return userPage(m[1].toLowerCase());
  return GENERIC();
}

async function maintenanceOn() {
  try { return (await Platform.getValue('maintenance_mode')) === true; } catch { return false; }
}

/** Express handler for the /forum pages. */
async function handlePage(req, res) {
  return scope(req, () => renderPage(req, res));
}

async function renderPage(req, res) {
  const html = readShell();
  if (!html) return res.status(503).type('text/plain').send('The site is being updated. Please try again shortly.');
  let page;
  try {
    if (await maintenanceOn()) page = GENERIC();
    else if (!(await Common.schemaReady())) { page = GENERIC({ status: 503 }); res.set('Retry-After', '600'); } else page = await pageFor(req.path);
  } catch (e) {
    console.error('[ForumSeo] page failed:', e.message);
    page = GENERIC({ status: 500 });
  }
  res.status(page.status);
  res.set('Cache-Control', page.status === 200 ? 'public, max-age=60' : 'no-store');
  if (page.robots.startsWith('noindex')) res.set('X-Robots-Tag', 'noindex');
  return res.type('html').send(renderHtml(html, page));
}

// ---- sitemaps --------------------------------------------------------------------------
const SITEMAP_TTL = 10 * 60 * 1000;
const sitemapCache = new Map();
async function cached(rawKey, build) {
  const key = `${baseUrl()}|${rawKey}`;
  // A request-derived origin (development) is never cached: the Host header is attacker-controlled.
  const cacheable = originIsConfigured();
  const hit = cacheable ? sitemapCache.get(key) : null;
  if (hit && Date.now() - hit.at < SITEMAP_TTL) return hit.xml;
  const xml = await build();
  if (xml !== null && cacheable) sitemapCache.set(key, { at: Date.now(), xml });
  return xml;
}

const urlset = (entries) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.map(([loc, lastmod]) => `  <url><loc>${xmlEsc(abs(loc))}</loc>${lastmod ? `<lastmod>${new Date(lastmod).toISOString()}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`;
const iso = (d) => (d ? new Date(d).toISOString() : null);

async function publicPostWhere() {
  return { [Op.and]: [...(await Common.feedVisibility(null)), { visibility: 'everyone' }] };
}

async function sitemapIndex() {
  return cached('index', async () => {
    const total = await db.ForumPost.count({ where: await publicPostWhere() });
    const pages = Math.max(1, Math.ceil(total / SITEMAP_PAGE));
    const locs = ['/sitemaps/static.xml', '/sitemaps/forum-communities.xml', '/sitemaps/forum-users.xml'];
    for (let i = 1; i <= pages; i += 1) locs.push(`/sitemaps/forum-posts-${i}.xml`);
    return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${locs.map((l) => `  <sitemap><loc>${xmlEsc(abs(l))}</loc></sitemap>`).join('\n')}\n</sitemapindex>\n`;
  });
}

async function sitemapPosts(n) {
  return cached(`posts-${n}`, async () => {
    // a page past the last one is a 404, not an empty sitemap
    const total = await db.ForumPost.count({ where: await publicPostWhere() });
    if (n > Math.max(1, Math.ceil(total / SITEMAP_PAGE))) return null;
    const rows = await db.ForumPost.findAll({
      attributes: ['slug', 'edited_at', 'published_at'], where: await publicPostWhere(),
      order: [['published_at', 'ASC'], ['id', 'ASC']], limit: SITEMAP_PAGE, offset: (n - 1) * SITEMAP_PAGE,
    });
    return urlset(rows.map((r) => [`/forum/post/${r.slug}`, r.edited_at || r.published_at]));
  });
}

async function sitemapCommunities() {
  return cached('communities', async () => {
    const rows = await db.ForumCommunity.findAll({ where: { status: 'active' }, order: [['created_at', 'ASC'], ['id', 'ASC']], limit: SITEMAP_PAGE });
    return urlset(rows.map((c) => [`/forum/community/${c.slug}`, c.updated_at]));
  });
}

async function sitemapUsers() {
  return cached('users', async () => {
    const groups = await db.ForumPost.findAll({
      attributes: ['author_id', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'post_count']],
      where: await publicPostWhere(), group: ['author_id'], limit: SITEMAP_PAGE,
    });
    const ids = groups.map((g) => String(typeof g.get === 'function' ? g.get('author_id') : g.author_id));
    if (!ids.length) return urlset([]);
    const [profiles, users] = await Promise.all([
      db.ForumProfile.findAll({ where: { user_id: { [Op.in]: ids } } }),
      db.User.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'status'] }),
    ]);
    const active = new Set(users.filter((u) => !u.status || u.status === 'active').map((u) => String(u.id)));
    return urlset(profiles.filter((p) => active.has(String(p.user_id))).map((p) => [`/forum/u/${p.handle}`, p.updated_at]));
  });
}

const sitemapStatic = async () => cached('static', async () => urlset(['/', '/blogs', '/terms', '/privacy', '/forum', '/forum/communities'].map((u) => [u, null])));

const robotsTxt = () => [
  'User-agent: *',
  'Allow: /',
  'Allow: /forum',
  'Disallow: /api/',
  'Disallow: /Dashboard',
  'Disallow: /SuperAdmin',
  'Disallow: /forum/submit',
  'Disallow: /forum/saved',
  'Disallow: /forum/mine',
  'Disallow: /forum/following',
  'Disallow: /forum/discussions',
  'Disallow: /forum/search',
  '',
  `Sitemap: ${abs('/sitemap.xml')}`,
  '',
].join('\n');

module.exports = {
  handlePage, scope, pageFor, renderHtml, readShell, esc, jsonLd,
  sitemapIndex, sitemapPosts, sitemapCommunities, sitemapUsers, sitemapStatic, robotsTxt,
  SITEMAP_PAGE,
  _reset: () => { shell = null; sitemapCache.clear(); warnedNoOrigin = false; },
};
