const { test, describe, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const request = require('supertest');
const { app, db, USERS, bearer } = require('./helpers');
const { installForumDb } = require('./forumFake');
const Common = require('../src/services/ForumCommon');
const Platform = require('../src/services/PlatformSettingsService');
const Discovery = require('../src/services/ForumDiscoveryService');
const Posts = require('../src/services/ForumPostService');
const Moderation = require('../src/services/ModerationService');

// Social Forum API: authz matrix, visibility, validation, votes, comments,
// moderation, reports, notifications, feeds. All tables are in-memory fakes.

let T;
const OLD = new Date('2024-01-01T00:00:00Z');
const uid = () => crypto.randomUUID();

/** A fresh member (fresh rate-limit buckets), registered in the fake users table. */
function member(over = {}) {
  const id = uid();
  const u = { id, name: `Member ${id.slice(0, 4)}`, display_name: `Member ${id.slice(0, 4)}`, email: `${id}@example.test`, app_role: 'user', role: 'user', status: 'active', createdAt: OLD, ...over };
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
const newPost = (u, over = {}) => api('post', '/posts', u, { community_id: comm().id, title: 'Reliance quarterly view', body: 'The quarter looked solid to me because margins held.', post_type: 'stock_analysis', ...over });
const setSetting = (key, value) => {
  T.PlatformSetting.add({ key, value: typeof value === 'string' ? value : JSON.stringify(value) });
  Platform.invalidate();
};
let n = 0;
function seedPost(over = {}) {
  n += 1;
  const when = new Date(Date.now() - n * 60000);
  return T.ForumPost.add({
    slug: `seed-post-${n}`, community_id: comm().id, author_id: over.author_id || member().id, title: `Seed post ${n}`, body: 'seeded body text',
    post_type: 'general_opinion', visibility: 'everyone', status: 'published', score: 0, upvotes: 0, downvotes: 0, comment_count: 0,
    view_count: 0, hot_rank: 0, tags: [], links: [], attachments: [], published_at: when, created_at: when, ...over,
  });
}

beforeEach(async () => {
  Common._reset();
  Platform.__reset();
  Discovery._resetCache();
  Posts._resetViews();
  Moderation._resetSchema();
  T = installForumDb(mock, db);
  for (const u of Object.values(USERS)) T.User.add({ ...u, name: u.email.split('@')[0], display_name: u.email.split('@')[0], createdAt: OLD });
  await Common.ensureOfficialCommunities();
});
afterEach(() => mock.restoreAll());

describe('gating, auth and schema', () => {
  test('meta options are public and match the contract', async () => {
    const res = await api('get', '/meta/options');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.limits, { title_max: 300, body_max: 20000, comment_max: 5000, tags_max: 5, links_max: 5, attachments_max: 5, attachment_bytes: 5242880 });
    assert.ok(res.body.post_types.includes('trading_idea'));
    assert.deepEqual(res.body.report_reasons, ['spam', 'misleading', 'manipulation', 'harassment', 'private_info', 'other']);
  });

  test('missing forum tables answer 503 MIGRATION_PENDING (meta still works)', async () => {
    mock.method(db.sequelize.getQueryInterface(), 'describeTable', async () => { throw new Error("Table 'x.forum_posts' doesn't exist"); });
    Common._reset();
    const res = await api('get', '/feed');
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'MIGRATION_PENDING');
    assert.equal((await api('get', '/meta/options')).status, 200);
  });

  test('a query failing on a missing table is also a 503, other errors are generic 500s', async () => {
    mock.method(db.ForumCommunity, 'findAll', async () => { throw new Error("Table 'forum_communities' doesn't exist"); });
    assert.equal((await api('get', '/communities')).body.code, 'MIGRATION_PENDING');
    mock.restoreAll();
    mock.method(db.ForumCommunity, 'findAll', async () => { throw new Error('boom secret detail'); });
    const res = await api('get', '/communities');
    assert.equal(res.status, 500);
    assert.deepEqual(res.body, { error: 'Internal server error' });
  });

  test('every write and private read needs a session', async () => {
    const id = uid();
    const calls = [
      ['post', '/posts'], ['patch', `/posts/${id}`], ['delete', `/posts/${id}`], ['post', `/posts/${id}/vote`], ['put', `/posts/${id}/save`],
      ['post', `/posts/${id}/comments`], ['patch', `/comments/${id}`], ['delete', `/comments/${id}`], ['put', `/comments/${id}/like`],
      ['post', `/comments/${id}/pin`], ['put', '/users/someone/follow'], ['put', '/me/profile'], ['get', '/me'], ['post', '/communities'],
      ['put', '/communities/indian-market/membership'], ['put', '/communities/indian-market/favourite'], ['post', '/reports'],
      ['get', '/feed/following'], ['get', '/feed/saved'], ['get', '/feed/mine'], ['get', '/feed/discussions'],
      ['get', '/mod/queue'], ['post', `/mod/posts/${id}`], ['post', `/mod/comments/${id}`], ['put', `/communities/indian-market/bans/${id}`],
      ['post', '/communities/indian-market/moderators'], ['get', '/admin/stats'], ['get', '/admin/settings'], ['put', '/admin/settings'],
    ];
    for (const [m, p] of calls) assert.equal((await api(m, p)).status, 401, `${m} ${p}`);
  });

  test('a suspended member is refused before any forum code runs', async () => {
    const u = member({ status: 'banned' });
    assert.equal((await newPost(u)).status, 403);
  });

  test('official communities are seeded once, idempotently', async () => {
    assert.equal(T.ForumCommunity.rows.length, 14);
    await Common.ensureOfficialCommunities();
    assert.equal(T.ForumCommunity.rows.length, 14);
    const c = comm('technical-analysis');
    assert.equal(c.is_official, true);
    assert.equal(c.created_by, null);
    assert.equal(c.name, 'Technical Analysis');
  });
});

describe('creating posts', () => {
  test('happy path: published immediately, whitelisted fields, server slug, author shape without email', async () => {
    const u = member();
    const res = await newPost(u, { status: 'published', score: 99, author_id: uid(), is_pinned: true, is_locked: true, view_count: 500, stock: { symbol: 'reliance', name: 'Reliance Industries', exchange: 'NSE' }, tags: ['#Results'], links: ['https://example.com/report'] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const b = res.body;
    assert.equal(b.status, 'published');
    assert.equal(b.score, 0);
    assert.equal(b.view_count, 0);
    assert.equal(b.is_pinned, false);
    assert.equal(b.is_locked, false);
    assert.equal(b.author.id, u.id);
    assert.match(b.slug, /^reliance-quarterly-view-[0-9a-f]{6}$/);
    assert.equal(b.url, `/forum/post/${b.slug}`);
    assert.deepEqual(b.stock, { symbol: 'RELIANCE', name: 'Reliance Industries', exchange: 'NSE' });
    assert.deepEqual(b.tags, ['results']);
    assert.deepEqual(b.links, ['https://example.com/report']);
    assert.equal(b.viewer.is_author, true);
    assert.equal(b.community.slug, 'indian-market');
    assert.ok(b.seo.canonical.endsWith(`/forum/post/${b.slug}`));
    assert.equal(JSON.stringify(b).includes('@example.test'), false, 'no email anywhere');
    assert.equal(comm().post_count, 1);
    assert.equal(T.ForumProfile.rows.filter((p) => p.user_id === u.id).length, 1, 'profile auto-created');
    assert.equal(T.ForumTag.rows.find((t) => t.tag === 'results').use_count, 1);
  });

  test('validation errors are 400 with a message', async () => {
    const u = member();
    const bad = [
      { community_id: undefined }, { community_id: 'nope' }, { title: 'ab' }, { title: 'x'.repeat(301) }, { body: '' }, { body: 'x'.repeat(20001) },
      { post_type: 'meme' }, { visibility: 'private' }, { tags: ['a', 'b', 'c', 'd', 'e', 'f'] }, { links: ['ftp://x.test'] },
      { attachments: Array.from({ length: 6 }, (_, i) => `public/forum/${i}-a.png`) }, { stock: { symbol: 'no spaces' } }, { status: 'removed' },
    ];
    for (const over of bad) {
      const res = await newPost(u, over);
      assert.equal(res.status, 400, JSON.stringify(over).slice(0, 80));
      assert.ok(res.body.error);
    }
    assert.equal(T.ForumPost.rows.length, 0);
  });

  test('unknown or suspended communities are 404', async () => {
    const u = member();
    assert.equal((await newPost(u, { community_id: uid() })).status, 404);
    comm().status = 'suspended';
    assert.equal((await newPost(u)).status, 404);
  });

  test('attachments: public images and own PDFs accepted, others refused, private files hidden from guests', async () => {
    const u = member();
    const other = member();
    const img = 'public/forum/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa-chart.png';
    const doc = `private/${u.id}/forum/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb-model.pdf`;
    assert.equal((await newPost(u, { attachments: [`private/${other.id}/forum/x.pdf`] })).status, 400);
    const ok = await newPost(u, { attachments: [img, doc] });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.attachments.map((a) => a.kind), ['image', 'document']);
    assert.ok(ok.body.attachments[1].url.startsWith('/files/view/private/'));
    assert.equal(ok.body.has_attachments, true);
    const guest = await api('get', `/posts/${ok.body.slug}`);
    assert.deepEqual(guest.body.attachments.map((a) => a.kind), ['image'], 'private document only for signed-in viewers');
    assert.equal((await api('get', `/posts/${ok.body.slug}`, other)).body.attachments.length, 2);
  });

  test('drafts are private to the author until published', async () => {
    const u = member();
    const other = member();
    const d = await newPost(u, { status: 'draft', body: '' });
    assert.equal(d.status, 201);
    assert.equal(d.body.status, 'draft');
    assert.equal(comm().post_count, 0);
    assert.equal((await api('get', `/posts/${d.body.slug}`)).status, 404);
    assert.equal((await api('get', `/posts/${d.body.slug}`, other)).status, 404);
    assert.equal((await api('get', `/posts/${d.body.slug}`, admin())).status, 404, 'drafts: author only');
    assert.equal((await api('get', `/posts/${d.body.slug}`, u)).status, 200);
    assert.equal((await api('get', '/feed')).body.items.length, 0);
    assert.equal((await api('get', '/feed/mine?status=draft', u)).body.items.length, 1);
    const pub = await api('patch', `/posts/${d.body.id}`, u, { body: 'Now it has a body.', status: 'published' });
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    assert.equal(pub.body.status, 'published');
    assert.equal(pub.body.slug, d.body.slug, 'slug is immutable');
    assert.equal(comm().post_count, 1);
    assert.equal((await api('get', '/feed')).body.items.length, 1);
  });

  test('restricted communities need membership; community bans block posting', async () => {
    const owner = member();
    const created = await api('post', '/communities', owner, { name: 'Closed Club', description: 'Members only', type: 'restricted' });
    assert.equal(created.status, 201);
    const u = member();
    const body = { community_id: created.body.id, title: 'Hello club', body: 'First post' };
    const blocked = await api('post', '/posts', u, body);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'MEMBERS_ONLY');
    assert.equal((await api('put', '/communities/closed-club/membership', u)).status, 200);
    assert.equal((await api('post', '/posts', u, body)).status, 201);
    const ban = await api('put', `/communities/closed-club/bans/${u.id}`, owner, { reason: 'Spamming the club' });
    assert.equal(ban.status, 200, JSON.stringify(ban.body));
    const after = await api('post', '/posts', u, { ...body, title: 'Again please' });
    assert.equal(after.status, 403);
    assert.equal(after.body.code, 'BANNED');
    assert.equal((await api('put', '/communities/closed-club/membership', u)).status, 403, 'a banned member cannot rejoin');
    assert.equal((await api('delete', `/communities/closed-club/bans/${u.id}`, owner)).status, 200);
    assert.equal((await api('put', '/communities/closed-club/membership', u)).status, 200);
  });

  test('max_posts_per_day is enforced (429) but not for admins', async () => {
    setSetting('forum_max_posts_per_day', '1');
    const u = member();
    assert.equal((await newPost(u)).status, 201);
    const res = await newPost(u, { title: 'A second one today', body: 'Different text entirely here.' });
    assert.equal(res.status, 429);
    assert.equal(res.body.code, 'POST_LIMIT');
    const a = admin();
    assert.equal((await newPost(a)).status, 201);
    assert.equal((await newPost(a, { title: 'Admin second', body: 'Another admin text.' })).status, 201);
  });
});

describe('approval queue (spam filter)', () => {
  test('a flagged post is pending, recorded, hidden, and moderators are told', async () => {
    const owner = member();
    const c = await api('post', '/communities', owner, { name: 'Moderated Place', description: 'x' });
    const u = member();
    const res = await api('post', '/posts', u, { community_id: c.body.id, title: 'Free money here', body: 'Join my Telegram for guaranteed returns' });
    assert.equal(res.status, 201);
    assert.equal(res.body.status, 'pending');
    assert.equal(res.body.notice, 'Your post is awaiting review');
    const row = T.ForumPost.rows[0];
    assert.match(row.review_reason, /pump_and_dump/);
    assert.equal(row.published_at !== null, true);
    assert.equal(T.ForumCommunity.rows.find((x) => x.id === c.body.id).post_count, 0);
    assert.equal((await api('get', `/posts/${res.body.slug}`)).status, 404, 'guest');
    assert.equal((await api('get', `/posts/${res.body.slug}`, member())).status, 404, 'other member');
    assert.equal((await api('get', `/posts/${res.body.slug}`, u)).status, 200, 'author');
    assert.equal((await api('get', `/posts/${res.body.slug}`, owner)).status, 200, 'community moderator');
    assert.equal((await api('get', `/posts/${res.body.slug}`, admin())).status, 200, 'admin');
    assert.equal((await api('get', '/feed')).body.items.length, 0);
    assert.equal((await api('get', '/feed/mine', u)).body.items[0].status, 'pending');
    const note = T.Notification.rows.find((x) => x.user_id === owner.id && x.type === 'forum_post_pending');
    assert.ok(note, 'moderator notified');

    // approval
    const queue = await api('get', '/mod/queue?community=moderated-place', owner);
    assert.equal(queue.status, 200);
    assert.equal(queue.body.pending_posts.length, 1);
    assert.match(queue.body.pending_posts[0].review_reason, /pump_and_dump/);
    const refused = await api('post', `/mod/posts/${res.body.id}`, owner, { action: 'approve' });
    assert.equal(refused.status, 403, 'held by platform rules: only admins release it in a member community');
    assert.equal(refused.body.code, 'ADMIN_APPROVAL_REQUIRED');
    const ok = await api('post', `/mod/posts/${res.body.id}`, admin(), { action: 'approve' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.status, 'published');
    assert.equal((await api('get', `/posts/${res.body.slug}`)).status, 200);
    assert.equal(T.ForumCommunity.rows.find((x) => x.id === c.body.id).post_count, 1);
    const approved = T.Notification.rows.find((x) => x.user_id === u.id && x.type === 'forum_post_approved');
    assert.ok(approved);
    assert.equal(approved.action_url, `/forum/post/${res.body.slug}`);
    assert.equal((await api('post', `/mod/posts/${res.body.id}`, admin(), { action: 'approve' })).status, 409, 'not pending any more');
  });

  test('new accounts, require_approval_all and blocked words hold posts; admins are exempt', async () => {
    const fresh = member({ createdAt: new Date() });
    assert.equal((await newPost(fresh)).body.status, 'pending');
    assert.equal((await newPost(member())).body.status, 'published');
    setSetting('forum_require_approval_all', 'true');
    assert.equal((await newPost(member(), { title: 'Everything is held', body: 'plain text here' })).body.status, 'pending');
    assert.equal((await newPost(admin(), { title: 'Admin is exempt', body: 'plain text here' })).body.status, 'published');
    setSetting('forum_require_approval_all', 'false');
    setSetting('forum_blocked_words', ['scamcoin']);
    assert.equal((await newPost(member(), { title: 'Buy ScamCoin now', body: 'plain text here' })).body.status, 'pending');
  });

  test('the same post twice is held as a duplicate', async () => {
    const u = member();
    assert.equal((await newPost(u)).body.status, 'published');
    const again = await newPost(u);
    assert.equal(again.body.status, 'pending');
    assert.match(T.ForumPost.rows[1].review_reason, /duplicate/);
  });

  test('editing a published post into spam sends it back for review', async () => {
    const u = member();
    const p = await newPost(u);
    const res = await api('patch', `/posts/${p.body.id}`, u, { body: 'now join my telegram for guaranteed returns' });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'pending');
    assert.equal(comm().post_count, 0);
  });
});

describe('editing and deleting posts', () => {
  test('only the author edits; edited_at is set; the slug never changes; removed posts are locked', async () => {
    const u = member();
    const p = await newPost(u);
    const other = member();
    assert.equal((await api('patch', `/posts/${p.body.id}`, other, { title: 'Hijacked title' })).status, 404);
    assert.equal((await api('patch', `/posts/${p.body.id}`, admin(), { title: 'Hijacked title' })).status, 404, 'even admins use the mod routes');
    const res = await api('patch', `/posts/${p.body.id}`, u, { title: 'Updated title', body: 'Updated body', score: 50, author_id: other.id, status: 'draft' });
    assert.equal(res.status, 400, 'a published post cannot go back to draft');
    assert.equal(res.body.code, 'ALREADY_PUBLISHED');
    const ok = await api('patch', `/posts/${p.body.id}`, u, { title: 'Updated title', score: 50, author_id: other.id, slug: 'new-slug' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.title, 'Updated title');
    assert.equal(ok.body.slug, p.body.slug);
    assert.ok(ok.body.edited_at);
    assert.equal(ok.body.score, 0);
    assert.equal(ok.body.author.id, u.id);
    assert.equal(ok.body.community.id, comm().id);
    T.ForumPost.rows[0].status = 'removed';
    assert.equal((await api('patch', `/posts/${p.body.id}`, u, { title: 'Try again now' })).status, 409);
    assert.equal((await api('delete', `/posts/${p.body.id}`, u)).status, 403, 'a moderator-removed post cannot be deleted away');
  });

  test('author delete is soft, hides the post and recounts the community', async () => {
    const u = member();
    const p = await newPost(u);
    assert.equal(comm().post_count, 1);
    assert.equal((await api('delete', `/posts/${p.body.id}`, member())).status, 404);
    assert.equal((await api('delete', `/posts/${p.body.id}`, u)).status, 200);
    assert.equal(T.ForumPost.rows[0].status, 'deleted');
    assert.equal(comm().post_count, 0);
    assert.equal((await api('get', '/feed')).body.items.length, 0);
    assert.equal((await api('delete', `/posts/${p.body.id}`, u)).status, 404);
  });
});

describe('visibility', () => {
  test('followers-only posts: author, followers and admins only; excluded from guest feeds and search', async () => {
    const author = member();
    const follower = member();
    const stranger = member();
    const p = await newPost(author, { visibility: 'followers', title: 'Followers only note' });
    assert.equal(p.status, 201);
    assert.equal((await api('put', `/users/${T.ForumProfile.rows.find((x) => x.user_id === author.id).handle}/follow`, follower)).status, 200);
    const url = `/posts/${p.body.slug}`;
    assert.equal((await api('get', url)).status, 404, 'guest');
    assert.equal((await api('get', url, stranger)).status, 404, 'stranger');
    assert.equal((await api('get', url, follower)).status, 200, 'follower');
    assert.equal((await api('get', url, author)).status, 200, 'author');
    assert.equal((await api('get', url, admin())).status, 200, 'admin');
    assert.equal((await api('get', '/feed')).body.items.length, 0);
    assert.equal((await api('get', '/feed', stranger)).body.items.length, 0);
    assert.equal((await api('get', '/feed', follower)).body.items.length, 1);
    assert.equal((await api('get', '/feed/following', follower)).body.items.length, 1);
    assert.equal((await api('get', '/search?q=Followers&type=posts')).body.posts.length, 0);
    assert.equal((await api('get', '/search?q=Followers&type=posts', follower)).body.posts.length, 1);
    assert.equal((await api('get', `/posts/${p.body.slug}/comments`)).status, 404);
    assert.equal((await api('post', `/posts/${p.body.id}/vote`, stranger, { value: 1 })).status, 404);
    assert.equal((await api('post', `/posts/${p.body.id}/comments`, stranger, { body: 'hi' })).status, 404);
    // profile lists apply the same rule
    const handle = T.ForumProfile.rows.find((x) => x.user_id === author.id).handle;
    assert.equal((await api('get', `/users/${handle}/posts`)).body.items.length, 0);
    assert.equal((await api('get', `/users/${handle}/posts`, follower)).body.items.length, 1);
  });

  test('removed posts: author, community moderators and admins only', async () => {
    const u = member();
    const p = await newPost(u);
    T.ForumPost.rows[0].status = 'removed';
    assert.equal((await api('get', `/posts/${p.body.slug}`)).status, 404);
    assert.equal((await api('get', `/posts/${p.body.slug}`, member())).status, 404);
    assert.equal((await api('get', `/posts/${p.body.slug}`, u)).status, 200);
    assert.equal((await api('get', `/posts/${p.body.slug}`, admin())).status, 200);
  });

  test('posts of a suspended community disappear for everyone but admins', async () => {
    const u = member();
    const p = await newPost(u);
    comm().status = 'suspended';
    assert.equal((await api('get', `/posts/${p.body.slug}`)).status, 404);
    assert.equal((await api('get', '/feed')).body.items.length, 0);
    assert.equal((await api('get', '/communities/indian-market')).status, 404);
    assert.equal((await api('get', `/posts/${p.body.slug}`, admin())).status, 200);
  });
});

describe('feeds and cursor pagination', () => {
  test('every sort pages without gaps or duplicates and next_cursor ends at null', async () => {
    const authors = [member(), member(), member()];
    for (let i = 0; i < 7; i += 1) {
      seedPost({ author_id: authors[i % 3].id, score: i % 4, comment_count: (i * 3) % 5, hot_rank: (i % 5) + i / 10, published_at: new Date(Date.now() - i * 3600000) });
    }
    for (const sort of ['hot', 'new', 'top', 'discussed']) {
      const seen = [];
      let cursor = null;
      for (let guard = 0; guard < 10; guard += 1) {
        const res = await api('get', `/feed?sort=${sort}&t=all&limit=3${cursor ? `&cursor=${cursor}` : ''}`);
        assert.equal(res.status, 200, sort);
        assert.ok(res.body.items.length <= 3);
        seen.push(...res.body.items.map((p) => p.id));
        cursor = res.body.next_cursor;
        if (!cursor) break;
      }
      assert.equal(seen.length, 7, sort);
      assert.equal(new Set(seen).size, 7, `${sort}: no duplicates`);
    }
    const hot = (await api('get', '/feed?sort=hot')).body.items.map((p) => p.id);
    const expected = [...T.ForumPost.rows].sort((a, b) => b.hot_rank - a.hot_rank).map((r) => r.id);
    assert.deepEqual(hot, expected);
    const top = (await api('get', '/feed?sort=top&t=all')).body.items.map((p) => p.score);
    assert.deepEqual(top, [...top].sort((a, b) => b - a));
  });

  test('top honours the time window; filters by community, tag, stock and type; bad params are 400', async () => {
    seedPost({ score: 9, published_at: new Date(Date.now() - 40 * 86400000), title: 'Old banger' });
    seedPost({ score: 1, published_at: new Date(Date.now() - 3600000), title: 'Fresh', tags: ['ipo'], stock_symbol: 'TCS', post_type: 'bullish' });
    seedPost({ score: 5, community_id: comm('commodities').id, title: 'Gold view', tags: ['gold'] });
    const titles = async (q) => (await api('get', `/feed?${q}`)).body.items.map((p) => p.title);
    assert.deepEqual(await titles('sort=top&t=week&community=indian-market'), ['Fresh']);
    assert.equal((await titles('sort=top&t=all&community=indian-market')).length, 2);
    assert.deepEqual(await titles('tag=ipo'), ['Fresh']);
    assert.deepEqual(await titles('tag=%23IPO'), ['Fresh']);
    assert.deepEqual(await titles('stock=tcs'), ['Fresh']);
    assert.deepEqual(await titles('type=bullish'), ['Fresh']);
    assert.deepEqual(await titles('community=commodities'), ['Gold view']);
    for (const q of ['sort=wild', 't=forever', 'type=x', 'tag=bad%20tag', 'stock=%3Cb%3E', 'community=NOT%20A%20SLUG', 'cursor=garbage']) {
      assert.equal((await api('get', `/feed?${q}`)).status, 400, q);
    }
    assert.equal((await api('get', '/feed?community=nope-nope')).status, 404);
    assert.equal((await api('get', '/feed?limit=9999')).status, 200);
  });

  test('pinned posts lead the first page of a community feed only', async () => {
    seedPost({ title: 'Normal', score: 5 });
    seedPost({ title: 'Pinned', score: -3, is_pinned: true });
    const first = (await api('get', '/feed?community=indian-market&sort=top&t=all')).body.items.map((p) => p.title);
    assert.deepEqual(first, ['Pinned', 'Normal']);
    assert.equal((await api('get', '/feed?sort=top&t=all')).body.items.length, 2, 'global feed is not pinned-first');
  });

  test('summaries carry viewer state in batch (no per-row queries) only when signed in', async () => {
    const u = member();
    const p1 = seedPost();
    seedPost();
    await api('post', `/posts/${p1.id}/vote`, u, { value: 1 });
    await api('put', `/posts/${p1.id}/save`, u);
    const calls = { vote: 0, saved: 0, author: 0 };
    const v = db.ForumVote.findAll;
    const s = db.ForumSavedPost.findAll;
    const a = db.User.findAll;
    mock.method(db.ForumVote, 'findAll', (...x) => { calls.vote += 1; return v(...x); });
    mock.method(db.ForumSavedPost, 'findAll', (...x) => { calls.saved += 1; return s(...x); });
    mock.method(db.User, 'findAll', (...x) => { calls.author += 1; return a(...x); });
    const signed = await api('get', '/feed?sort=new', u);
    assert.deepEqual(calls, { vote: 1, saved: 1, author: 1 });
    const item = signed.body.items.find((x) => x.id === p1.id);
    assert.deepEqual(item.viewer, { vote: 1, saved: true, is_author: false, can_moderate: false, following_author: false });
    const guest = await api('get', '/feed?sort=new');
    assert.equal(guest.body.items[0].viewer, undefined);
    assert.deepEqual(Object.keys(guest.body.items[0].author).sort(), ['avatar_url', 'display_name', 'handle', 'id', 'role_label', 'verified']);
  });

  test('mine, saved and discussions feeds are personal', async () => {
    const u = member();
    const other = member();
    await newPost(u, { title: 'My own post' });
    const theirs = seedPost({ author_id: other.id, title: 'Theirs' });
    seedPost({ author_id: other.id, title: 'Unvisited' });
    await api('put', `/posts/${theirs.id}/save`, u);
    await api('post', `/posts/${theirs.id}/comments`, u, { body: 'I have thoughts on this' });
    assert.deepEqual((await api('get', '/feed/mine', u)).body.items.map((p) => p.title), ['My own post']);
    assert.deepEqual((await api('get', '/feed/saved', u)).body.items.map((p) => p.title), ['Theirs']);
    assert.deepEqual((await api('get', '/feed/discussions', u)).body.items.map((p) => p.title), ['Theirs']);
    assert.equal((await api('get', '/feed/mine?status=bogus', u)).status, 400);
    assert.equal((await api('get', '/feed/saved', other)).body.items.length, 0);
    await api('delete', `/posts/${theirs.id}/save`, u);
    assert.equal((await api('get', '/feed/saved', u)).body.items.length, 0);
  });
});

describe('votes', () => {
  test('idempotent, switchable, clearable; counters always equal the vote rows', async () => {
    const p = seedPost();
    const a = member();
    const b = member();
    const vote = (u, value) => api('post', `/posts/${p.id}/vote`, u, { value });
    assert.deepEqual((await vote(a, 1)).body, { score: 1, upvotes: 1, downvotes: 0, vote: 1 });
    assert.deepEqual((await vote(a, 1)).body, { score: 1, upvotes: 1, downvotes: 0, vote: 1 }, 'repeat is a no-op');
    assert.deepEqual((await vote(b, -1)).body, { score: 0, upvotes: 1, downvotes: 1, vote: -1 });
    assert.deepEqual((await vote(a, -1)).body, { score: -2, upvotes: 0, downvotes: 2, vote: -1 }, 'switch');
    assert.deepEqual((await vote(a, 0)).body, { score: -1, upvotes: 0, downvotes: 1, vote: 0 });
    assert.deepEqual((await vote(a, 0)).body, { score: -1, upvotes: 0, downvotes: 1, vote: 0 }, 'clearing twice is fine');
    assert.equal(T.ForumVote.rows.length, 1);
    const row = T.ForumPost.rows.find((r) => r.id === p.id);
    assert.deepEqual([row.score, row.upvotes, row.downvotes], [-1, 0, 1]);
  });

  test('parallel votes from many members stay consistent; a unique-key race falls back to update', async () => {
    const p = seedPost();
    const users = Array.from({ length: 8 }, () => member());
    const results = await Promise.all(users.map((u, i) => api('post', `/posts/${p.id}/vote`, u, { value: i % 3 === 0 ? -1 : 1 })));
    assert.ok(results.every((r) => r.status === 200));
    const ups = T.ForumVote.rows.filter((v) => v.value === 1).length;
    const downs = T.ForumVote.rows.filter((v) => v.value === -1).length;
    const row = T.ForumPost.rows.find((r) => r.id === p.id);
    assert.deepEqual([row.upvotes, row.downvotes, row.score], [ups, downs, ups - downs]);

    // someone else inserted the same (user, post) vote between our read and our insert
    const racer = member();
    const create = db.ForumVote.create;
    let first = true;
    mock.method(db.ForumVote, 'create', async (data, opts) => {
      if (first) { first = false; await create({ ...data, value: -1 }); }
      return create(data, opts);
    });
    const res = await api('post', `/posts/${p.id}/vote`, racer, { value: 1 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(T.ForumVote.rows.filter((v) => v.user_id === racer.id).length, 1);
    assert.equal(res.body.vote, 1);
  });

  test('validation, unknown and unreadable posts', async () => {
    const p = seedPost();
    const u = member();
    for (const value of [2, -2, 'up', null, undefined, 0.5]) assert.equal((await api('post', `/posts/${p.id}/vote`, u, { value })).status, 400, String(value));
    assert.equal((await api('post', `/posts/${uid()}/vote`, u, { value: 1 })).status, 404);
    assert.equal((await api('post', '/posts/not-a-uuid/vote', u, { value: 1 })).status, 404);
    const pending = seedPost({ status: 'pending' });
    assert.equal((await api('post', `/posts/${pending.id}/vote`, u, { value: 1 })).status, 404);
    assert.equal(T.ForumVote.rows.length, 0);
  });

  test('hot rank is refreshed with the score', async () => {
    const p = seedPost({ hot_rank: 0 });
    await api('post', `/posts/${p.id}/vote`, member(), { value: 1 });
    assert.ok(T.ForumPost.rows.find((r) => r.id === p.id).hot_rank > 0);
  });
});

describe('comments', () => {
  const comment = (u, postId, body = 'a thoughtful reply', parent_id) => api('post', `/posts/${postId}/comments`, u, { body, ...(parent_id ? { parent_id } : {}) });

  test('create, reply, notify, count; whitelisted; validation', async () => {
    const author = member();
    const p = seedPost({ author_id: author.id });
    const u = member();
    const top = await comment(u, p.id, 'first!  ');
    assert.equal(top.status, 201, JSON.stringify(top.body));
    assert.equal(top.body.depth, 0);
    assert.equal(top.body.body, 'first!');
    assert.equal(top.body.author.id, u.id);
    const reply = await comment(author, p.id, 'thanks for reading', top.body.id);
    assert.equal(reply.status, 201);
    assert.equal(reply.body.depth, 1);
    assert.equal(reply.body.parent_id, top.body.id);
    assert.equal(T.ForumPost.rows.find((r) => r.id === p.id).comment_count, 2);
    const n1 = T.Notification.rows.find((x) => x.user_id === author.id);
    assert.equal(n1.action_url, `/forum/post/${p.slug}#comment-${top.body.id}`);
    assert.equal(n1.type, 'forum_reply');
    const n2 = T.Notification.rows.find((x) => x.user_id === u.id);
    assert.equal(n2.action_url, `/forum/post/${p.slug}#comment-${reply.body.id}`);
    assert.equal(T.Notification.rows.filter((x) => x.user_id === author.id && x.actor === author.id).length, 0);
    // no self notification
    const mine = await comment(author, p.id, 'my own note');
    assert.equal(mine.status, 201);
    assert.equal(T.Notification.rows.filter((x) => x.user_id === author.id).length, 1);
    // whitelist
    const sneaky = await api('post', `/posts/${p.id}/comments`, u, { body: 'ok', author_id: author.id, like_count: 50, status: 'removed', is_pinned: true, depth: 0 });
    assert.equal(sneaky.body.author.id, u.id);
    assert.equal(sneaky.body.like_count, 0);
    assert.equal(sneaky.body.status, 'published');
    assert.equal(sneaky.body.is_pinned, false);
    for (const bad of [{ body: '' }, { body: '   ' }, { body: 'x'.repeat(5001) }, { body: 'hi', parent_id: 'x' }, {}]) {
      assert.equal((await api('post', `/posts/${p.id}/comments`, u, bad)).status, 400, JSON.stringify(bad).slice(0, 40));
    }
    assert.equal((await comment(u, p.id, 'hi', uid())).status, 404, 'parent must exist on this post');
    const other = seedPost();
    assert.equal((await comment(u, other.id, 'hi', top.body.id)).status, 404, 'parent from another post');
  });

  test('depth is capped at 6 levels below the top comment', async () => {
    const p = seedPost();
    const u = member();
    let parent;
    for (let depth = 0; depth <= 6; depth += 1) {
      const res = await comment(u, p.id, `level ${depth}`, parent);
      assert.equal(res.status, 201, `depth ${depth}`);
      assert.equal(res.body.depth, depth);
      parent = res.body.id;
    }
    const tooDeep = await comment(u, p.id, 'level 7', parent);
    assert.equal(tooDeep.status, 400);
    assert.equal(tooDeep.body.code, 'MAX_DEPTH');
  });

  test('locked posts refuse comments (moderators excepted); banned members cannot comment; hourly limit', async () => {
    const owner = member();
    const c = (await api('post', '/communities', owner, { name: 'Quiet Corner', description: 'x' })).body;
    const post = seedPost({ community_id: c.id, is_locked: true });
    const u = member();
    const locked = await comment(u, post.id);
    assert.equal(locked.status, 403);
    assert.equal(locked.body.code, 'LOCKED');
    assert.equal((await comment(owner, post.id, 'moderator note')).status, 201);
    post.is_locked = false;
    await api('put', `/communities/quiet-corner/bans/${u.id}`, owner, { reason: 'Rude in threads' });
    assert.equal((await comment(u, post.id)).body.code, 'BANNED');
    setSetting('forum_max_comments_per_hour', '2');
    const talker = member();
    assert.equal((await comment(talker, post.id, 'one')).status, 201);
    assert.equal((await comment(talker, post.id, 'two')).status, 201);
    const third = await comment(talker, post.id, 'three');
    assert.equal(third.status, 429);
    assert.equal(third.body.code, 'COMMENT_LIMIT');
  });

  test('spammy comments are refused with 422', async () => {
    const p = seedPost();
    const res = await comment(member(), p.id, 'Join my Telegram, guaranteed returns');
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'CONTENT_BLOCKED');
  });

  test('tree: paged top level, 3 nested levels inline, more_children, replies endpoint, placeholders', async () => {
    const p = seedPost();
    const u = member();
    const mk = (parent, i, extra = {}) => T.ForumComment.add({
      post_id: p.id, parent_id: parent ? parent.id : null, author_id: u.id, body: `c${i}`, depth: parent ? parent.depth + 1 : 0,
      like_count: 0, status: 'published', is_pinned: false, created_at: new Date(Date.now() + i * 1000), ...extra,
    });
    const tops = Array.from({ length: 4 }, (_, i) => mk(null, i));
    let chain = tops[0];
    const levels = [chain];
    for (let d = 1; d <= 5; d += 1) { chain = mk(chain, 10 + d); levels.push(chain); }
    const kids = Array.from({ length: 8 }, (_, i) => mk(tops[1], 30 + i));
    p.comment_count = 20;

    const page1 = await api('get', `/posts/${p.slug}/comments?sort=old&limit=2`);
    assert.equal(page1.status, 200);
    assert.equal(page1.body.items.length, 2);
    assert.ok(page1.body.next_cursor);
    const t0 = page1.body.items[0];
    assert.equal(t0.id, tops[0].id);
    // levels: t0 -> 1 -> 2 -> 3 inline; level 4 is not inlined but counted
    const l1 = t0.children[0]; const l2 = l1.children[0]; const l3 = l2.children[0];
    assert.equal(l1.depth, 1); assert.equal(l3.depth, 3);
    assert.deepEqual(l3.children, []);
    assert.equal(l3.more_children, 1);
    assert.equal(t0.more_children, 0);
    const t1 = page1.body.items[1];
    assert.equal(t1.children.length, 5);
    assert.equal(t1.more_children, 3);
    const page2 = await api('get', `/posts/${p.slug}/comments?sort=old&limit=2&cursor=${page1.body.next_cursor}`);
    assert.deepEqual(page2.body.items.map((c) => c.id), [tops[2].id, tops[3].id]);
    assert.equal(page2.body.next_cursor, null);

    const replies = await api('get', `/comments/${tops[1].id}/replies?sort=old&limit=5`);
    assert.equal(replies.body.items.length, 5);
    assert.ok(replies.body.next_cursor);
    const rest = await api('get', `/comments/${tops[1].id}/replies?sort=old&limit=5&cursor=${replies.body.next_cursor}`);
    assert.deepEqual(rest.body.items.map((c) => c.id), kids.slice(5).map((c) => c.id));

    // deleted / removed keep their place as placeholders; removed bodies only for moderators
    levels[1].status = 'deleted';
    levels[2].status = 'removed';
    const view = await api('get', `/posts/${p.slug}/comments?sort=old&limit=1`);
    const d1 = view.body.items[0].children[0];
    assert.deepEqual({ status: d1.status, body: d1.body, author: d1.author }, { status: 'deleted', body: null, author: null });
    const d2 = d1.children[0];
    assert.deepEqual({ status: d2.status, body: d2.body, author: d2.author }, { status: 'deleted', body: null, author: null });
    assert.equal(d2.children.length, 1, 'thread shape is kept');
    const asAdmin = await api('get', `/posts/${p.slug}/comments?sort=old&limit=1`, admin());
    assert.equal(asAdmin.body.items[0].children[0].children[0].status, 'removed');
    assert.equal(asAdmin.body.items[0].children[0].children[0].body, 'c12');
    assert.equal((await api('get', `/posts/${p.slug}/comments?sort=zzz`)).status, 400);
    assert.equal((await api('get', `/posts/${p.slug}/comments?cursor=bad`)).status, 400);
  });

  test('edit by author only; delete by author (deleted) or moderator (removed); counts follow', async () => {
    const owner = member();
    const c = (await api('post', '/communities', owner, { name: 'Edit Room', description: 'x' })).body;
    const post = seedPost({ community_id: c.id });
    const u = member();
    const other = member();
    const cm = (await comment(u, post.id, 'original words')).body;
    assert.equal((await api('patch', `/comments/${cm.id}`, other, { body: 'hijack' })).status, 404);
    const edited = await api('patch', `/comments/${cm.id}`, u, { body: 'edited words', like_count: 40, author_id: other.id });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.body, 'edited words');
    assert.ok(edited.body.edited_at);
    assert.equal(edited.body.like_count, 0);
    assert.equal((await api('patch', `/comments/${cm.id}`, u, { body: '' })).status, 400);
    assert.equal((await api('delete', `/comments/${cm.id}`, other)).status, 403);
    const second = (await comment(u, post.id, 'another one')).body;
    assert.equal(T.ForumPost.rows.find((r) => r.id === post.id).comment_count, 2);
    assert.equal((await api('delete', `/comments/${cm.id}`, u)).status, 200);
    assert.equal(T.ForumComment.rows.find((r) => r.id === cm.id).status, 'deleted');
    assert.equal((await api('delete', `/comments/${second.id}`, owner)).status, 200);
    assert.equal(T.ForumComment.rows.find((r) => r.id === second.id).status, 'removed');
    assert.equal(T.ForumPost.rows.find((r) => r.id === post.id).comment_count, 0);
    assert.equal((await api('patch', `/comments/${cm.id}`, u, { body: 'zombie' })).status, 404);
  });

  test('likes: idempotent, counted from rows; pin: post author or moderator, one per post, top level only', async () => {
    const author = member();
    const p = seedPost({ author_id: author.id });
    const a = member();
    const b = member();
    const c1 = (await comment(a, p.id, 'worth liking')).body;
    const c2 = (await comment(a, p.id, 'also worth it')).body;
    assert.deepEqual((await api('put', `/comments/${c1.id}/like`, b)).body, { liked: true, like_count: 1 });
    assert.deepEqual((await api('put', `/comments/${c1.id}/like`, b)).body, { liked: true, like_count: 1 });
    assert.deepEqual((await api('put', `/comments/${c1.id}/like`, a)).body, { liked: true, like_count: 2 });
    assert.deepEqual((await api('delete', `/comments/${c1.id}/like`, b)).body, { liked: false, like_count: 1 });
    assert.deepEqual((await api('delete', `/comments/${c1.id}/like`, b)).body, { liked: false, like_count: 1 });
    assert.equal(T.ForumVote.rows.length, 1);
    assert.equal((await api('put', `/comments/${uid()}/like`, b)).status, 404);

    assert.equal((await api('post', `/comments/${c1.id}/pin`, b)).status, 403);
    assert.equal((await api('post', `/comments/${c1.id}/pin`, author)).status, 200);
    assert.equal((await api('post', `/comments/${c2.id}/pin`, author)).status, 200);
    assert.deepEqual(T.ForumComment.rows.filter((r) => r.is_pinned).map((r) => r.id), [c2.id], 'one pinned per post');
    const reply = (await comment(b, p.id, 'a reply', c1.id)).body;
    assert.equal((await api('post', `/comments/${reply.id}/pin`, author)).status, 400);
    assert.equal((await api('post', `/comments/${c2.id}/pin`, author, { pinned: false })).body.pinned, false);
    await api('post', `/comments/${c1.id}/pin`, author);
    const list = await api('get', `/posts/${p.slug}/comments?sort=old`);
    assert.equal(list.body.items[0].id, c1.id, 'pinned comment leads the first page');
    assert.equal(list.body.items[0].is_pinned, true);
  });

  test('mentions notify the mentioned member once', async () => {
    const target = member();
    const profile = await Common.ensureProfile(target);
    const p = seedPost();
    await comment(member(), p.id, `hello @${profile.handle} what do you think`);
    const notes = T.Notification.rows.filter((x) => x.user_id === target.id && x.type === 'forum_mention');
    assert.equal(notes.length, 1);
    assert.equal(notes[0].action_url.startsWith(`/forum/post/${p.slug}#comment-`), true);
  });
});

describe('profiles and follows', () => {
  test('GET /me creates a unique handle from the display name; PUT /me/profile validates', async () => {
    const a = member({ display_name: 'Asha Rao' });
    const b = member({ display_name: 'Asha Rao' });
    const meA = await api('get', '/me', a);
    const meB = await api('get', '/me', b);
    assert.equal(meA.body.author.handle, 'asha_rao');
    assert.match(meB.body.author.handle, /^asha_rao_\d+$/);
    assert.deepEqual(meA.body.counts, { posts: 0, comments: 0, followers: 0, following: 0 });
    assert.deepEqual(meA.body.favourite_communities, []);
    assert.equal(meA.body.viewer.is_self, true);
    for (const handle of ['ab', 'Bad Handle', 'x'.repeat(31), 'no-dash']) assert.equal((await api('put', '/me/profile', a, { handle })).status, 400, handle);
    assert.equal((await api('put', '/me/profile', a, { handle: meB.body.author.handle })).status, 409);
    const ok = await api('put', '/me/profile', a, { handle: 'asha_invests', bio: 'Long-term investor', interests: ['Banking', 'IPOs'] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.author.handle, 'asha_invests');
    assert.equal(ok.body.bio, 'Long-term investor');
    assert.deepEqual(ok.body.interests, ['Banking', 'IPOs']);
    assert.equal((await api('put', '/me/profile', a, { bio: 'x'.repeat(501) })).status, 400);
    assert.equal(T.ForumProfile.rows.find((r) => r.user_id === a.id).user_id, a.id, 'user_id is never taken from the body');
    const pub = await api('get', '/users/asha_invests');
    assert.equal(pub.status, 200);
    assert.equal(pub.body.viewer, undefined);
    assert.equal(JSON.stringify(pub.body).includes('@example.test'), false);
    assert.equal((await api('get', '/users/nobody_here')).status, 404);
    assert.equal((await api('get', '/users/%3Cscript%3E')).status, 404);
  });

  test('approved advisors are labelled and verified; admins are labelled Admin', async () => {
    const adv = member();
    T.Advisor.add({ user_id: adv.id, status: 'approved' });
    const pending = member();
    T.Advisor.add({ user_id: pending.id, status: 'pending_approval' });
    const a = admin();
    const p1 = seedPost({ author_id: adv.id });
    const p2 = seedPost({ author_id: pending.id });
    const p3 = seedPost({ author_id: a.id });
    const items = (await api('get', '/feed?sort=new')).body.items;
    const by = (id) => items.find((i) => i.id === id).author;
    assert.deepEqual([by(p1.id).role_label, by(p1.id).verified], ['SEBI Registered Research Analyst', true]);
    assert.deepEqual([by(p2.id).role_label, by(p2.id).verified], ['Member', false]);
    assert.deepEqual([by(p3.id).role_label, by(p3.id).verified], ['Admin', false]);
  });

  test('follow / unfollow: idempotent, no self follow, notification once, lists and counts', async () => {
    const a = member();
    const b = member();
    const pa = await Common.ensureProfile(a);
    const pb = await Common.ensureProfile(b);
    assert.equal((await api('put', `/users/${pa.handle}/follow`, a)).status, 400);
    assert.deepEqual((await api('put', `/users/${pb.handle}/follow`, a)).body, { following: true, followers: 1 });
    assert.deepEqual((await api('put', `/users/${pb.handle}/follow`, a)).body, { following: true, followers: 1 });
    assert.equal(T.Notification.rows.filter((x) => x.user_id === b.id && x.type === 'forum_follow').length, 1);
    assert.equal(T.ForumFollow.rows.length, 1);
    assert.equal((await api('get', `/users/${pb.handle}`, a)).body.viewer.is_following, true);
    assert.equal((await api('get', `/users/${pb.handle}/followers`)).body.items[0].id, a.id);
    assert.equal((await api('get', `/users/${pa.handle}/following`)).body.items[0].id, b.id);
    assert.deepEqual((await api('delete', `/users/${pb.handle}/follow`, a)).body, { following: false, followers: 0 });
    assert.equal((await api('put', '/users/ghost_user/follow', a)).status, 404);
  });

  test('profile comments tab only lists comments on readable posts', async () => {
    const u = member();
    const prof = await Common.ensureProfile(u);
    const open = seedPost();
    const hidden = seedPost({ visibility: 'followers' });
    await api('post', `/posts/${open.id}/comments`, u, { body: 'visible remark' });
    T.ForumComment.add({ post_id: hidden.id, parent_id: null, author_id: u.id, body: 'secret remark', depth: 0, status: 'published', created_at: new Date() });
    const res = await api('get', `/users/${prof.handle}/comments`);
    assert.deepEqual(res.body.items.map((c) => c.body), ['visible remark']);
    assert.equal(res.body.items[0].post.slug, open.slug);
  });
});

describe('communities', () => {
  test('list, search, detail and the 14 official communities', async () => {
    const list = await api('get', '/communities?sort=name&limit=50');
    assert.equal(list.status, 200);
    assert.equal(list.body.items.length, 14);
    assert.equal(list.body.items[0].name, 'Commodities');
    const page = await api('get', '/communities?sort=name&limit=5');
    assert.equal(page.body.items.length, 5);
    assert.ok(page.body.next_cursor);
    assert.equal((await api('get', '/communities?q=derivatives')).body.items[0].slug, 'options-derivatives');
    assert.equal((await api('get', '/communities?q=%3Cx%3E')).status, 400);
    assert.equal((await api('get', '/communities?sort=zzz')).status, 400);
    const d = await api('get', '/communities/technical-analysis');
    assert.equal(d.body.is_official, true);
    assert.deepEqual(d.body.moderators, []);
    assert.equal(d.body.viewer, undefined);
    assert.equal((await api('get', '/communities/does-not-exist')).status, 404);
    assert.equal((await api('get', '/communities/Bad%20Slug')).status, 404);
  });

  test('any member creates a community and becomes owner; duplicates, validation and the setting', async () => {
    const u = member();
    const res = await api('post', '/communities', u, { name: 'Value Investors', description: 'Buy and hold', rules: [{ title: 'Be kind', body: 'Always' }], type: 'public', created_by: uid(), is_official: true, member_count: 999 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.slug, 'value-investors');
    assert.equal(res.body.is_official, false);
    assert.equal(res.body.member_count, 1);
    assert.deepEqual(res.body.viewer, { is_member: true, role: 'owner', is_banned: false });
    assert.equal(res.body.moderators[0].id, u.id);
    assert.equal(res.body.moderators[0].community_role, 'owner');
    assert.equal(T.ForumCommunity.rows.find((c) => c.slug === 'value-investors').created_by, u.id);
    assert.equal((await api('post', '/communities', member(), { name: 'Value Investors', description: 'dupe' })).status, 409);
    assert.equal((await api('post', '/communities', member(), { name: 'Other name', slug: 'value-investors' })).status, 409);
    assert.equal((await api('post', '/communities', member(), { name: 'x' })).status, 400);
    assert.equal((await api('post', '/communities', member(), { name: 'Fine Name', slug: 'NOT OK' })).status, 400);
    assert.equal((await api('post', '/communities', member(), { name: 'Fine Name', icon_key: 'https://evil.test/a.png' })).status, 400);
    assert.equal((await api('post', '/communities', member(), { name: 'Fine Name', rules: Array.from({ length: 11 }, () => ({ title: 't' })) })).status, 400);
    setSetting('forum_allow_community_creation', 'false');
    const off = await api('post', '/communities', member(), { name: 'Switched Off', description: 'x' });
    assert.equal(off.status, 403);
    assert.equal(off.body.code, 'CREATION_DISABLED');
    setSetting('forum_allow_community_creation', 'true');
    setSetting('forum_min_account_age_days_to_create_community', '30');
    assert.equal((await api('post', '/communities', member({ createdAt: new Date() }), { name: 'Too Soon', description: 'x' })).body.code, 'ACCOUNT_TOO_NEW');
  });

  test('join, leave, member counts, owner cannot leave, favourites', async () => {
    const owner = member();
    await api('post', '/communities', owner, { name: 'Join Me', description: 'x' });
    const u = member();
    assert.deepEqual((await api('put', '/communities/join-me/membership', u)).body, { is_member: true, member_count: 2 });
    assert.deepEqual((await api('put', '/communities/join-me/membership', u)).body, { is_member: true, member_count: 2 });
    assert.equal((await api('get', '/communities/join-me', u)).body.viewer.role, 'member');
    assert.deepEqual((await api('delete', '/communities/join-me/membership', u)).body, { is_member: false, member_count: 1 });
    assert.equal((await api('delete', '/communities/join-me/membership', owner)).body.code, 'OWNER_CANNOT_LEAVE');
    const fav = await api('put', '/communities/join-me/favourite', u);
    assert.equal(fav.body.favourite, true);
    assert.equal(fav.body.favourite_communities.length, 1);
    assert.deepEqual((await api('get', '/me', u)).body.favourite_communities, ['join-me']);
    assert.equal((await api('delete', '/communities/join-me/favourite', u)).body.favourite_communities.length, 0);
    assert.equal((await api('get', '/communities/join-me/members')).body.items.length, 1);
    assert.equal((await api('get', '/communities/join-me/members?role=moderator')).body.items[0].role, 'owner');
    assert.equal((await api('get', '/communities/join-me/members?role=admin')).status, 400);
  });

  test('editing: owner and moderators edit; only the owner renames; official communities are admin-only', async () => {
    const owner = member();
    const modUser = member();
    const rando = member();
    await api('post', '/communities', owner, { name: 'Edit Me', description: 'old' });
    await api('put', '/communities/edit-me/membership', modUser);
    await api('post', '/communities/edit-me/moderators', owner, { user_id: modUser.id });
    assert.equal((await api('patch', '/communities/edit-me', rando, { description: 'x' })).status, 403);
    assert.equal((await api('patch', '/communities/edit-me', modUser, { description: 'new text', is_official: true, created_by: uid(), member_count: 9, slug: 'hijack' })).status, 200);
    const row = T.ForumCommunity.rows.find((c) => c.name === 'Edit Me');
    assert.equal(row.description, 'new text');
    assert.equal(row.is_official, false);
    assert.equal(row.slug, 'edit-me');
    assert.notEqual(row.member_count, 9);
    assert.equal((await api('patch', '/communities/edit-me', modUser, { name: 'Renamed' })).status, 403);
    assert.equal((await api('patch', '/communities/edit-me', owner, { name: 'Renamed Place' })).status, 200);
    assert.equal((await api('patch', '/communities/edit-me', owner, { name: 'Commodities' })).body.code, 'RESERVED_NAME');
    await api('post', '/communities', member(), { name: 'Taken Name', description: 'x' });
    assert.equal((await api('patch', '/communities/edit-me', owner, { name: 'Taken Name' })).status, 409);
    assert.equal((await api('patch', '/communities/indian-market', owner, { description: 'mine now' })).status, 403);
    assert.equal((await api('patch', '/communities/indian-market', admin(), { description: 'admin edit' })).status, 200);
  });

  test('moderators: owner or admin adds and removes; moderators cannot appoint; limit', async () => {
    const owner = member();
    const m1 = member();
    const m2 = member();
    await api('post', '/communities', owner, { name: 'Mod Squad', description: 'x' });
    assert.equal((await api('post', '/communities/mod-squad/moderators', m1, { user_id: m2.id })).status, 403);
    assert.equal((await api('post', '/communities/mod-squad/moderators', owner, { user_id: 'bad' })).status, 400);
    assert.equal((await api('post', '/communities/mod-squad/moderators', owner, { user_id: uid() })).status, 404);
    assert.equal((await api('post', '/communities/mod-squad/moderators', owner, { user_id: m1.id })).body.code, 'NOT_A_MEMBER', 'consent: must be a member first');
    await api('put', '/communities/mod-squad/membership', m1);
    const added = await api('post', '/communities/mod-squad/moderators', owner, { user_id: m1.id });
    assert.equal(added.status, 201);
    assert.equal(added.body.moderators.length, 2);
    assert.ok(T.Notification.rows.find((x) => x.user_id === m1.id && x.type === 'forum_moderator'));
    assert.equal((await api('post', '/communities/mod-squad/moderators', m1, { user_id: m2.id })).status, 403, 'a moderator cannot appoint');
    assert.equal((await api('delete', `/communities/mod-squad/moderators/${m1.id}`, m1)).status, 403);
    assert.equal((await api('delete', `/communities/mod-squad/moderators/${owner.id}`, owner)).status, 404, 'the owner is not a removable moderator');
    assert.equal((await api('delete', `/communities/mod-squad/moderators/${m1.id}`, admin())).status, 200);
    assert.equal(T.ForumCommunityMember.rows.find((r) => r.user_id === m1.id).role, 'member');
    for (let i = 0; i < 10; i += 1) { const x = member(); await api('put', '/communities/mod-squad/membership', x); await api('post', '/communities/mod-squad/moderators', owner, { user_id: x.id }); }
    const extra = member();
    await api('put', '/communities/mod-squad/membership', extra);
    assert.equal((await api('post', '/communities/mod-squad/moderators', owner, { user_id: extra.id })).body.code, 'MODERATOR_LIMIT');
  });
});

describe('moderation authz matrix', () => {
  async function setup() {
    const owner = member();
    const modUser = member();
    const community = (await api('post', '/communities', owner, { name: 'Mod Test', description: 'x' })).body;
    await api('put', '/communities/mod-test/membership', modUser);
    await api('post', '/communities/mod-test/moderators', owner, { user_id: modUser.id });
    const author = member();
    const post = seedPost({ community_id: community.id, author_id: author.id });
    return { owner, modUser, community, author, post, plain: member() };
  }
  const act = (u, id, body) => api('post', `/mod/posts/${id}`, u, body);

  test('remove / approve / pin / lock: guests 401, members 403, foreign moderators 403, moderators, owner and admins allowed', async () => {
    const { owner, modUser, post, plain, author } = await setup();
    const foreign = member();
    await api('post', '/communities', foreign, { name: 'Elsewhere', description: 'x' });
    assert.equal((await act(null, post.id, { action: 'lock' })).status, 401);
    for (const u of [plain, author, foreign]) assert.equal((await act(u, post.id, { action: 'lock' })).status, 403);
    assert.equal((await act(modUser, post.id, { action: 'bogus' })).status, 400);
    assert.equal((await act(modUser, uid(), { action: 'lock' })).status, 404);
    const locked = await act(modUser, post.id, { action: 'lock' });
    assert.equal(locked.status, 200);
    assert.equal(locked.body.is_locked, true);
    assert.equal((await act(owner, post.id, { action: 'unlock' })).body.is_locked, false);
    assert.equal((await act(modUser, post.id, { action: 'pin' })).body.is_pinned, true);
    assert.equal((await act(admin(), post.id, { action: 'unpin' })).body.is_pinned, false);
    // remove needs a reason, notifies the author, closes reports, recounts
    assert.equal((await act(modUser, post.id, { action: 'remove' })).status, 400);
    assert.equal((await act(modUser, post.id, { action: 'remove', reason: 'ab' })).status, 400);
    const before = T.ForumCommunity.rows.find((c) => c.name === 'Mod Test').post_count;
    const removed = await act(modUser, post.id, { action: 'remove', reason: 'Pump and dump promotion' });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(removed.body.status, 'removed');
    assert.equal(before, 0, 'seeded rows bypass the counter');
    assert.equal(T.ForumCommunity.rows.find((c) => c.name === 'Mod Test').post_count, 0);
    assert.match(T.ForumPost.rows.find((r) => r.id === post.id).moderation_note, /Pump/);
    const note = T.Notification.rows.find((x) => x.user_id === author.id && x.type === 'forum_post_removed');
    assert.ok(note);
    assert.match(note.message, /Pump and dump/);
    assert.equal((await act(modUser, post.id, { action: 'remove', reason: 'again please' })).status, 409);
    assert.equal((await act(owner, post.id, { action: 'restore' })).body.status, 'published');
    assert.ok(T.AuditLog.rows.find((r) => r.action === 'forum_post_remove'));
  });

  test('a community moderator cannot remove an administrator\'s post; pin limit', async () => {
    const { modUser, community } = await setup();
    const adminPost = seedPost({ community_id: community.id, author_id: admin().id });
    assert.equal((await act(modUser, adminPost.id, { action: 'remove', reason: 'not allowed' })).status, 403);
    const posts = [seedPost({ community_id: community.id }), seedPost({ community_id: community.id }), seedPost({ community_id: community.id }), seedPost({ community_id: community.id })];
    for (const p of posts.slice(0, 3)) assert.equal((await act(modUser, p.id, { action: 'pin' })).status, 200);
    assert.equal((await act(modUser, posts[3].id, { action: 'pin' })).body.code, 'PIN_LIMIT');
  });

  test('official communities (no owner) are moderated by admins only', async () => {
    const p = seedPost();
    assert.equal((await act(member(), p.id, { action: 'lock' })).status, 403);
    assert.equal((await act(admin(), p.id, { action: 'lock' })).status, 200);
  });

  test('comment moderation: remove needs a reason; restore; non-moderators 403', async () => {
    const { modUser, community, post, plain, author } = await setup();
    const c = T.ForumComment.add({ post_id: post.id, parent_id: null, author_id: author.id, body: 'rude remark', depth: 0, status: 'published', created_at: new Date() });
    post.comment_count = 1;
    const call = (u, body) => api('post', `/mod/comments/${c.id}`, u, body);
    assert.equal((await call(plain, { action: 'remove', reason: 'rude' })).status, 403);
    assert.equal((await call(modUser, { action: 'remove' })).status, 400);
    assert.equal((await call(modUser, { action: 'zzz' })).status, 400);
    const removed = await call(modUser, { action: 'remove', reason: 'Abusive language' });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(removed.body.status, 'removed');
    assert.equal(T.ForumPost.rows.find((r) => r.id === post.id).comment_count, 0);
    assert.ok(T.Notification.rows.find((x) => x.user_id === author.id && x.type === 'forum_comment_removed'));
    assert.equal((await call(modUser, { action: 'restore' })).body.status, 'published');
    assert.equal(T.ForumPost.rows.find((r) => r.id === post.id).comment_count, 1);
    assert.ok(community);
  });

  test('community bans: moderators ban members, not owners, moderators (unless owner), admins or themselves', async () => {
    const { owner, modUser, plain } = await setup();
    const ban = (u, target, body = { reason: 'Repeated spam' }) => api('put', `/communities/mod-test/bans/${target}`, u, body);
    assert.equal((await ban(plain, modUser.id)).status, 403);
    assert.equal((await ban(modUser, owner.id)).status, 403);
    assert.equal((await ban(modUser, modUser.id)).status, 400);
    assert.equal((await ban(modUser, admin().id)).status, 403);
    assert.equal((await ban(owner, modUser.id)).status, 200, 'the owner may ban a moderator');
    assert.equal((await ban(modUser, plain.id, {})).status, 403, 'banned moderators lose their role');
    const m2 = member();
    assert.equal((await ban(owner, m2.id, {})).status, 400, 'reason required');
    assert.equal((await ban(owner, m2.id, { reason: 'ok reason', until: 'yesterday' })).status, 400);
    assert.equal((await ban(owner, m2.id, { reason: 'ok reason', until: new Date(Date.now() - 1000).toISOString() })).status, 400);
    assert.equal((await ban(owner, m2.id, { reason: 'ok reason', until: new Date(Date.now() + 10 * 365 * 86400000).toISOString() })).status, 400);
    const until = new Date(Date.now() + 7 * 86400000).toISOString();
    const ok = await ban(owner, m2.id, { reason: 'Cooling off', until });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.banned_until, until);
    assert.equal(T.Notification.rows.find((x) => x.user_id === m2.id && x.type === 'forum_banned'), undefined, 'no notification for someone who never joined');
    // expired bans no longer block
    T.ForumCommunityMember.rows.find((r) => r.user_id === m2.id).banned_until = new Date(Date.now() - 1000);
    assert.equal((await newPostIn(m2, 'mod-test')).status, 201);
    assert.equal((await api('delete', `/communities/mod-test/bans/${plain.id}`, owner)).status, 404, 'not banned');
  });

  async function newPostIn(u, slug) {
    return api('post', '/posts', u, { community_id: comm(slug) ? comm(slug).id : T.ForumCommunity.rows.find((c) => c.slug === slug).id, title: 'Back from a ban', body: 'Hello again everyone.' });
  }

  test('mod queue: pending posts and open reports of the moderator\'s own communities only', async () => {
    const { owner, modUser, community, post, author, plain } = await setup();
    const other = seedPost({ status: 'pending', title: 'Elsewhere pending' });
    const mine = seedPost({ community_id: community.id, status: 'pending', title: 'Mine pending', review_reason: 'new_account' });
    const rep = await api('post', '/reports', plain, { target_type: 'forum_post', target_id: post.id, reason: 'spam' });
    assert.equal(rep.status, 201, JSON.stringify(rep.body));
    const q = await api('get', '/mod/queue?community=mod-test', modUser);
    assert.equal(q.status, 200);
    assert.deepEqual(q.body.pending_posts.map((p) => p.title), ['Mine pending']);
    assert.equal(q.body.pending_posts[0].review_reason, 'new_account');
    assert.equal(q.body.reports.length, 1);
    assert.equal(q.body.reports[0].target_id, post.id);
    assert.equal(q.body.reports[0].community.slug, 'mod-test');
    assert.equal(q.body.reports[0].reporter_id, undefined, 'reporter identity is never exposed');
    assert.equal(JSON.stringify(q.body.reports).includes(plain.id), false);
    assert.equal((await api('get', '/mod/queue', modUser)).body.pending_posts.length, 1, 'no filter = all communities I moderate');
    assert.equal((await api('get', '/mod/queue?community=indian-market', modUser)).status, 403);
    assert.equal((await api('get', '/mod/queue', plain)).status, 403);
    assert.equal((await api('get', '/mod/queue?community=nope-nope', owner)).status, 404);
    const all = await api('get', '/mod/queue', admin());
    assert.deepEqual(all.body.pending_posts.map((p) => p.title).sort(), ['Elsewhere pending', 'Mine pending']);
    assert.ok(other && author);
    // removing the reported post closes the report
    await act(modUser, post.id, { action: 'remove', reason: 'Spam promotion' });
    assert.equal(T.ContentReport.rows[0].status, 'pending', 'a community moderator never resolves platform reports');
    assert.equal((await api('get', '/mod/queue?community=mod-test', modUser)).body.reports.length, 1);
    await act(admin(), post.id, { action: 'restore' });
    await act(admin(), post.id, { action: 'remove', reason: 'Spam promotion' });
    assert.equal(T.ContentReport.rows[0].status, 'resolved', 'an admin removal does');
    assert.equal((await api('get', '/mod/queue?community=mod-test', modUser)).body.reports.length, 0);
  });
});

describe('reports (Content Moderation integration)', () => {
  test('forum posts and comments are reported into content_reports with forum context', async () => {
    const author = member();
    const p = seedPost({ author_id: author.id, title: 'Questionable claims' });
    const c = T.ForumComment.add({ post_id: p.id, parent_id: null, author_id: author.id, body: 'Buy this now', depth: 0, status: 'published', created_at: new Date() });
    const rep = member();
    const r1 = await api('post', '/reports', rep, { target_type: 'forum_post', target_id: p.id, reason: 'misleading', note: 'Not true' });
    assert.equal(r1.status, 201, JSON.stringify(r1.body));
    assert.deepEqual(Object.keys(r1.body).sort(), ['created_at', 'duplicate', 'id', 'status']);
    const row = T.ContentReport.rows[0];
    assert.equal(row.target_type, 'forum_post');
    assert.equal(row.reason, 'misinformation');
    assert.equal(row.target_user_id, author.id);
    assert.equal(row.reporter_id, rep.id);
    assert.equal(row.severity, 'medium');
    assert.match(row.content_snapshot, /Questionable claims/);
    assert.equal(row.context.url, `/forum/post/${p.slug}`);
    assert.equal(row.context.community.slug, 'indian-market');
    // duplicate
    const dupe = await api('post', '/reports', rep, { target_type: 'forum_post', target_id: p.id, reason: 'spam' });
    assert.equal(dupe.status, 200);
    assert.equal(dupe.body.duplicate, true);
    assert.equal(T.ContentReport.rows.length, 1);
    // comment
    const r2 = await api('post', '/reports', rep, { target_type: 'forum_comment', target_id: c.id, reason: 'manipulation' });
    assert.equal(r2.status, 201);
    const crow = T.ContentReport.rows[1];
    assert.equal(crow.reason, 'manipulation');
    assert.equal(crow.severity, 'high');
    assert.equal(crow.context.url, `/forum/post/${p.slug}#comment-${c.id}`);
    assert.equal(crow.context.comment_id, c.id);
  });

  test('validation, own content, unreadable content, unknown ids', async () => {
    const author = member();
    const p = seedPost({ author_id: author.id });
    const hidden = seedPost({ visibility: 'followers' });
    const gone = seedPost({ status: 'removed' });
    const rep = member();
    const base = { target_type: 'forum_post', target_id: p.id, reason: 'spam' };
    assert.equal((await api('post', '/reports', rep, { ...base, target_type: 'user' })).status, 400, 'only forum targets here');
    assert.equal((await api('post', '/reports', rep, { ...base, reason: 'scam' })).status, 400, 'forum reasons only');
    assert.equal((await api('post', '/reports', rep, { ...base, reason: 'other' })).status, 400, 'other needs a note');
    assert.equal((await api('post', '/reports', rep, { ...base, target_id: 'x' })).status, 400);
    assert.equal((await api('post', '/reports', rep, { ...base, target_id: uid() })).status, 404);
    assert.equal((await api('post', '/reports', rep, { ...base, target_id: hidden.id })).status, 404, 'content the reporter cannot read');
    assert.equal((await api('post', '/reports', rep, { ...base, target_id: gone.id })).status, 404);
    const own = await api('post', '/reports', author, base);
    assert.equal(own.status, 400);
    assert.equal(own.body.code, 'SELF');
    assert.equal((await api('post', '/reports', rep, { ...base, reason: 'other', note: 'details here' })).status, 201);
    assert.equal(T.ContentReport.rows.length, 1);
  });

  test('an admin removing the report in Content Moderation removes the forum content and notifies the author', async () => {
    const author = member();
    const p = seedPost({ author_id: author.id, title: 'Reported post' });
    const c = T.ForumComment.add({ post_id: p.id, parent_id: null, author_id: author.id, body: 'reported words', depth: 0, status: 'published', created_at: new Date() });
    p.comment_count = 1;
    comm().post_count = 1;
    const rep = member();
    await api('post', '/reports', rep, { target_type: 'forum_post', target_id: p.id, reason: 'spam' });
    await api('post', '/reports', rep, { target_type: 'forum_comment', target_id: c.id, reason: 'harassment' });
    const [postReport, commentReport] = T.ContentReport.rows;
    const adm = USERS.admin;
    const live = await Moderation.getReport(postReport.id).catch(() => null);
    assert.ok(live === null || live.target.exists === true);
    const r1 = await Moderation.decide(postReport.id, 'remove_content', adm, { reason: 'Promotional spam' });
    assert.equal(r1.details.removed, true);
    assert.equal(T.ForumPost.rows.find((x) => x.id === p.id).status, 'removed');
    assert.equal(comm().post_count, 0);
    assert.match(T.Notification.rows.find((x) => x.user_id === author.id && x.type === 'content_removed').title, /post was removed/);
    const r2 = await Moderation.decide(commentReport.id, 'remove_content', adm, { reason: 'Abusive' });
    assert.equal(r2.details.removed, true);
    assert.equal(T.ForumComment.rows.find((x) => x.id === c.id).status, 'removed');
    assert.equal(T.ForumPost.rows.find((x) => x.id === p.id).comment_count, 0);
    assert.ok(T.Notification.rows.find((x) => x.user_id === author.id && /comment was removed/.test(x.title)));
    // idempotent: a second report on removed content changes nothing and sends no second notice
    const again = await Moderation.decide(postReport.id, 'remove_content', adm, { reason: 'x' }).catch((e) => e);
    assert.equal(again.status, 409);
  });

  test('existing report targets and reasons are unchanged', () => {
    assert.ok(['scam', 'harassment', 'hate', 'personal_info', 'inappropriate', 'misinformation', 'spam', 'other'].every((r) => r in Moderation.REASONS));
    assert.equal(Moderation.REASONS.manipulation, 'high');
  });
});

describe('search, trending and views', () => {
  test('search finds posts, communities, users and stocks; validates input; respects visibility', async () => {
    const u = member({ display_name: 'Vikram Mehta' });
    const prof = await Common.ensureProfile(u);
    seedPost({ title: 'HDFC Bank results review', stock_symbol: 'HDFCBANK', stock_name: 'HDFC Bank Ltd', author_id: u.id });
    seedPost({ title: 'Secret HDFC thoughts', visibility: 'followers', stock_symbol: 'HDFCBANK' });
    const all = await api('get', '/search?q=HDFC');
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.posts.map((p) => p.title), ['HDFC Bank results review']);
    assert.deepEqual(all.body.stocks, [{ symbol: 'HDFCBANK', name: 'HDFC Bank Ltd', post_count: 1 }]);
    assert.deepEqual(all.body.communities, []);
    assert.equal((await api('get', '/search?q=derivatives&type=communities')).body.communities[0].slug, 'options-derivatives');
    const users = await api('get', `/search?q=${prof.handle.slice(0, 5)}&type=users`);
    assert.equal(users.body.users[0].id, u.id);
    assert.equal(JSON.stringify(users.body).includes('@example.test'), false);
    assert.equal((await api('get', '/search?q=Vikram&type=users')).body.users[0].id, u.id);
    for (const q of ['', '%3Cscript%3E', 'x'.repeat(61), '50%25']) assert.equal((await api('get', `/search?q=${q}`)).status, 400, q);
    assert.equal((await api('get', '/search')).status, 400);
    assert.equal((await api('get', '/search?q=abc&type=everything')).status, 400);
  });

  test('trending returns posts, stocks, communities and tags from public content only', async () => {
    seedPost({ title: 'Hot one', hot_rank: 9, stock_symbol: 'TCS', stock_name: 'TCS', tags: ['ipo'] });
    seedPost({ title: 'Hidden', hot_rank: 99, visibility: 'followers', tags: ['secret'] });
    seedPost({ title: 'Old', tags: ['ipo'], published_at: new Date(Date.now() - 90 * 86400000) });
    T.ForumTag.add({ tag: 'leaky', use_count: 99 });
    const res = await api('get', '/trending');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.posts.map((p) => p.title), ['Hot one']);
    assert.deepEqual(res.body.stocks, [{ symbol: 'TCS', name: 'TCS', post_count: 1 }]);
    assert.equal(res.body.communities.length, 5);
    assert.deepEqual(res.body.tags, [{ tag: 'ipo', count: 1 }], 'tags come from public posts of the last 30 days only');
  });

  test('a view counts once per viewer per hour', async () => {
    const p = seedPost();
    const a = member();
    const b = member();
    assert.equal((await api('get', `/posts/${p.slug}`, a)).body.view_count, 1);
    assert.equal((await api('get', `/posts/${p.slug}`, a)).body.view_count, 1);
    assert.equal(T.ForumPost.rows.find((r) => r.id === p.id).view_count, 1);
    assert.equal((await api('get', `/posts/${p.slug}`, b)).body.view_count, 2);
    assert.equal((await api('get', `/posts/${p.slug}`)).body.view_count, 3, 'guest by IP');
    assert.equal((await api('get', `/posts/${p.slug}`)).body.view_count, 3);
    assert.equal(Posts.shouldCountView(p.id, null, '9.9.9.9'), true);
    assert.equal(Posts.shouldCountView(p.id, null, '9.9.9.9'), false);
    assert.equal((await api('get', '/posts/does-not-exist')).status, 404);
    assert.equal((await api('get', '/posts/BAD%20SLUG')).status, 404);
  });
});

describe('admin', () => {
  test('only admin and super_admin: members and sub-admins are refused', async () => {
    const sub = member({ app_role: 'sub_admin', role: 'sub_admin' });
    for (const u of [member(), sub]) {
      for (const [m, p] of [['get', '/admin/stats'], ['get', '/admin/posts'], ['get', '/admin/settings'], ['put', '/admin/settings'], ['patch', `/admin/communities/${uid()}`], ['delete', `/admin/communities/${uid()}`]]) {
        assert.equal((await api(m, p, u, m === 'get' ? undefined : {})).status, 403, `${m} ${p}`);
      }
    }
    assert.equal((await api('get', '/admin/stats', USERS.admin)).status, 200);
    assert.equal((await api('get', '/admin/stats', USERS.superAdmin)).status, 200);
  });

  test('settings: defaults, validated writes that take effect, errors name the field', async () => {
    const a = admin();
    const get = await api('get', '/admin/settings', a);
    assert.deepEqual(get.body, {
      require_approval_all: false, new_account_review_days: 3, link_filter: { enabled: true, max_links: 2, blocked_hosts: [] }, blocked_words: [],
      max_posts_per_day: 20, max_comments_per_hour: 60, allow_community_creation: true, min_account_age_days_to_create_community: 3,
    });
    const put = await api('put', '/admin/settings', a, { blocked_words: ['Rug Pull', 'rug pull'], max_posts_per_day: 5, link_filter: { max_links: 0, blocked_hosts: ['Spam.example'] }, require_approval_all: true });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual(put.body.blocked_words, ['rug pull']);
    assert.equal(put.body.max_posts_per_day, 5);
    assert.deepEqual(put.body.link_filter, { enabled: true, max_links: 0, blocked_hosts: ['spam.example'] });
    assert.equal((await newPost(member())).body.status, 'pending', 'approval-all now applies');
    assert.ok(T.AuditLog.rows.find((r) => r.action === 'platform_settings_updated'));
    for (const bad of [{ max_posts_per_day: 0 }, { max_posts_per_day: 'many' }, { blocked_words: 'x' }, { blocked_words: ['a'] }, { link_filter: { max_links: 99 } }, { link_filter: { blocked_hosts: ['http://x'] } }, { require_approval_all: 'maybe' }, { new_account_review_days: 500 }]) {
      const res = await api('put', '/admin/settings', a, bad);
      assert.equal(res.status, 400, JSON.stringify(bad));
      assert.equal(res.body.code, 'INVALID_SETTINGS');
      assert.ok(res.body.fields && res.body.fields[Object.keys(bad)[0]], JSON.stringify(res.body));
    }
    assert.equal((await api('put', '/admin/settings', a, { site_name: 'Hacked', maintenance_mode: true })).status, 400, 'only forum settings are writable here');
    assert.equal((await api('put', '/admin/settings', a, {})).status, 400);
  });

  test('stats: totals, zero-filled daily series, top lists, pending counts; bad range 400', async () => {
    const u = member();
    await Common.ensureProfile(u);
    const p = seedPost({ author_id: u.id, score: 4, stock_symbol: 'INFY', stock_name: 'Infosys', created_at: new Date() });
    seedPost({ status: 'pending' });
    T.ForumComment.add({ post_id: p.id, parent_id: null, author_id: u.id, body: 'hi', depth: 0, status: 'published', created_at: new Date() });
    T.ForumVote.add({ user_id: u.id, target_type: 'post', target_id: p.id, value: 1, created_at: new Date() });
    T.ContentReport.add({ target_type: 'forum_post', target_id: p.id, status: 'pending', reason: 'spam' });
    comm().post_count = 3;
    const res = await api('get', '/admin/stats?range=7d', admin());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.range, '7d');
    assert.equal(res.body.totals.posts, 2 - 1 + 0, 'published only');
    assert.equal(res.body.totals.comments, 1);
    assert.equal(res.body.totals.votes, 1);
    assert.equal(res.body.totals.communities, 14);
    assert.equal(res.body.pending.posts, 1);
    assert.equal(res.body.pending.reports, 1);
    assert.ok(res.body.daily.posts.length >= 7);
    assert.equal(res.body.daily.posts.reduce((s, d) => s + d.count, 0), 2);
    assert.ok(res.body.daily.posts.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date)));
    assert.equal(res.body.daily.comments.reduce((s, d) => s + d.count, 0), 1);
    assert.equal(res.body.top.communities[0].slug, 'indian-market');
    assert.equal(res.body.top.posts[0].id, p.id);
    assert.deepEqual(res.body.top.stocks, [{ symbol: 'INFY', name: 'Infosys', post_count: 1 }]);
    assert.equal((await api('get', '/admin/stats?range=1y', admin())).status, 400);
  });

  test('lists and community management', async () => {
    const a = admin();
    const author = member();
    seedPost({ author_id: author.id, title: 'Visible one' });
    seedPost({ status: 'removed', title: 'Gone one' });
    seedPost({ status: 'draft', title: 'A draft' });
    const posts = await api('get', '/admin/posts', a);
    assert.deepEqual(posts.body.items.map((p) => p.title).sort(), ['Gone one', 'Visible one']);
    assert.deepEqual((await api('get', '/admin/posts?status=removed', a)).body.items.map((p) => p.title), ['Gone one']);
    assert.deepEqual((await api('get', '/admin/posts?q=Visible', a)).body.items.map((p) => p.title), ['Visible one']);
    assert.equal((await api('get', '/admin/posts?status=zzz', a)).status, 400);
    assert.equal((await api('get', '/admin/posts?community=indian-market&limit=1', a)).body.items.length, 1);
    T.ForumComment.add({ post_id: T.ForumPost.rows[0].id, parent_id: null, author_id: author.id, body: 'searchable remark', depth: 0, status: 'removed', created_at: new Date() });
    const cs = await api('get', '/admin/comments?status=removed&q=searchable', a);
    assert.equal(cs.body.items[0].body, 'searchable remark');
    assert.equal(cs.body.items[0].post.slug, T.ForumPost.rows[0].slug);

    const comms = await api('get', '/admin/communities?limit=50', a);
    assert.equal(comms.body.items.length, 14);
    assert.equal(comms.body.items[0].status, 'active');

    const target = comm('commodities');
    const sus = await api('patch', `/admin/communities/${target.id}`, a, { status: 'suspended', description: 'Paused', created_by: uid() });
    assert.equal(sus.status, 200, JSON.stringify(sus.body));
    assert.equal(sus.body.status, 'suspended');
    assert.equal(comm('commodities').created_by, null, 'created_by is not writable');
    assert.equal((await api('get', '/communities/commodities')).status, 404);
    assert.equal((await api('patch', `/admin/communities/${target.id}`, a, { status: 'deleted' })).status, 400);
    assert.equal((await api('patch', `/admin/communities/${target.id}`, a, {})).status, 400);
    assert.equal((await api('patch', `/admin/communities/${target.id}`, a, { status: 'active' })).body.status, 'active');
    assert.equal((await api('delete', `/admin/communities/${target.id}`, a)).body.code, 'OFFICIAL');
    const custom = (await api('post', '/communities', member(), { name: 'Throwaway', description: 'x' })).body;
    const listed = (await api('get', '/admin/communities?q=throwaway', a)).body.items.find((c) => c.id === custom.id);
    const creatorId = T.ForumCommunity.rows.find((c) => c.id === custom.id).created_by;
    assert.equal(listed.creator.id, String(creatorId), 'admins see who created a member community');
    assert.ok(listed.creator.display_name && listed.creator.handle);
    assert.equal(comms.body.items.find((c) => c.slug === 'commodities').creator, null, 'official communities have no creator');
    assert.equal((await api('delete', `/admin/communities/${custom.id}`, a)).status, 200);
    assert.equal(T.ForumCommunity.rows.find((c) => c.id === custom.id).status, 'deleted');
    assert.equal((await api('get', '/communities/throwaway')).status, 404);
    assert.equal((await api('delete', `/admin/communities/${custom.id}`, a)).status, 404);
  });
});
