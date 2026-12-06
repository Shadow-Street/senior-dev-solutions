const { test, describe, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { app, db, USERS, bearer } = require('./helpers');
const { installForumDb } = require('./forumFake');
const Common = require('../src/services/ForumCommon');
const Platform = require('../src/services/PlatformSettingsService');
const Discovery = require('../src/services/ForumDiscoveryService');
const Posts = require('../src/services/ForumPostService');
const Moderation = require('../src/services/ModerationService');
const Seo = require('../src/services/ForumSeoService');

// Code review fixes (backend half): limiter scope, row locks, expired tokens, relation feeds,
// per-parent children, post edit codes, schema re-check, absolute origins, notifications.

let T;
const OLD = new Date('2024-01-01T00:00:00Z');
const uid = () => crypto.randomUUID();
function member(over = {}) {
  const id = uid();
  const u = { id, name: 'N', display_name: `Member ${id.slice(0, 4)}`, email: `${id}@example.test`, app_role: 'user', role: 'user', status: 'active', createdAt: OLD, ...over };
  T.User.add(u);
  return u;
}
const admin = () => member({ app_role: 'admin', role: 'admin' });
const api = (method, path, user, body) => {
  let r = request(app)[method](`/api/forum${path}`);
  if (user) r = r.set('Authorization', bearer(user));
  return body === undefined ? r : r.send(body);
};
const comm = (slug = 'indian-market') => T.ForumCommunity.rows.find((c) => c.slug === slug);
let n = 0;
function seedPost(over = {}) {
  n += 1;
  return T.ForumPost.add({
    slug: `r-post-${n}`, community_id: comm().id, author_id: member().id, title: `Review post ${n}`, body: 'seeded body text',
    post_type: 'general_opinion', visibility: 'everyone', status: 'published', score: 0, upvotes: 0, downvotes: 0, comment_count: 0, view_count: 0,
    hot_rank: 0, tags: [], links: [], attachments: [], published_at: new Date(Date.now() - n * 1000), ...over,
  });
}
const addComment = (over) => T.ForumComment.add({ parent_id: null, depth: 0, status: 'published', like_count: 0, is_pinned: false, created_at: new Date(Date.now() + (n += 1) * 1000), ...over });

beforeEach(async () => {
  Common._reset(); Platform.__reset(); Discovery._resetCache(); Posts._resetViews(); Moderation._resetSchema(); Seo._reset();
  T = installForumDb(mock, db);
  for (const u of Object.values(USERS)) T.User.add({ ...u, name: 'x', display_name: u.email.split('@')[0], createdAt: OLD });
  await Common.ensureOfficialCommunities();
});
afterEach(() => mock.restoreAll());

describe('#3 rate limits are scoped', () => {
  test('the SEO limiter does not touch the rest of the app', async () => {
    for (let i = 0; i < 130; i += 1) {
      const res = await request(app).get('/');
      assert.equal(res.status, 200, `request ${i}`);
    }
  });

  test('the forum search limit is per account when signed in, per IP for guests', async () => {
    const a = member();
    const b = member();
    for (let i = 0; i < 30; i += 1) assert.equal((await api('get', '/search?q=abc', a)).status, 200);
    assert.equal((await api('get', '/search?q=abc', a)).status, 429);
    assert.equal((await api('get', '/search?q=abc', b)).status, 200, 'another member on the same address is unaffected');
    assert.equal((await api('get', '/search?q=abc')).status, 200, 'guests have their own IP budget');
  });
});

describe('#5 recounts take the parent row lock first', () => {
  function record() {
    const events = [];
    for (const model of ['ForumCommunity', 'ForumPost', 'ForumComment', 'ForumCommunityMember']) {
      for (const method of ['findByPk', 'findOne', 'findAll', 'count', 'create', 'update', 'destroy']) {
        const orig = db[model][method];
        mock.method(db[model], method, async (...args) => {
          const opts = args.find((a) => a && typeof a === 'object' && !Array.isArray(a) && 'transaction' in a);
          if (opts) events.push([model, method, Boolean(opts.lock)]);
          return orig.apply(db[model], args);
        });
      }
    }
    return events;
  }
  const firstIsLock = (events, model) => assert.deepEqual(events[0], [model, 'findByPk', true], JSON.stringify(events.slice(0, 3)));

  test('posts, comments, memberships and Content Moderation removals', async () => {
    const owner = member();
    await api('post', '/communities', owner, { name: 'Lock Club', description: 'x' });
    const c = T.ForumCommunity.rows.find((x) => x.slug === 'lock-club');
    const author = member();
    const events = record();
    const take = async (fn) => { events.length = 0; await fn(); };

    await take(() => api('post', '/posts', author, { community_id: c.id, title: 'Locked create', body: 'A fine body text.' }));
    firstIsLock(events, 'ForumCommunity');
    const post = T.ForumPost.rows.find((p) => p.title === 'Locked create');
    await take(() => api('patch', `/posts/${post.id}`, author, { title: 'Locked edit' }));
    firstIsLock(events, 'ForumCommunity');
    await take(() => api('post', `/mod/posts/${post.id}`, owner, { action: 'remove', reason: 'Lock test removal' }));
    firstIsLock(events, 'ForumCommunity');
    await take(() => api('delete', `/posts/${post.id}`, author));
    // an already removed post is a 404 before any transaction; use a fresh one
    const p2 = (await api('post', '/posts', author, { community_id: c.id, title: 'Second locked', body: 'Another fine body.' })).body;
    await take(() => api('delete', `/posts/${p2.id}`, author));
    firstIsLock(events, 'ForumCommunity');

    const p3 = seedPost({ community_id: c.id });
    const cm = (await api('post', `/posts/${p3.id}/comments`, author, { body: 'nice' })).body;
    await take(() => api('delete', `/comments/${cm.id}`, author));
    firstIsLock(events, 'ForumPost');
    const cm2 = (await api('post', `/posts/${p3.id}/comments`, author, { body: 'nice again' })).body;
    await take(() => api('post', `/mod/comments/${cm2.id}`, owner, { action: 'remove', reason: 'Lock test' }));
    firstIsLock(events, 'ForumPost');

    const joiner = member();
    await take(() => api('put', '/communities/lock-club/membership', joiner));
    firstIsLock(events, 'ForumCommunity');
    await take(() => api('post', '/communities/lock-club/moderators', owner, { user_id: joiner.id }));
    firstIsLock(events, 'ForumCommunity');
    await take(() => api('put', `/communities/lock-club/bans/${member().id}`, owner, { reason: 'Lock test ban' }));
    firstIsLock(events, 'ForumCommunity');
    await take(() => api('delete', '/communities/lock-club/membership', joiner));
    firstIsLock(events, 'ForumCommunity');

    // Content Moderation removals
    const rep = member();
    const p4 = seedPost({ community_id: c.id });
    const r1 = await api('post', '/reports', rep, { target_type: 'forum_post', target_id: p4.id, reason: 'spam' });
    await take(() => Moderation.decide(r1.body.id, 'remove_content', USERS.admin, { reason: 'Lock test' }));
    assert.deepEqual(events.find((e) => e[1] !== 'findAll' && e[0] !== 'ContentReport'), ['ForumCommunity', 'findByPk', true]);
  });
});

describe('#6 expired access tokens on public reads', () => {
  const expired = () => `Bearer ${jwt.sign({ id: USERS.user.id }, process.env.JWT_SECRET, { expiresIn: -60 })}`;

  test('an expired token is a 401 (so the client refreshes), garbage is a guest, valid works', async () => {
    seedPost();
    for (const path of ['/feed', '/trending', '/communities', '/search?q=abc', '/posts/r-post-1']) {
      const res = await request(app).get(`/api/forum${path}`).set('Authorization', expired());
      assert.equal(res.status, 401, path);
      assert.deepEqual(res.body, { error: 'Invalid or expired token' });
    }
    assert.equal((await request(app).get('/api/forum/feed').set('Authorization', 'Bearer not.a.jwt')).status, 200);
    assert.equal((await request(app).get('/api/forum/feed').set('Authorization', `Bearer ${jwt.sign({ id: USERS.user.id }, 'wrong-secret')}`)).status, 200);
    assert.equal((await api('get', '/feed', USERS.user)).status, 200);
    assert.equal((await api('get', '/feed')).status, 200);
  });
});

describe('#8 saved and discussions feeds page over distinct posts', () => {
  test('many comments on a few posts: one entry per post, newest activity first, no early end', async () => {
    const u = member();
    const posts = [seedPost(), seedPost(), seedPost()];
    posts.forEach((p, i) => { for (let k = 0; k < 70; k += 1) addComment({ post_id: p.id, author_id: u.id, body: 'c', created_at: new Date(Date.now() - (i * 1000000) - k * 1000) }); });
    const res = await api('get', '/feed/discussions?limit=20', u);
    assert.deepEqual(res.body.items.map((p) => p.id), posts.map((p) => p.id));
    assert.equal(res.body.next_cursor, null);
    const small = await api('get', '/feed/discussions?limit=2', u);
    assert.equal(small.body.items.length, 2);
    assert.ok(small.body.next_cursor);
    const rest = await api('get', `/feed/discussions?limit=2&cursor=${small.body.next_cursor}`, u);
    assert.deepEqual(rest.body.items.map((p) => p.id), [posts[2].id]);
    assert.equal(rest.body.next_cursor, null);
  });

  test('long runs of unreadable posts do not end the feed early', async () => {
    const u = member();
    const hidden = [];
    for (let i = 0; i < 90; i += 1) hidden.push(seedPost({ visibility: 'followers', published_at: new Date(Date.now() - 100000 - i) }));
    const visible = [seedPost(), seedPost(), seedPost()];
    const when = (i) => new Date(Date.now() - i * 1000);
    // saved: the 3 readable posts are the OLDEST saves, behind 90 unreadable ones
    hidden.forEach((p, i) => T.ForumSavedPost.add({ user_id: u.id, post_id: p.id, created_at: when(i) }));
    visible.forEach((p, i) => T.ForumSavedPost.add({ user_id: u.id, post_id: p.id, created_at: when(200 + i) }));
    const saved = [];
    let cursor = null;
    for (let guard = 0; guard < 20; guard += 1) {
      const res = await api('get', `/feed/saved?limit=2${cursor ? `&cursor=${cursor}` : ''}`, u);
      saved.push(...res.body.items.map((p) => p.id));
      cursor = res.body.next_cursor;
      if (!cursor) break;
    }
    assert.deepEqual(saved.sort(), visible.map((p) => p.id).sort());
    // discussions: same shape
    const u2 = member();
    hidden.forEach((p, i) => addComment({ post_id: p.id, author_id: u2.id, body: 'x', created_at: when(i) }));
    visible.forEach((p, i) => addComment({ post_id: p.id, author_id: u2.id, body: 'x', created_at: when(300 + i) }));
    const disc = await api('get', '/feed/discussions?limit=20', u2);
    assert.deepEqual(disc.body.items.map((p) => p.id).sort(), visible.map((p) => p.id).sort());
    assert.equal(disc.body.next_cursor, null);
  });
});

describe('#10 and #18 comment children', () => {
  test('a busy parent cannot starve its siblings; replies honour sort', async () => {
    const p = seedPost();
    const u = member();
    const busy = addComment({ post_id: p.id, author_id: u.id, body: 'busy' });
    const quiet = addComment({ post_id: p.id, author_id: u.id, body: 'quiet' });
    const t0 = Date.now();
    const kids = Array.from({ length: 30 }, (_, i) => addComment({ post_id: p.id, parent_id: busy.id, depth: 1, author_id: u.id, body: `busy ${i}`, like_count: i, created_at: new Date(t0 + i * 1000) }));
    const lone = [0, 1].map((i) => addComment({ post_id: p.id, parent_id: quiet.id, depth: 1, author_id: u.id, body: `quiet ${i}`, created_at: new Date(t0 + 99999 + i) }));
    const tree = (await api('get', `/posts/${p.slug}/comments?sort=old`)).body.items;
    const b = tree.find((c) => c.id === busy.id);
    const q = tree.find((c) => c.id === quiet.id);
    assert.equal(b.children.length, 5);
    assert.equal(b.more_children, 25);
    assert.deepEqual(q.children.map((c) => c.id), lone.map((c) => c.id), 'the quiet parent keeps its replies');
    const best = (await api('get', `/posts/${p.slug}/comments?sort=best`)).body.items.find((c) => c.id === busy.id);
    assert.deepEqual(best.children.map((c) => c.like_count), [29, 28, 27, 26, 25]);
    const fresh = (await api('get', `/posts/${p.slug}/comments?sort=new`)).body.items.find((c) => c.id === busy.id);
    assert.deepEqual(fresh.children[0].id, kids[29].id);

    const replies = (sort) => api('get', `/comments/${busy.id}/replies?sort=${sort}&limit=3`);
    assert.deepEqual((await replies('old')).body.items.map((c) => c.id), kids.slice(0, 3).map((c) => c.id));
    assert.deepEqual((await replies('new')).body.items.map((c) => c.id), [kids[29].id, kids[28].id, kids[27].id]);
    assert.deepEqual((await replies('best')).body.items.map((c) => c.like_count), [29, 28, 27]);
    assert.equal((await replies('zzz')).status, 400);
  });
});

describe('#11, #20, #21 post edit and moderation details', () => {
  test('stock can be cleared; community cannot change; drafts of published posts are refused with a code', async () => {
    const u = member();
    const created = await api('post', '/posts', u, { community_id: comm().id, title: 'With a stock', body: 'Body text of the post.', stock: { symbol: 'TCS', name: 'TCS', exchange: 'NSE' } });
    assert.equal(created.body.stock.symbol, 'TCS');
    const cleared = await api('patch', `/posts/${created.body.id}`, u, { stock: null });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.stock, null);
    const move = await api('patch', `/posts/${created.body.id}`, u, { community_id: comm('commodities').id });
    assert.equal(move.status, 400);
    assert.equal(move.body.code, 'COMMUNITY_IMMUTABLE');
    assert.equal(T.ForumPost.rows[0].community_id, comm().id);
    assert.equal((await api('patch', `/posts/${created.body.id}`, u, { community_id: comm().id, title: 'Same community fine' })).status, 200);
    const draft = await api('patch', `/posts/${created.body.id}`, u, { status: 'draft' });
    assert.equal(draft.status, 400);
    assert.equal(draft.body.code, 'ALREADY_PUBLISHED');
  });

  test('pinned posts obey the same filters as the rest of the community feed', async () => {
    seedPost({ title: 'Pinned bullish', is_pinned: true, post_type: 'bullish', tags: ['ipo'], published_at: new Date() });
    seedPost({ title: 'Pinned other', is_pinned: true, post_type: 'educational', published_at: new Date() });
    seedPost({ title: 'Pinned ancient', is_pinned: true, post_type: 'bullish', published_at: new Date(Date.now() - 400 * 86400000) });
    seedPost({ title: 'Normal bullish', post_type: 'bullish', tags: ['ipo'], score: 1 });
    const titles = async (q) => (await api('get', `/feed?community=indian-market&${q}`)).body.items.map((p) => p.title);
    assert.deepEqual(await titles('type=bullish&sort=new'), ['Pinned bullish', 'Pinned ancient', 'Normal bullish']);
    assert.deepEqual(await titles('tag=ipo&sort=new'), ['Pinned bullish', 'Normal bullish']);
    assert.deepEqual(await titles('sort=top&t=week&type=educational'), ['Pinned other']);
    assert.equal((await titles('sort=top&t=week')).includes('Pinned ancient'), false);
  });

  test('restoring a post removed while pending returns it to the queue; approval then publishes it with side effects', async () => {
    const owner = member();
    await api('post', '/communities', owner, { name: 'Queue Club', description: 'x' });
    const c = T.ForumCommunity.rows.find((x) => x.slug === 'queue-club');
    const author = member({ createdAt: new Date() });
    const post = (await api('post', '/posts', author, { community_id: c.id, title: 'Held post', body: 'Held for review.', tags: ['queued'] })).body;
    assert.equal(post.status, 'pending');
    const noReason = await api('post', `/mod/posts/${post.id}`, owner, { action: 'remove' });
    assert.equal(noReason.status, 400);
    assert.equal(noReason.body.code, 'REASON_REQUIRED');
    assert.equal((await api('post', `/mod/posts/${post.id}`, owner, { action: 'remove', reason: 'Not suitable here' })).body.status, 'removed');
    const restored = await api('post', `/mod/posts/${post.id}`, owner, { action: 'restore' });
    assert.equal(restored.body.status, 'pending');
    assert.equal(T.ForumCommunity.rows.find((x) => x.id === c.id).post_count, 0);
    assert.equal((await api('get', `/posts/${post.slug}`)).status, 404, 'still not public');
    T.Notification.rows.length = 0;
    const approved = await api('post', `/mod/posts/${post.id}`, admin(), { action: 'approve' });
    assert.equal(approved.body.status, 'published');
    assert.equal(T.ForumCommunity.rows.find((x) => x.id === c.id).post_count, 1);
    assert.ok(T.ForumTag.rows.find((t) => t.tag === 'queued'), 'tags counted on approval');
    assert.ok(T.Notification.rows.find((x) => x.user_id === author.id && x.type === 'forum_post_approved'));
    // a post removed while published is restored to published
    const live = seedPost({ community_id: c.id });
    await api('post', `/mod/posts/${live.id}`, owner, { action: 'remove', reason: 'Off topic here' });
    assert.equal((await api('post', `/mod/posts/${live.id}`, owner, { action: 'restore' })).body.status, 'published');
    const none = await api('post', `/mod/comments/${uid()}`, owner, { action: 'remove' });
    assert.equal(none.status, 404);
  });

  test('removing a comment without a reason carries REASON_REQUIRED', async () => {
    const owner = member();
    await api('post', '/communities', owner, { name: 'Reason Club', description: 'x' });
    const c = T.ForumCommunity.rows.find((x) => x.slug === 'reason-club');
    const post = seedPost({ community_id: c.id });
    const cm = addComment({ post_id: post.id, author_id: member().id, body: 'x' });
    const res = await api('post', `/mod/comments/${cm.id}`, owner, { action: 'remove' });
    assert.equal(res.body.code, 'REASON_REQUIRED');
  });
});

describe('#12 schema re-check, #13 absolute origin, #14 notifications', () => {
  test('a "missing tables" answer is re-checked after 30 seconds', async () => {
    const qi = db.sequelize.getQueryInterface();
    mock.method(qi, 'describeTable', async () => { throw new Error("Table 'forum_posts' doesn't exist"); });
    Common._reset();
    assert.equal((await api('get', '/feed')).status, 503);
    mock.restoreAll();
    T = installForumDb(mock, db);
    assert.equal((await api('get', '/feed')).status, 503, 'still cached inside the window');
    const real = Date.now;
    mock.method(Date, 'now', () => real() + 31000);
    assert.equal((await api('get', '/feed')).status, 200);
  });

  test('without PUBLIC_APP_URL the origin comes from the request and a warning is logged once', async () => {
    const saved = process.env.PUBLIC_APP_URL;
    delete process.env.PUBLIC_APP_URL;
    const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'seo-'));
    require('fs').writeFileSync(require('path').join(dir, 'index.html'), '<html><head><title>x</title></head><body><div id="root"></div></body></html>');
    process.env.SPA_INDEX_PATH = require('path').join(dir, 'index.html');
    const warn = mock.method(console, 'warn', () => {});
    try {
      const p = seedPost();
      const res = await request(app).get(`/forum/post/${p.slug}`).set('Host', 'localhost:5173');
      assert.match(res.text, /<link rel="canonical" href="http:\/\/localhost:5173\/forum\/post\/r-post-/);
      assert.ok(res.text.includes('property="og:url" content="http://localhost:5173/forum/post/'));
      const sm = await request(app).get('/sitemaps/forum-posts-1.xml').set('Host', 'localhost:5173');
      assert.ok(sm.text.includes('<loc>http://localhost:5173/forum/post/'));
      const robots = await request(app).get('/robots.txt').set('Host', 'localhost:5173');
      assert.ok(robots.text.includes('Sitemap: http://localhost:5173/sitemap.xml'));
      // any other host is not trusted: URLs stay relative, nothing from the Host header is echoed
      const evil = await request(app).get('/sitemaps/forum-posts-1.xml').set('Host', 'evil.example.net');
      assert.equal(evil.text.includes('evil.example.net'), false);
      assert.ok(evil.text.includes('<loc>/forum/post/'));
      const evilPage = await request(app).get(`/forum/post/${p.slug}`).set('Host', 'evil.example.net');
      assert.equal(evilPage.text.includes('evil.example.net'), false);
      assert.equal(warn.mock.calls.filter((c) => String(c.arguments[0]).includes('PUBLIC_APP_URL')).length, 1);
    } finally {
      process.env.PUBLIC_APP_URL = saved;
      delete process.env.SPA_INDEX_PATH;
      require('fs').rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a reply that also @mentions the parent author notifies once; other mentions still arrive', async () => {
    const parentAuthor = member();
    const other = member();
    const pa = await Common.ensureProfile(parentAuthor);
    const po = await Common.ensureProfile(other);
    const post = seedPost();
    const parent = addComment({ post_id: post.id, author_id: parentAuthor.id, body: 'original' });
    const replier = member();
    const res = await api('post', `/posts/${post.id}/comments`, replier, { body: `@${pa.handle} and @${po.handle} look at this`, parent_id: parent.id });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(T.Notification.rows.filter((x) => x.user_id === parentAuthor.id).length, 1);
    assert.equal(T.Notification.rows.find((x) => x.user_id === parentAuthor.id).type, 'forum_reply');
    assert.equal(T.Notification.rows.filter((x) => x.user_id === other.id && x.type === 'forum_mention').length, 1);
    // top-level comment mentioning the post author
    const author = member();
    const pau = await Common.ensureProfile(author);
    const p2 = seedPost({ author_id: author.id });
    await api('post', `/posts/${p2.id}/comments`, replier, { body: `hey @${pau.handle}` });
    assert.equal(T.Notification.rows.filter((x) => x.user_id === author.id).length, 1);
  });
});

// Last on purpose: it uses up this process's SEO request budget for the IP.
describe('#3 SEO limiter', () => {
  test('/robots.txt is limited per IP (120 a minute)', async () => {
    let last;
    for (let i = 0; i < 121; i += 1) last = await request(app).get('/robots.txt');
    assert.equal(last.status, 429);
  });

});
