const { test, describe, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { app, db, USERS } = require('./helpers');
const { installForumDb } = require('./forumFake');
const Common = require('../src/services/ForumCommon');
const Platform = require('../src/services/PlatformSettingsService');
const Seo = require('../src/services/ForumSeoService');

const BASE = 'https://app.example.test';
const SHELL = '<!doctype html><html><head><meta charset="UTF-8" /><title>Protocall</title></head><body><div id="root"></div><script type="module" src="/src/main.js"></script></body></html>';
const EVIL = '</script><script>alert(1)</script> "quoted" & <b>bold</b>';

let T;
let dir;
const uid = () => crypto.randomUUID();
const get = (p) => request(app).get(p);
const community = (slug = 'indian-market') => T.ForumCommunity.rows.find((c) => c.slug === slug);
let n = 0;
function author(over = {}) {
  const id = uid();
  T.User.add({ id, name: 'Asha', display_name: 'Asha <Rao>', status: 'active', app_role: 'user', role: 'user', ...over });
  const handle = `asha_${(n += 1)}`;
  T.ForumProfile.add({ user_id: id, handle, bio: 'Bio "text" <i>x</i>', created_at: new Date('2025-01-01') });
  return { id, handle };
}
function post(a, over = {}) {
  n += 1;
  return T.ForumPost.add({
    slug: `post-${n}-abc123`, community_id: community().id, author_id: a.id, title: 'Plain title', body: 'Body text line one.\nSecond line.',
    status: 'published', visibility: 'everyone', score: 3, upvotes: 4, downvotes: 1, comment_count: 2, tags: [], links: [], attachments: [],
    published_at: new Date('2026-05-01T10:00:00Z'), ...over,
  });
}
const ld = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const meta = (html, attr, name) => { const m = html.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`)); return m && m[1]; };

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-'));
  fs.writeFileSync(path.join(dir, 'index.html'), SHELL);
  process.env.SPA_INDEX_PATH = path.join(dir, 'index.html');
  Common._reset(); Platform.__reset(); Seo._reset();
  T = installForumDb(mock, db);
  for (const u of Object.values(USERS)) T.User.add({ ...u, name: 'x' });
  await Common.ensureOfficialCommunities();
});
afterEach(() => { mock.restoreAll(); delete process.env.SPA_INDEX_PATH; fs.rmSync(dir, { recursive: true, force: true }); });

describe('/forum post pages', () => {
  test('a public post: title, description, canonical, Open Graph, Twitter, robots, JSON-LD, crawlable body inside #root', async () => {
    const a = author();
    const p = post(a, { title: EVIL, body: `${EVIL}\nSecond paragraph`, upvotes: 7, comment_count: 1, edited_at: new Date('2026-05-02T00:00:00Z') });
    T.ForumComment.add({ post_id: p.id, parent_id: null, author_id: a.id, body: `comment ${EVIL}`, status: 'published', like_count: 2, depth: 0, created_at: new Date() });
    const res = await get(`/forum/post/${p.slug}`);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /html/);
    assert.equal(res.headers['cache-control'], 'public, max-age=60');
    const html = res.text;
    // nothing raw from user content can break out
    assert.equal(html.includes('<script>alert(1)'), false);
    assert.equal(html.includes('</script><script>'), false);
    assert.equal(html.includes('<b>bold</b>'), false);
    assert.match(html, /<title>&lt;\/script&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt; &quot;quoted&quot; &amp; &lt;b&gt;bold&lt;\/b&gt; \| Protocall Forum<\/title>/);
    assert.equal(html.match(/<title>/g).length, 1);
    assert.ok(meta(html, 'name', 'description').startsWith('&lt;/script&gt;'));
    assert.equal(meta(html, 'name', 'robots'), 'index,follow,max-image-preview:large');
    assert.match(html, new RegExp(`<link rel="canonical" href="${BASE}/forum/post/${p.slug}" />`));
    assert.equal(meta(html, 'property', 'og:type'), 'article');
    assert.equal(meta(html, 'property', 'og:url'), `${BASE}/forum/post/${p.slug}`);
    assert.equal(meta(html, 'property', 'og:site_name'), 'Protocall');
    assert.equal(meta(html, 'property', 'og:image'), `${BASE}/og-forum.png`);
    assert.equal(meta(html, 'name', 'twitter:card'), 'summary');
    // body replaces #root on mount
    assert.match(html, /<div id="root"><div id="seo-content"><article><h1>&lt;\/script&gt;/);
    assert.ok(html.includes('Second paragraph'));
    assert.ok(html.includes('Top comments'));
    assert.ok(html.indexOf('seo-content') < html.indexOf('/src/main.js'));
    // JSON-LD parses and carries the data
    const blocks = ld(html);
    const posting = blocks.find((b) => b['@type'] === 'DiscussionForumPosting');
    assert.equal(posting.headline, EVIL.slice(0, 110));
    assert.equal(posting.url, `${BASE}/forum/post/${p.slug}`);
    assert.equal(posting.datePublished, '2026-05-01T10:00:00.000Z');
    assert.equal(posting.dateModified, '2026-05-02T00:00:00.000Z');
    assert.equal(posting.commentCount, 1);
    assert.deepEqual(posting.interactionStatistic.map((i) => i.userInteractionCount), [7, 1]);
    assert.equal(posting.author.name, 'Asha <Rao>');
    assert.equal(posting.isPartOf.name, 'Indian Market');
    assert.equal(blocks.find((b) => b['@type'] === 'BreadcrumbList').itemListElement.length, 3);
    assert.equal(/<script type="application\/ld\+json">[^]*?[<>]/.test(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[0].slice(40, -9)), false, 'no raw < or > inside JSON-LD');
  });

  test('the first public image becomes og:image with a large Twitter card; private documents never appear', async () => {
    const a = author();
    const p = post(a, { attachments: [
      { key: `private/${a.id}/forum/x-secret.pdf`, name: 'secret.pdf', mimetype: 'application/pdf', kind: 'document' },
      { key: 'public/forum/aaaa-chart.png', name: 'chart.png', mimetype: 'image/png', kind: 'image' },
    ] });
    const html = (await get(`/forum/post/${p.slug}`)).text;
    assert.match(meta(html, 'property', 'og:image'), /\/files\/view\/public\/forum\/aaaa-chart\.png$/);
    assert.match(meta(html, 'property', 'og:image'), /^https?:\/\/|^\/api/);
    assert.equal(meta(html, 'name', 'twitter:card'), 'summary_large_image');
    assert.equal(html.includes('secret.pdf'), false);
    assert.equal(html.includes('private/'), false);
  });

  test('anything not public is a 404 noindex shell without the content', async () => {
    const a = author();
    const banned = author({ status: 'banned' });
    const suspended = post(a, { title: 'Hidden in suspended community' });
    const cases = {
      followers: post(a, { visibility: 'followers', title: 'Followers secret' }),
      removed: post(a, { status: 'removed', title: 'Removed secret' }),
      draft: post(a, { status: 'draft', title: 'Draft secret' }),
      pending: post(a, { status: 'pending', title: 'Pending secret' }),
      deleted: post(a, { status: 'deleted', title: 'Deleted secret' }),
      bannedAuthor: post(banned, { title: 'Banned author secret' }),
    };
    suspended.community_id = community('commodities').id;
    community('commodities').status = 'suspended';
    cases.suspendedCommunity = suspended;
    for (const [name, p] of Object.entries(cases)) {
      const res = await get(`/forum/post/${p.slug}`);
      assert.equal(res.status, 404, name);
      assert.equal(meta(res.text, 'name', 'robots'), 'noindex,nofollow', name);
      assert.equal(res.headers['x-robots-tag'], 'noindex', name);
      assert.equal(res.headers['cache-control'], 'no-store', name);
      assert.equal(res.text.includes('secret'), false, `${name} must not leak`);
      assert.equal(res.text.includes(p.title), false, name);
      assert.equal(res.text.includes('<link rel="canonical"'), false, name);
      assert.ok(res.text.includes('<div id="root">'), 'the SPA shell is kept');
    }
    assert.equal((await get('/forum/post/does-not-exist-123')).status, 404);
    assert.equal((await get('/forum/post/BAD%20SLUG')).status, 404);
  });
});

describe('/forum other pages', () => {
  test('feed pages list public posts only, as a CollectionPage', async () => {
    const a = author();
    post(a, { title: 'Public one', published_at: new Date() });
    post(a, { title: 'Followers one', visibility: 'followers', published_at: new Date() });
    for (const p of ['/forum', '/forum/trending', '/forum/new', '/forum/top']) {
      const res = await get(p);
      assert.equal(res.status, 200, p);
      assert.ok(res.text.includes('Public one'), p);
      assert.equal(res.text.includes('Followers one'), false, p);
      assert.equal(meta(res.text, 'name', 'robots').startsWith('index,follow'), true);
      assert.ok(ld(res.text).some((b) => b['@type'] === 'CollectionPage'));
    }
    assert.match((await get('/forum/new')).text, new RegExp(`<link rel="canonical" href="${BASE}/forum/new" />`));
  });

  test('community and communities pages; unknown or suspended community is 404 noindex', async () => {
    const a = author();
    post(a, { title: 'In Indian Market' });
    const res = await get('/forum/community/indian-market');
    assert.equal(res.status, 200);
    assert.ok(res.text.includes('Indian Market'));
    assert.ok(res.text.includes('In Indian Market'));
    assert.ok(ld(res.text).some((b) => b['@type'] === 'CollectionPage' && b.name === 'Indian Market'));
    assert.match(res.text, new RegExp(`<link rel="canonical" href="${BASE}/forum/community/indian-market" />`));
    const list = await get('/forum/communities');
    assert.equal(list.status, 200);
    assert.ok(list.text.includes('Technical Analysis'));
    assert.equal((await get('/forum/community/nope-nope')).status, 404);
    community('commodities').status = 'suspended';
    const sus = await get('/forum/community/commodities');
    assert.equal(sus.status, 404);
    assert.equal(meta(sus.text, 'name', 'robots'), 'noindex,nofollow');
  });

  test('profile page: ProfilePage JSON-LD, escaped bio, unknown or banned user 404', async () => {
    const a = author();
    post(a, { title: 'By Asha' });
    const res = await get(`/forum/u/${a.handle}`);
    assert.equal(res.status, 200);
    assert.ok(res.text.includes('By Asha'));
    assert.equal(res.text.includes('<i>x</i>'), false);
    assert.ok(ld(res.text).some((b) => b['@type'] === 'ProfilePage' && b.mainEntity.alternateName === `@${a.handle}`));
    assert.equal(meta(res.text, 'name', 'robots'), 'index,follow');
    const empty = author();
    assert.equal(meta((await get(`/forum/u/${empty.handle}`)).text, 'name', 'robots'), 'noindex,follow', 'no public posts yet');
    assert.equal((await get('/forum/u/ghost_user')).status, 404);
    const bad = author({ status: 'banned' });
    assert.equal((await get(`/forum/u/${bad.handle}`)).status, 404);
  });

  test('member-only and unknown /forum paths get the noindex shell (200) with no content', async () => {
    const a = author();
    post(a, { title: 'Public one' });
    for (const p of ['/forum/submit', '/forum/saved', '/forum/search', '/forum/mine', '/forum/whatever']) {
      const res = await get(p);
      assert.equal(res.status, 200, p);
      assert.equal(meta(res.text, 'name', 'robots'), 'noindex,nofollow');
      assert.equal(res.text.includes('Public one'), false);
    }
  });

  test('maintenance mode still serves the shell, noindex, without content', async () => {
    const a = author();
    const p = post(a, { title: 'Public one' });
    T.PlatformSetting.add({ key: 'maintenance_mode', value: 'true' });
    Platform.invalidate();
    const res = await get(`/forum/post/${p.slug}`);
    assert.equal(res.status, 200);
    assert.equal(meta(res.text, 'name', 'robots'), 'noindex,nofollow');
    assert.equal(res.text.includes('Public one'), false);
  });

  test('missing dist/index.html is a plain 503; missing forum tables a 503 shell', async () => {
    process.env.SPA_INDEX_PATH = path.join(dir, 'nope.html');
    const res = await get('/forum');
    assert.equal(res.status, 503);
    assert.match(res.headers['content-type'], /text\/plain/);
    process.env.SPA_INDEX_PATH = path.join(dir, 'index.html');
    mock.method(db.sequelize.getQueryInterface(), 'describeTable', async () => { throw new Error("Table 'forum_posts' doesn't exist"); });
    Common._reset();
    const res2 = await get('/forum');
    assert.equal(res2.status, 503);
    assert.equal(res2.headers['retry-after'], '600');
    assert.equal((await get('/sitemap.xml')).status, 503);
  });

  test('the shell is re-read when index.html changes', async () => {
    assert.ok((await get('/forum/submit')).text.includes('src/main.js'));
    const file = path.join(dir, 'index.html');
    fs.writeFileSync(file, SHELL.replace('main.js', 'main-v2.js'));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.ok((await get('/forum/submit')).text.includes('main-v2.js'));
  });
});

describe('sitemaps and robots.txt', () => {
  test('robots.txt allows /forum, blocks private paths, points at the sitemap', async () => {
    const res = await get('/robots.txt');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/plain/);
    for (const line of ['Allow: /forum', 'Disallow: /api/', 'Disallow: /Dashboard', 'Disallow: /SuperAdmin', 'Disallow: /forum/submit', 'Disallow: /forum/saved', 'Disallow: /forum/mine', 'Disallow: /forum/following', 'Disallow: /forum/discussions', 'Disallow: /forum/search', `Sitemap: ${BASE}/sitemap.xml`]) {
      assert.ok(res.text.split('\n').includes(line), line);
    }
  });

  test('index lists the child sitemaps and pages posts at 45,000 URLs', async () => {
    const a = author();
    post(a);
    let res = await get('/sitemap.xml');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /xml/);
    assert.equal(res.headers['cache-control'], 'public, max-age=600');
    const locs = (x) => [...x.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    assert.deepEqual(locs(res.text), ['static.xml', 'forum-communities.xml', 'forum-users.xml', 'forum-posts-1.xml'].map((f) => `${BASE}/sitemaps/${f}`));
    Seo._reset();
    mock.method(db.ForumPost, 'count', async () => 90001);
    res = await get('/sitemap.xml');
    assert.deepEqual(locs(res.text).filter((l) => l.includes('forum-posts')), [1, 2, 3].map((i) => `${BASE}/sitemaps/forum-posts-${i}.xml`));
    assert.equal(Seo.SITEMAP_PAGE, 45000);
    assert.equal((await get('/sitemaps/forum-posts-0.xml')).status, 404);
    assert.equal((await get('/sitemaps/forum-posts-abc.xml')).status, 404);
  });

  test('post sitemap: only public URLs, lastmod = edited_at || published_at', async () => {
    const a = author();
    const edited = post(a, { edited_at: new Date('2026-06-01T00:00:00Z') });
    const plain = post(a);
    const hidden = [post(a, { visibility: 'followers' }), post(a, { status: 'removed' }), post(a, { status: 'draft' }), post(a, { status: 'pending' })];
    const res = await get('/sitemaps/forum-posts-1.xml');
    assert.equal(res.status, 200);
    assert.match(res.text, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
    const urls = [...res.text.matchAll(/<loc>([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(urls, [
      [`${BASE}/forum/post/${edited.slug}`, '2026-06-01T00:00:00.000Z'],
      [`${BASE}/forum/post/${plain.slug}`, '2026-05-01T10:00:00.000Z'],
    ].sort((x, y) => urls.findIndex((u) => u[0] === x[0]) - urls.findIndex((u) => u[0] === y[0])));
    for (const h of hidden) assert.equal(res.text.includes(h.slug), false);
  });

  test('communities, users and static sitemaps', async () => {
    const withPost = author();
    const without = author();
    const bannedOne = author({ status: 'banned' });
    post(withPost);
    post(bannedOne);
    community('commodities').status = 'suspended';
    const comms = await get('/sitemaps/forum-communities.xml');
    assert.ok(comms.text.includes(`${BASE}/forum/community/indian-market`));
    assert.equal(comms.text.includes('/forum/community/commodities'), false);
    const users = await get('/sitemaps/forum-users.xml');
    assert.ok(users.text.includes(`/forum/u/${withPost.handle}<`));
    assert.equal(users.text.includes(`/forum/u/${without.handle}`), false, 'no public post');
    assert.equal(users.text.includes(`/forum/u/${bannedOne.handle}`), false, 'banned');
    const st = await get('/sitemaps/static.xml');
    for (const u of ['/', '/blogs', '/terms', '/privacy', '/forum']) assert.ok(st.text.includes(`<loc>${BASE}${u}</loc>`), u);
  });

  test('sitemaps are cached for ten minutes', async () => {
    const a = author();
    post(a);
    await get('/sitemaps/forum-posts-1.xml');
    const spy = mock.method(db.ForumPost, 'findAll', async () => { throw new Error('should be cached'); });
    assert.equal((await get('/sitemaps/forum-posts-1.xml')).status, 200);
    assert.equal(spy.mock.callCount(), 0);
  });
});

describe('replacement patterns in user content (F7)', () => {
  test('titles with $` $\' $& $1 do not corrupt the page', async () => {
    const a = author();
    const title = "a $` b $' c $& d $1 e $$ f";
    const p = post(a, { title, body: `${title}\nbody` });
    const html = (await get(`/forum/post/${p.slug}`)).text;
    const escTitle = Seo.esc(title);
    assert.ok(html.includes(`<title>${escTitle} | Protocall Forum</title>`));
    assert.ok(html.includes(`<h1>${escTitle}</h1>`));
    assert.equal(html.match(/<\/head>/g).length, 1);
    assert.equal(html.match(/<div id="root">/g).length, 1);
    assert.equal(html.match(/<script type="module" src="\/src\/main\.js"><\/script>/g).length, 1);
    assert.equal(html.includes('<!doctype html><html><head><meta charset="UTF-8" /><title>Protocall</title>'), false, 'the original title is gone and nothing was pasted from the shell');
  });

  test('a sitemap page past the last one is 404', async () => {
    post(author());
    assert.equal((await get('/sitemaps/forum-posts-1.xml')).status, 200);
    assert.equal((await get('/sitemaps/forum-posts-2.xml')).status, 404);
  });
});

describe('escaping helpers', () => {
  test('esc and jsonLd neutralise markup', () => {
    assert.equal(Seo.esc(`<a href="x">&'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    const out = Seo.jsonLd({ a: '</script><script>x</script>', b: ' &' });
    assert.equal(/[<>]/.test(out), false);
    assert.deepEqual(JSON.parse(out), { a: '</script><script>x</script>', b: ' &' });
  });
});
