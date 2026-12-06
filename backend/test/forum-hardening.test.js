const { test, describe, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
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
const { skeleton, isReservedHandle, isReservedCommunityName } = require('../src/utils/forumReserved');
const { parseTrustProxy } = require('../src/utils/trustProxy');

// Security review fixes (2026-11-22): staff-removal protection, spam-filter exemption,
// consent and notification rules, bans, inactive authors, impersonation guards, uploads.

let T;
const OLD = new Date('2024-01-01T00:00:00Z');
const uid = () => crypto.randomUUID();
function member(over = {}) {
  const id = uid();
  const u = { id, name: `Real Name ${id.slice(0, 4)}`, display_name: `Member ${id.slice(0, 4)}`, email: `${id}@example.test`, app_role: 'user', role: 'user', status: 'active', createdAt: OLD, ...over };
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
    slug: `h-post-${n}`, community_id: comm().id, author_id: member().id, title: `Hardening post ${n}`, body: 'seeded body text',
    post_type: 'general_opinion', visibility: 'everyone', status: 'published', score: 0, upvotes: 0, downvotes: 0, comment_count: 0, view_count: 0,
    hot_rank: 0, tags: [], links: [], attachments: [], published_at: new Date(Date.now() - n * 1000), ...over,
  });
}
const setSetting = (key, value) => { T.PlatformSetting.add({ key, value: typeof value === 'string' ? value : JSON.stringify(value) }); Platform.invalidate(); };
async function ownedCommunity(name = 'Hardening Club') {
  const owner = member();
  const c = (await api('post', '/communities', owner, { name, description: 'x' })).body;
  return { owner, c };
}
async function reportAndRemove(targetType, targetId, actor = USERS.admin) {
  const rep = member();
  const r = await api('post', '/reports', rep, { target_type: targetType, target_id: targetId, reason: 'spam' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await Moderation.decide(r.body.id, 'remove_content', actor, { reason: 'Promotional spam' });
}

beforeEach(async () => {
  Common._reset(); Platform.__reset(); Discovery._resetCache(); Posts._resetViews(); Moderation._resetSchema(); Seo._reset();
  T = installForumDb(mock, db);
  for (const u of Object.values(USERS)) T.User.add({ ...u, name: u.email.split('@')[0], display_name: u.email.split('@')[0], createdAt: OLD });
  await Common.ensureOfficialCommunities();
});
afterEach(() => mock.restoreAll());

describe('F1: content removed by platform staff stays removed; no self approval', () => {
  test('community moderators and owners cannot restore a post staff removed; admins can', async () => {
    const { owner, c } = await ownedCommunity();
    const author = member();
    const post = seedPost({ community_id: c.id, author_id: author.id });
    await reportAndRemove('forum_post', post.id);
    assert.equal(T.ForumPost.rows.find((r) => r.id === post.id).status, 'removed');
    assert.equal(T.ForumPost.rows.find((r) => r.id === post.id).moderated_by, USERS.admin.id);
    const res = await api('post', `/mod/posts/${post.id}`, owner, { action: 'restore' });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'STAFF_REMOVED');
    assert.equal(T.ForumPost.rows.find((r) => r.id === post.id).status, 'removed');
    assert.equal((await api('post', `/mod/posts/${post.id}`, admin(), { action: 'restore' })).body.status, 'published');
  });

  test('same for comments, and pin / lock actions never overwrite who removed a post', async () => {
    const { owner, c } = await ownedCommunity('Hardening Comments');
    const author = member();
    const post = seedPost({ community_id: c.id });
    const cm = T.ForumComment.add({ post_id: post.id, parent_id: null, author_id: author.id, body: 'spam words', depth: 0, status: 'published', created_at: new Date() });
    await reportAndRemove('forum_comment', cm.id);
    assert.equal(T.ForumComment.rows.find((r) => r.id === cm.id).status, 'removed');
    assert.equal((await api('post', `/mod/comments/${cm.id}`, owner, { action: 'restore' })).body.code, 'STAFF_REMOVED');
    assert.equal((await api('post', `/mod/comments/${cm.id}`, admin(), { action: 'restore' })).body.status, 'published');

    const removed = seedPost({ community_id: c.id, status: 'removed', moderated_by: USERS.admin.id });
    assert.equal((await api('post', `/mod/posts/${removed.id}`, owner, { action: 'unpin' })).body.code, 'INVALID_STATE');
    assert.equal((await api('post', `/mod/posts/${removed.id}`, owner, { action: 'unlock' })).body.code, 'INVALID_STATE');
    assert.equal(T.ForumPost.rows.find((r) => r.id === removed.id).moderated_by, USERS.admin.id);
    assert.equal((await api('post', `/mod/posts/${removed.id}`, owner, { action: 'restore' })).status, 403);
  });

  test('a moderator may restore what another moderator removed, but nobody restores or approves their own', async () => {
    const { owner, c } = await ownedCommunity('Hardening Own');
    const mod = member();
    await api('put', '/communities/hardening-own/membership', mod);
    await api('post', '/communities/hardening-own/moderators', owner, { user_id: mod.id });
    const post = seedPost({ community_id: c.id });
    assert.equal((await api('post', `/mod/posts/${post.id}`, mod, { action: 'remove', reason: 'Off topic here' })).status, 200);
    assert.equal((await api('post', `/mod/posts/${post.id}`, owner, { action: 'restore' })).body.status, 'published', 'moderator removal can be undone by the owner');

    const own = seedPost({ community_id: c.id, author_id: mod.id, status: 'removed', moderated_by: owner.id });
    const r = await api('post', `/mod/posts/${own.id}`, mod, { action: 'restore' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'OWN_CONTENT');
    const pending = seedPost({ community_id: c.id, author_id: mod.id, status: 'pending' });
    assert.equal((await api('post', `/mod/posts/${pending.id}`, mod, { action: 'approve' })).body.code, 'OWN_CONTENT');
    assert.equal((await api('post', `/mod/posts/${pending.id}`, owner, { action: 'approve' })).body.code, 'ADMIN_APPROVAL_REQUIRED');
    assert.equal((await api('post', `/mod/posts/${pending.id}`, admin(), { action: 'approve' })).body.status, 'published');
    const ownComment = T.ForumComment.add({ post_id: post.id, parent_id: null, author_id: mod.id, body: 'mine', depth: 0, status: 'removed', moderated_by: owner.id, created_at: new Date() });
    assert.equal((await api('post', `/mod/comments/${ownComment.id}`, mod, { action: 'restore' })).body.code, 'OWN_CONTENT');
    // an admin acting on their own pending post is not blocked
    const a = admin();
    const adminPending = seedPost({ author_id: a.id, status: 'pending' });
    assert.equal((await api('post', `/mod/posts/${adminPending.id}`, a, { action: 'approve' })).status, 200);
  });
});

describe('F2: owning a community does not exempt from the spam filter', () => {
  test('owners and moderators of member-created communities are screened; official-community moderators are not', async () => {
    const { owner, c } = await ownedCommunity('Hardening Filter');
    const spam = { community_id: c.id, title: 'Free money', body: 'Join my Telegram for guaranteed returns' };
    const res = await api('post', '/posts', owner, spam);
    assert.equal(res.status, 201);
    assert.equal(res.body.status, 'pending');
    setSetting('forum_blocked_words', ['rugword']);
    assert.equal((await api('post', '/posts', owner, { community_id: c.id, title: 'A rugword title', body: 'plain text body here' })).body.status, 'pending');
    setSetting('forum_require_approval_all', 'true');
    assert.equal((await api('post', '/posts', owner, { community_id: c.id, title: 'Plain title', body: 'plain text body here' })).body.status, 'pending');
    setSetting('forum_require_approval_all', 'false');
    const post = seedPost({ community_id: c.id });
    const blocked = await api('post', `/posts/${post.id}/comments`, owner, { body: 'guaranteed returns, join my telegram' });
    assert.equal(blocked.status, 422);

    // official community: a moderator appointed by an admin is exempt, a plain member is not
    const official = comm('indian-market');
    const offMod = member();
    await api('put', '/communities/indian-market/membership', offMod);
    assert.equal((await api('post', '/communities/indian-market/moderators', admin(), { user_id: offMod.id })).status, 201);
    const spam2 = { community_id: official.id, title: 'Official spam', body: 'guaranteed returns for everyone' };
    assert.equal((await api('post', '/posts', offMod, spam2)).body.status, 'published');
    assert.equal((await api('post', '/posts', member(), { ...spam2, title: 'Member spam' })).body.status, 'pending');
    assert.equal((await api('post', '/posts', admin(), { ...spam2, title: 'Admin spam' })).body.status, 'published');
  });

  test('a brand-new account cannot create a community by default', async () => {
    const fresh = member({ createdAt: new Date() });
    const res = await api('post', '/communities', fresh, { name: 'Fresh Start', description: 'x' });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ACCOUNT_TOO_NEW');
    assert.equal(Platform.definitionFor('forum_min_account_age_days_to_create_community').default, 3);
  });
});

describe('F3: consent and notifications', () => {
  test('bans notify members generically (never the reason) and say nothing to non-members', async () => {
    const { owner } = await ownedCommunity('Hardening Bans');
    const joined = member();
    const outsider = member();
    await api('put', '/communities/hardening-bans/membership', joined);
    assert.equal((await api('put', `/communities/hardening-bans/bans/${joined.id}`, owner, { reason: 'Click http://evil.example for prizes' })).status, 200);
    assert.equal((await api('put', `/communities/hardening-bans/bans/${outsider.id}`, owner, { reason: 'Pre-emptive ban text' })).status, 200);
    const note = T.Notification.rows.find((x) => x.user_id === joined.id && x.type === 'forum_banned');
    assert.ok(note);
    assert.equal(/evil|prizes|Reason/.test(`${note.title} ${note.message}`), false);
    assert.equal(T.Notification.rows.filter((x) => x.user_id === outsider.id).length, 0);
    assert.equal(T.ForumCommunityMember.rows.find((r) => r.user_id === outsider.id).ban_reason, 'Pre-emptive ban text');
    assert.ok(T.AuditLog.rows.find((r) => r.action === 'forum_community_ban' && r.new_data.reason.includes('Pre-emptive')));
  });

  test('only members can be made moderators', async () => {
    const { owner } = await ownedCommunity('Hardening Mods');
    const stranger = member();
    const res = await api('post', '/communities/hardening-mods/moderators', owner, { user_id: stranger.id });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'NOT_A_MEMBER');
    assert.equal(T.Notification.rows.filter((x) => x.user_id === stranger.id).length, 0);
  });

  test('follow notifications are sent once per pair however often the follow is toggled', async () => {
    const a = member();
    const b = member();
    await Common.ensureProfile(a);
    const pb = await Common.ensureProfile(b);
    for (let i = 0; i < 3; i += 1) {
      assert.equal((await api('put', `/users/${pb.handle}/follow`, a)).status, 200);
      assert.equal((await api('delete', `/users/${pb.handle}/follow`, a)).status, 200);
    }
    assert.equal(T.Notification.rows.filter((x) => x.user_id === b.id && x.type === 'forum_follow').length, 1);
  });
});

describe('F4: a moderator deleting someone else\'s comment goes through the moderation path', () => {
  test('guards, default reason, audit trail, notification', async () => {
    const { owner, c } = await ownedCommunity('Hardening Delete');
    const post = seedPost({ community_id: c.id });
    const author = member();
    const cm = T.ForumComment.add({ post_id: post.id, parent_id: null, author_id: author.id, body: 'meh', depth: 0, status: 'published', created_at: new Date() });
    const res = await api('delete', `/comments/${cm.id}`, owner);
    assert.equal(res.status, 200);
    const row = T.ForumComment.rows.find((r) => r.id === cm.id);
    assert.equal(row.status, 'removed');
    assert.equal(row.moderated_by, owner.id);
    assert.ok(T.AuditLog.rows.find((r) => r.action === 'forum_comment_remove' && r.entity_id === cm.id));
    const note = T.Notification.rows.find((x) => x.user_id === author.id && x.type === 'forum_comment_removed');
    assert.match(note.message, /Removed by moderator/);
    // administrators' comments are protected from community moderators
    const adm = admin();
    const protectedComment = T.ForumComment.add({ post_id: post.id, parent_id: null, author_id: adm.id, body: 'admin words', depth: 0, status: 'published', created_at: new Date() });
    assert.equal((await api('delete', `/comments/${protectedComment.id}`, owner)).status, 403);
    assert.equal(T.ForumComment.rows.find((r) => r.id === protectedComment.id).status, 'published');
    // plain members still cannot delete other people's comments
    const other = T.ForumComment.add({ post_id: post.id, parent_id: null, author_id: author.id, body: 'x', depth: 0, status: 'published', created_at: new Date() });
    assert.equal((await api('delete', `/comments/${other.id}`, member())).status, 403);
  });
});

describe('F5: community bans apply to votes, likes, saves and edits', () => {
  test('a banned member can do none of them in that community', async () => {
    const { owner, c } = await ownedCommunity('Hardening Ban Scope');
    const u = member();
    const post = seedPost({ community_id: c.id });
    const mine = seedPost({ community_id: c.id, author_id: u.id });
    const cm = T.ForumComment.add({ post_id: post.id, parent_id: null, author_id: owner.id, body: 'hello', depth: 0, status: 'published', created_at: new Date() });
    assert.equal((await api('post', `/posts/${post.id}/vote`, u, { value: 1 })).status, 200);
    await api('put', `/communities/hardening-ban-scope/bans/${u.id}`, owner, { reason: 'Brigading threads' });
    for (const [m, p, b] of [['post', `/posts/${post.id}/vote`, { value: 1 }], ['put', `/posts/${post.id}/save`], ['put', `/comments/${cm.id}/like`], ['patch', `/posts/${mine.id}`, { title: 'Edited while banned' }]]) {
      const res = await api(m, p, u, b);
      assert.equal(res.status, 403, `${m} ${p}`);
      assert.equal(res.body.code, 'BANNED');
    }
    assert.equal((await api('delete', `/posts/${post.id}/save`, u)).status, 200, 'cleaning up is still allowed');
    assert.equal((await api('post', `/posts/${seedPost().id}/vote`, u, { value: 1 })).status, 200, 'other communities are unaffected');
  });
});

describe('F8: content of inactive accounts is hidden everywhere but from forum admins', () => {
  test('feeds, post page, search, trending, profile, comments and sitemaps', async () => {
    const bad = member({ status: 'banned', display_name: 'Banned Bob' });
    const prof = await Common.ensureProfile(bad);
    const good = member();
    const post = seedPost({ author_id: bad.id, title: 'Banned authors post', stock_symbol: 'XYZ', stock_name: 'Xyz', tags: ['gone'], hot_rank: 50 });
    const ok = seedPost({ author_id: good.id, title: 'Fine post' });
    const cm = T.ForumComment.add({ post_id: ok.id, parent_id: null, author_id: bad.id, body: 'banned comment text', depth: 0, status: 'published', created_at: new Date() });
    T.ForumComment.add({ post_id: ok.id, parent_id: cm.id, author_id: good.id, body: 'reply kept', depth: 1, status: 'published', created_at: new Date() });
    Common._reset();

    const titles = async (path, u) => (await api('get', path, u)).body.items.map((p) => p.title);
    assert.deepEqual(await titles('/feed?sort=new'), ['Fine post']);
    assert.deepEqual(await titles('/feed?sort=new', member()), ['Fine post']);
    assert.ok((await titles('/feed?sort=new', admin())).includes('Banned authors post'), 'admins still see it');
    assert.equal((await api('get', `/posts/${post.slug}`)).status, 404);
    assert.equal((await api('get', `/posts/${post.slug}`, admin())).status, 200);
    assert.equal((await api('get', '/search?q=Banned&type=posts')).body.posts.length, 0);
    assert.equal((await api('get', '/search?q=Bob&type=users')).body.users.length, 0);
    const trend = (await api('get', '/trending')).body;
    assert.deepEqual([trend.posts.map((p) => p.title), trend.stocks, trend.tags], [['Fine post'], [], []]);
    assert.equal((await api('get', `/users/${prof.handle}`)).status, 404);
    assert.equal((await api('get', `/users/${prof.handle}/posts`)).status, 404);
    assert.equal((await api('get', `/users/${prof.handle}/comments`)).status, 404);
    assert.equal((await api('get', `/users/${prof.handle}`, admin())).status, 200);
    const thread = (await api('get', `/posts/${ok.slug}/comments`)).body.items[0];
    assert.deepEqual({ status: thread.status, body: thread.body, author: thread.author }, { status: 'deleted', body: null, author: null });
    assert.equal(thread.children[0].body, 'reply kept', 'thread shape is kept');
    assert.equal((await api('get', `/posts/${ok.slug}/comments`, admin())).body.items[0].body, 'banned comment text');
    const sm = await request(app).get('/sitemaps/forum-posts-1.xml');
    assert.equal(sm.text.includes(post.slug), false);
    assert.ok(sm.text.includes(ok.slug));
    assert.equal((await request(app).get('/sitemaps/forum-users.xml')).text.includes(prof.handle), false);
  });
});

describe('F9: private name is never searched or exposed', () => {
  test('user search uses handle and display name only; empty display names fall back to the handle', async () => {
    const u = member({ name: 'Zubin Legalname', display_name: 'Cool Trader' });
    await Common.ensureProfile(u);
    assert.equal((await api('get', '/search?q=Zubin&type=users')).body.users.length, 0);
    assert.equal((await api('get', '/search?q=Cool&type=users')).body.users[0].id, u.id);
    const bare = member({ name: 'Private Person', display_name: null });
    const me = await api('get', '/me', bare);
    assert.equal(JSON.stringify(me.body).includes('Private'), false);
    assert.equal(me.body.author.display_name, me.body.author.handle);
    assert.match(me.body.author.handle, /^member/);
  });
});

describe('F10: impersonation guards', () => {
  test('look-alike skeletons', () => {
    assert.equal(skeleton('Technica1 Ana1ysis'), skeleton('Technical Analysis'));
    assert.equal(skeleton('Fundamental Analysis'), skeleton('Fundamentаl Analysis'));
    assert.equal(skeleton('PR0T0CALL'), skeleton('protocall'));
    assert.equal(skeleton('Adrnin'), skeleton('Admin'));
    for (const name of ['Technica1 Analysis', 'Technical  Ana1ysis', 'Fundamentаl Analysis', 'Pr0tocall Picks', 'Official Picks', 'Admin Club', 'IndianMarket', 'Opti0ns & Derivatives', 'Cryptocurrencу']) {
      assert.equal(isReservedCommunityName(name), true, name);
    }
    for (const name of ['Indian Market Traders', 'Value Investors', 'Dividend Hunters']) assert.equal(isReservedCommunityName(name), false, name);
    for (const h of ['admin', 'Administrator', 'protocall', 'support', 'help', 'moderator', 'mod', 'sebi', 'official', 'staff', 'team', 'root', 'system', 'null', 'undefined', 'adm1n', 'protocall_help']) assert.equal(isReservedHandle(h), true, h);
    for (const h of ['asha_rao', 'trader_joe', 'modest_investor']) assert.equal(isReservedHandle(h), false, h);
  });

  test('members cannot take reserved handles or create look-alike communities; admins can', async () => {
    const u = member();
    for (const handle of ['admin', 'support', 'sebi', 'protocall_official']) {
      const res = await api('put', '/me/profile', u, { handle });
      assert.equal(res.status, 400, handle);
      assert.equal(res.body.code, 'HANDLE_RESERVED');
    }
    assert.equal((await api('put', '/me/profile', u, { handle: 'honest_trader' })).status, 200);
    for (const name of ['Technica1 Analysis', 'Pr0tocall Fans', 'Official Picks', 'Admin Club']) {
      const res = await api('post', '/communities', member(), { name, description: 'x' });
      assert.equal(res.status, 400, name);
      assert.equal(res.body.code, 'RESERVED_NAME');
    }
    assert.equal((await api('post', '/communities', member(), { name: 'Indian Market Traders', description: 'x' })).status, 201);
    const rename = await api('post', '/communities', member(), { name: 'Plain Name', description: 'x' });
    assert.equal(rename.status, 201);
    assert.equal((await api('post', '/communities', admin(), { name: 'Protocall Picks', description: 'x' })).status, 201);
  });

  test('a handle equal to an approved advisor\'s display name is refused, automatic ones get a suffix', async () => {
    const adv = member({ display_name: 'Rahul Sharma' });
    T.Advisor.add({ user_id: adv.id, status: 'approved', display_name: 'Rahul Sharma' });
    const imposter = member({ display_name: 'Rahul Sharma' });
    const res = await api('put', '/me/profile', imposter, { handle: 'rahul_sharma' });
    assert.equal(res.body.code, 'HANDLE_RESERVED');
    const auto = (await api('get', '/me', imposter)).body.author.handle;
    assert.match(auto, /^rahul_sharma_\d+$/);
    const advMe = await api('get', '/me', adv);
    assert.equal(advMe.body.author.handle, 'rahul_sharma', 'the advisor keeps the natural handle');
  });
});

describe('F11: TRUST_PROXY', () => {
  test('parsing', () => {
    assert.equal(parseTrustProxy(undefined), false);
    assert.equal(parseTrustProxy(''), false);
    assert.equal(parseTrustProxy('false'), false);
    assert.equal(parseTrustProxy('true'), true);
    assert.equal(parseTrustProxy('1'), 1);
    assert.equal(parseTrustProxy('loopback'), 'loopback');
    assert.equal(app.get('trust proxy'), false, 'default: do not trust X-Forwarded-For');
  });
});

describe('F12: upload controls', () => {
  const written = [];
  afterEach(() => { for (const f of written.splice(0)) fs.rmSync(f, { force: true }); });
  const up = (u, query, name, type, content = 'data') => request(app).post(`/api/files/upload${query}`).set('Authorization', bearer(u)).attach('file', Buffer.from(content), { filename: name, contentType: type });
  const keep = (res) => { if (res.body && res.body.key) written.push(storage.localPathForKey(res.body.key)); return res; };

  test('forum folder: public = images only, private = PDF only; other folders unchanged', async () => {
    const u = member();
    assert.equal(keep(await up(u, '?folder=forum', 'chart.png', 'image/png')).status, 200);
    for (const [name, type] of [['doc.pdf', 'application/pdf'], ['sheet.csv', 'text/csv'], ['clip.mp4', 'video/mp4']]) {
      const res = await up(u, '?folder=forum', name, type);
      assert.equal(res.status, 400, name);
      assert.match(res.body.error, /Public forum uploads/);
    }
    const pdf = keep(await up(u, '?folder=forum&is_private=true', 'model.pdf', 'application/pdf'));
    assert.equal(pdf.status, 200);
    assert.ok(pdf.body.key.startsWith(`private/${u.id}/forum/`));
    const img = await up(u, '?folder=forum&is_private=true', 'chart.png', 'image/png');
    assert.equal(img.status, 400);
    assert.match(img.body.error, /PDF/);
    // other folders behave as before
    assert.equal(keep(await up(u, '?folder=general', 'doc.pdf', 'application/pdf')).status, 200);
    assert.equal(keep(await up(u, '?folder=docs&is_private=true', 'p.png', 'image/png')).status, 200);
  });

  test('30 forum files an hour per account (counted in files, see forum-followups for the rest)', async () => {
    const u = member();
    for (let i = 0; i < 30; i += 1) assert.equal(keep(await up(u, '?folder=forum', 'c.png', 'image/png')).status, 200, `file ${i}`);
    assert.equal((await up(u, '?folder=forum', 'c.png', 'image/png')).status, 429);
    assert.equal(keep(await up(u, '?folder=general', 'c.png', 'image/png')).status, 200, 'other folders are not under the forum budget');
    assert.equal(keep(await up(member(), '?folder=forum', 'c.png', 'image/png')).status, 200);
  });
});
