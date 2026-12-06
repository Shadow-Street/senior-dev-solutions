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
const Seo = require('../src/services/ForumSeoService');
const budget = require('../src/utils/uploadBudget');

// GET /communities/:slug/bans: the moderator tools' banned list (needed to unban from the UI).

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

describe('community bans list', () => {
  test('moderators see current bans with reason and end date; unban removes them', async () => {
    const { owner, slug } = await owned('Ban List Club');
    const a = member(); const b = member();
    await api('put', `/communities/${slug}/membership`, a);
    assert.equal((await api('put', `/communities/${slug}/bans/${a.id}`, owner, { reason: 'Repeated tip spam' })).status, 200);
    const until = new Date(Date.now() + 7 * 86400000).toISOString();
    assert.equal((await api('put', `/communities/${slug}/bans/${b.id}`, owner, { reason: 'Brigading', until })).status, 200);

    const res = await api('get', `/communities/${slug}/bans`, owner);
    assert.equal(res.status, 200);
    const byId = new Map(res.body.items.map((x) => [x.user.id, x]));
    assert.equal(byId.size, 2);
    assert.equal(byId.get(a.id).permanent, true);
    assert.equal(byId.get(a.id).reason, 'Repeated tip spam');
    assert.equal(byId.get(b.id).permanent, false);
    assert.equal(byId.get(a.id).banned_by.id, owner.id);
    assert.ok(!JSON.stringify(res.body).includes('@example.test'), 'no emails');

    assert.equal((await api('delete', `/communities/${slug}/bans/${a.id}`, owner)).status, 200);
    const after = await api('get', `/communities/${slug}/bans`, owner);
    assert.deepEqual(after.body.items.map((x) => x.user.id), [b.id]);
  });

  test('members, banned users and guests cannot read the bans list', async () => {
    const { owner, slug } = await owned('Ban Privacy Club');
    const m = member(); const banned = member();
    await api('put', `/communities/${slug}/membership`, m);
    await api('put', `/communities/${slug}/membership`, banned);
    assert.equal((await api('put', `/communities/${slug}/bans/${banned.id}`, owner, { reason: 'Spam' })).status, 200);
    assert.equal((await api('get', `/communities/${slug}/bans`, m)).status, 403);
    assert.equal((await api('get', `/communities/${slug}/bans`, banned)).status, 403);
    assert.equal((await api('get', `/communities/${slug}/bans`, null)).status, 401);
  });

  test('pages through bans with a cursor and leaves out expired bans', async () => {
    const { owner, slug } = await owned('Ban Paging Club');
    const users = [member(), member(), member(), member()];
    for (const [i, u] of users.entries()) {
      const until = new Date(Date.now() + (i + 1) * 86400000).toISOString();
      assert.equal((await api('put', `/communities/${slug}/bans/${u.id}`, owner, { reason: `Paging test reason ${i}`, until })).status, 200);
    }
    // The first ban has run out: it must not be listed.
    const row = T.ForumCommunityMember.rows.find((r) => r.user_id === users[0].id);
    row.banned_until = new Date(Date.now() - 60000);

    const p1 = await api('get', `/communities/${slug}/bans?limit=2`, owner);
    assert.equal(p1.status, 200);
    assert.deepEqual(p1.body.items.map((x) => x.user.id), [users[1].id, users[2].id], 'soonest-ending first');
    assert.ok(p1.body.next_cursor);
    const p2 = await api('get', `/communities/${slug}/bans?limit=2&cursor=${encodeURIComponent(p1.body.next_cursor)}`, owner);
    assert.equal(p2.status, 200);
    assert.deepEqual(p2.body.items.map((x) => x.user.id), [users[3].id]);
    assert.equal(p2.body.next_cursor, null);
    assert.equal((await api('get', `/communities/${slug}/bans?cursor=not-a-cursor`, owner)).status, 400);
  });

  test('forum admins can read any community\'s bans', async () => {
    const { slug } = await owned('Ban Overview Club');
    assert.equal((await api('get', `/communities/${slug}/bans`, admin())).status, 200);
  });
});
