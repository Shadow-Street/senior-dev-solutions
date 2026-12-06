const { test, describe, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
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
const storage = require('../src/services/StorageService');
const budget = require('../src/utils/uploadBudget');
const { isReservedHandle } = require('../src/utils/forumReserved');

// Security re-verification follow-ups (N1-N4 and the F residuals).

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
    slug: `f-post-${n}`, community_id: comm().id, author_id: member().id, title: `Followup post ${n}`, body: 'seeded body text',
    post_type: 'general_opinion', visibility: 'everyone', status: 'published', score: 0, upvotes: 0, downvotes: 0, comment_count: 0, view_count: 0,
    hot_rank: 0, tags: [], links: [], attachments: [], published_at: new Date(Date.now() - n * 1000), ...over,
  });
}
const addComment = (over) => T.ForumComment.add({ parent_id: null, depth: 0, status: 'published', like_count: 0, is_pinned: false, created_at: new Date(Date.now() + (n += 1) * 1000), ...over });
async function owned(name) {
  const owner = member();
  const c = (await api('post', '/communities', owner, { name, description: 'x' })).body;
  return { owner, c, slug: c.slug };
}

beforeEach(async () => {
  Common._reset(); Platform.__reset(); Discovery._resetCache(); Posts._resetViews(); Moderation._resetSchema(); Seo._reset(); budget._reset();
  T = installForumDb(mock, db);
  for (const u of Object.values(USERS)) T.User.add({ ...u, name: 'x', display_name: u.email.split('@')[0], createdAt: OLD });
  await Common.ensureOfficialCommunities();
});
afterEach(() => mock.restoreAll());

describe('N1: community moderators cannot launder reports', () => {
  test('a moderator removal leaves reports open; restore is refused while reports are open', async () => {
    const { owner, c } = await owned('Followup Reports');
    const post = seedPost({ community_id: c.id });
    const reporter = member();
    assert.equal((await api('post', '/reports', reporter, { target_type: 'forum_post', target_id: post.id, reason: 'spam' })).status, 201);
    assert.equal((await api('post', `/mod/posts/${post.id}`, owner, { action: 'remove', reason: 'Promotional post' })).status, 200);
    assert.equal(T.ContentReport.rows[0].status, 'pending', 'staff still see it');
    const res = await api('post', `/mod/posts/${post.id}`, owner, { action: 'restore' });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'REPORTED_CONTENT');
    assert.equal((await api('post', `/mod/posts/${post.id}`, admin(), { action: 'restore' })).body.status, 'published', 'admins decide');

    const cm = addComment({ post_id: post.id, author_id: member().id, body: 'reported words' });
    await api('post', '/reports', reporter, { target_type: 'forum_comment', target_id: cm.id, reason: 'harassment' });
    await api('post', `/mod/comments/${cm.id}`, owner, { action: 'remove', reason: 'Abusive words' });
    assert.equal(T.ContentReport.rows[1].status, 'pending');
    assert.equal((await api('post', `/mod/comments/${cm.id}`, owner, { action: 'restore' })).body.code, 'REPORTED_CONTENT');
    // an admin removal resolves the reports
    await api('post', `/mod/comments/${cm.id}`, admin(), { action: 'restore' });
    await api('post', `/mod/comments/${cm.id}`, admin(), { action: 'remove', reason: 'Abusive words' });
    assert.equal(T.ContentReport.rows[1].status, 'resolved');
  });

  test('a removed row with nobody recorded is staff-removed (Content Moderation without an actor)', async () => {
    const { owner, c } = await owned('Followup Null');
    const post = seedPost({ community_id: c.id, status: 'removed', moderated_by: null });
    assert.equal((await api('post', `/mod/posts/${post.id}`, owner, { action: 'restore' })).body.code, 'STAFF_REMOVED');
    assert.equal(await Common.removedByStaff({ status: 'removed', moderated_by: null }), true);
    assert.equal(await Common.removedByStaff({ status: 'published', moderated_by: null }), false);
    // and removeContent with no actor leaves exactly that marker
    const target = seedPost({ community_id: c.id });
    const rep = await api('post', '/reports', member(), { target_type: 'forum_post', target_id: target.id, reason: 'spam' });
    await Moderation.decide(rep.body.id, 'remove_content', USERS.admin, { reason: 'Spam' });
    assert.equal(T.ForumPost.rows.find((p) => p.id === target.id).moderated_by, USERS.admin.id);
  });
});

describe('F2 residual: held posts in member communities are released by admins only', () => {
  test('owner and moderators cannot approve; they can still remove; restore keeps it pending', async () => {
    const { owner, c } = await owned('Followup Held');
    const held = seedPost({ community_id: c.id, status: 'pending', review_reason: 'new_account' });
    const r = await api('post', `/mod/posts/${held.id}`, owner, { action: 'approve' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'ADMIN_APPROVAL_REQUIRED');
    assert.equal((await api('post', `/mod/posts/${held.id}`, owner, { action: 'remove', reason: 'Not suitable' })).body.status, 'removed');
    assert.equal((await api('post', `/mod/posts/${held.id}`, owner, { action: 'restore' })).body.status, 'pending');
    assert.equal((await api('post', `/mod/posts/${held.id}`, admin(), { action: 'approve' })).body.status, 'published');
    // official communities: an admin-appointed moderator may approve
    const modUser = member();
    await api('put', '/communities/indian-market/membership', modUser);
    await api('post', '/communities/indian-market/moderators', admin(), { user_id: modUser.id });
    const heldOfficial = seedPost({ status: 'pending', review_reason: 'new_account' });
    assert.equal((await api('post', `/mod/posts/${heldOfficial.id}`, modUser, { action: 'approve' })).body.status, 'published');
  });
});

describe('N2: PUBLIC_APP_URL', () => {
  test('production refuses to start without it', () => {
    const { spawnSync } = require('child_process');
    const run = (env) => spawnSync(process.execPath, ['-e', "require('./src/app')"], { cwd: require('path').join(__dirname, '..'), env: { PATH: process.env.PATH, JWT_SECRET: 'x', SESSION_SECRET: 'x', DB_HOST: 'db.invalid', DB_USER: 't', DB_PASSWORD: 't', DB_NAME: 't', ...env }, encoding: 'utf8', timeout: 20000 });
    const bad = run({ NODE_ENV: 'production' });
    assert.notEqual(bad.status, 0);
    assert.match(`${bad.stderr}${bad.stdout}`, /PUBLIC_APP_URL must be set in production/);
  });

  test('request-derived origins are never cached', async () => {
    const saved = process.env.PUBLIC_APP_URL;
    delete process.env.PUBLIC_APP_URL;
    mock.method(console, 'warn', () => {});
    try {
      seedPost();
      await request(app).get('/sitemaps/forum-posts-1.xml').set('Host', 'localhost:5173');
      const spy = mock.method(db.ForumPost, 'findAll');
      await request(app).get('/sitemaps/forum-posts-1.xml').set('Host', 'localhost:5173');
      assert.ok(spy.mock.callCount() > 0, 'rebuilt, not served from cache');
    } finally { process.env.PUBLIC_APP_URL = saved; }
  });
});

describe('N3: relation feeds are bounded and rate limited', () => {
  test('MAX_BATCHES is small and /feed/saved and /feed/discussions allow 60 a minute per user', async () => {
    const u = member();
    for (let i = 0; i < 60; i += 1) assert.equal((await api('get', '/feed/saved', u)).status, 200);
    assert.equal((await api('get', '/feed/saved', u)).status, 429);
    assert.equal((await api('get', '/feed/discussions', u)).status, 429, 'shared budget key per account and route group');
  });
});

describe('N4: expired cookie-only tokens', () => {
  const expired = () => jwt.sign({ id: USERS.user.id }, process.env.JWT_SECRET, { expiresIn: -60 });
  test('Bearer-expired is 401; cookie-only expired is a guest', async () => {
    seedPost();
    assert.equal((await request(app).get('/api/forum/feed').set('Authorization', `Bearer ${expired()}`)).status, 401);
    const cookie = await request(app).get('/api/forum/feed').set('Cookie', `accessToken=${expired()}`);
    assert.equal(cookie.status, 200);
    assert.equal(cookie.body.items[0].viewer, undefined, 'treated as a guest');
  });

  test('the refresh endpoint clears a stale access cookie when there is no refresh token', async () => {
    const res = await request(app).post('/api/auth/refresh').set('Cookie', `accessToken=${expired()}`);
    assert.equal(res.status, 401);
    assert.match(String(res.headers['set-cookie']), /accessToken=;/);
  });
});

describe('F3 residual: one follow notification per follower id', () => {
  test('stored by follower id, so a new handle does not re-notify', async () => {
    const a = member();
    const b = member();
    const pa = await Common.ensureProfile(a);
    const pb = await Common.ensureProfile(b);
    await api('put', `/users/${pb.handle}/follow`, a);
    await api('delete', `/users/${pb.handle}/follow`, a);
    await api('put', '/me/profile', a, { handle: 'renamed_follower' });
    await api('put', `/users/${pb.handle}/follow`, a);
    const notes = T.Notification.rows.filter((x) => x.user_id === b.id && x.type === 'forum_follow');
    assert.equal(notes.length, 1);
    assert.equal(notes[0].data.follower_id, a.id);
    assert.ok(pa);
  });
});

describe('F8 residual: inactive authors in lists and SEO', () => {
  test('followers / following, community members and moderators, and the feed query is an anti-join', async () => {
    const bad = member({ status: 'banned' });
    const good = member();
    const target = member();
    const pt = await Common.ensureProfile(target);
    await Common.ensureProfile(bad);
    await Common.ensureProfile(good);
    T.ForumFollow.add({ follower_id: bad.id, followee_id: target.id });
    T.ForumFollow.add({ follower_id: good.id, followee_id: target.id });
    T.ForumFollow.add({ follower_id: target.id, followee_id: bad.id });
    const ids = (r) => r.body.items.map((a) => a.id);
    assert.deepEqual(ids(await api('get', `/users/${pt.handle}/followers`)), [good.id]);
    assert.deepEqual(ids(await api('get', `/users/${pt.handle}/following`)), []);
    assert.deepEqual(ids(await api('get', `/users/${pt.handle}/followers`, admin())).sort(), [bad.id, good.id].sort());
    const { owner, slug, c } = await owned('Followup Members');
    T.ForumCommunityMember.add({ community_id: c.id, user_id: bad.id, role: 'member', is_member: true, joined_at: new Date() });
    T.ForumCommunityMember.add({ community_id: c.id, user_id: good.id, role: 'moderator', is_member: true, joined_at: new Date() });
    T.ForumCommunityMember.add({ community_id: c.id, user_id: bad.id + '', role: 'moderator', is_member: true, joined_at: new Date() });
    assert.equal(ids(await api('get', `/communities/${slug}/members`)).includes(bad.id), false);
    const detail = await api('get', `/communities/${slug}`);
    assert.equal(detail.body.moderators.some((m) => m.id === bad.id), false);
    assert.ok(detail.body.moderators.some((m) => m.id === owner.id));
    // no id list: the feed filter is a subquery on users.status
    const conds = await Common.feedVisibility(null);
    const clause = conds.find((cnd) => cnd.author_id);
    const lit = Object.getOwnPropertySymbols(clause.author_id).map((s) => clause.author_id[s])[0];
    assert.match(lit.val, /SELECT id COLLATE utf8mb4_unicode_ci FROM users WHERE status IS NOT NULL AND status <> 'active'/);
  });

  test('SEO "Top comments" skips inactive authors', async () => {
    const dir = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'seo-'));
    fs.writeFileSync(require('path').join(dir, 'index.html'), '<html><head><title>x</title></head><body><div id="root"></div></body></html>');
    process.env.SPA_INDEX_PATH = require('path').join(dir, 'index.html');
    try {
      const p = seedPost();
      const bad = member({ status: 'banned' });
      const good = member();
      addComment({ post_id: p.id, author_id: bad.id, body: 'banned persons comment', like_count: 9 });
      addComment({ post_id: p.id, author_id: good.id, body: 'good persons comment', like_count: 1 });
      const html = (await request(app).get(`/forum/post/${p.slug}`)).text;
      assert.ok(html.includes('good persons comment'));
      assert.equal(html.includes('banned persons comment'), false);
    } finally { delete process.env.SPA_INDEX_PATH; fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('F10 residual: reserved handle keywords', () => {
  test('substring keywords on the skeleton, with an allowlist', () => {
    for (const h of ['support_ankit', 'sebi_watch', 'real_admin', 'adm1n_team', 'the_official_one', 'protocall_fan', 'staff_member', 'moderator_joe', 'sup_port']) {
      assert.equal(isReservedHandle(h), true, h);
    }
    for (const h of ['badminton_fan', 'asha_rao', 'modest_investor', 'trader_joe', 'helpful_hal']) assert.equal(isReservedHandle(h), false, h);
  });
});

describe('F12 residual: uploads are counted in files', () => {
  const written = [];
  afterEach(() => { for (const f of written.splice(0)) fs.rmSync(f, { force: true }); });
  const keep = (res) => { for (const f of res.body.files || [res.body]) if (f && f.key) written.push(storage.localPathForKey(f.key)); return res; };
  const multi = (u, query, count) => {
    let r = request(app).post(`/api/files/upload-multiple${query}`).set('Authorization', bearer(u));
    for (let i = 0; i < count; i += 1) r = r.attach('files', Buffer.from('d'), { filename: `c${i}.png`, contentType: 'image/png' });
    return r;
  };

  test('upload-multiple costs one per file; forum 30 an hour; over-budget files are discarded', async () => {
    const u = member();
    assert.equal(keep(await multi(u, '?folder=forum', 10)).status, 200);
    assert.equal(keep(await multi(u, '?folder=forum', 10)).status, 200);
    assert.equal(keep(await multi(u, '?folder=forum', 10)).status, 200);
    assert.equal(budget.used(`forum:${u.id}`), 30);
    assert.equal((await multi(u, '?folder=forum', 1)).status, 429);
    const v = member();
    assert.equal(keep(await multi(v, '?folder=forum', 9)).status, 200);
    assert.equal(budget.used(`forum:${v.id}`), 9);
    // 9 + 3 x 7 would pass the pre-check but exceed the budget: refused and refunded
    for (let i = 0; i < 2; i += 1) assert.equal(keep(await multi(v, '?folder=forum', 10)).status, 200);
    assert.equal(budget.used(`forum:${v.id}`), 29);
    const over = await multi(v, '?folder=forum', 5);
    assert.equal(over.status, 429);
    assert.equal(budget.used(`forum:${v.id}`), 29, 'refunded');
  });

  test('other folders have only the generous global cap (200 files an hour)', async () => {
    const u = member();
    budget._charge(`all:${u.id}`, 195);
    assert.equal(keep(await multi(u, '?folder=docs', 5)).status, 200);
    assert.equal((await multi(u, '?folder=docs', 1)).status, 429);
    const w = member();
    for (let i = 0; i < 31; i += 1) assert.equal(keep(await multi(w, '?folder=general', 1)).status, 200, `general file ${i} is not under the forum budget`);
  });
});
