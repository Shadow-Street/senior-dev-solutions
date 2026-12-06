const { test, describe, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { app, db, USERS, bearer } = require('./helpers');
const { installForumDb } = require('./forumFake');
const Common = require('../src/services/ForumCommon');
const storage = require('../src/services/StorageService');

// Private forum PDFs: readable by the owner and staff (existing rule) and by
// signed-in members who may read a published post that references the key.

let T;
const written = [];
const uid = () => crypto.randomUUID();
const member = () => { const id = uid(); const u = { id, name: 'M', app_role: 'user', role: 'user', status: 'active', createdAt: new Date('2024-01-01') }; T.User.add(u); return u; };
const get = (key, u) => { let r = request(app).get(`/api/files/view/${key}`); if (u) r = r.set('Authorization', bearer(u)); return r; };

function pdf(authorId, name = 'model.pdf') {
  const key = `private/${authorId}/forum/${uid()}-${name}`;
  const file = storage.localPathForKey(key);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '%PDF-1.7 test');
  written.push(file);
  return key;
}
function post(authorId, key, over = {}) {
  const community = T.ForumCommunity.rows[0];
  return T.ForumPost.add({
    slug: `p-${uid().slice(0, 6)}`, community_id: community.id, author_id: authorId, title: 'With a PDF', body: 'b', status: 'published', visibility: 'everyone',
    attachments: [{ key, name: 'model.pdf', mimetype: 'application/pdf', size: 10, kind: 'document' }], published_at: new Date(), ...over,
  });
}

beforeEach(async () => {
  Common._reset();
  T = installForumDb(mock, db);
  for (const u of Object.values(USERS)) T.User.add({ ...u, name: 'x', createdAt: new Date('2024-01-01') });
  await Common.ensureOfficialCommunities();
});
afterEach(() => { mock.restoreAll(); for (const f of written.splice(0)) fs.rmSync(f, { force: true }); });

describe('forum attachment read rule', () => {
  test('owner and staff read it; a signed-in member reads it from an everyone post; guests do not', async () => {
    const owner = member();
    const key = pdf(owner.id);
    post(owner.id, key);
    const ok = await get(key, owner);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers['content-type'], 'application/pdf');
    assert.equal((await get(key, USERS.admin)).status, 200);
    assert.equal((await get(key, member())).status, 200, 'any signed-in member');
    assert.equal((await get(key)).status, 404, 'guest');
  });

  test('followers-only post: only followers (and the author / staff)', async () => {
    const owner = member();
    const follower = member();
    const stranger = member();
    const key = pdf(owner.id);
    post(owner.id, key, { visibility: 'followers' });
    T.ForumFollow.add({ follower_id: follower.id, followee_id: owner.id });
    assert.equal((await get(key, follower)).status, 200);
    assert.equal((await get(key, stranger)).status, 404);
    assert.equal((await get(key, owner)).status, 200);
    assert.equal((await get(key, USERS.admin)).status, 200);
  });

  test('not referenced, wrong author segment, removed / pending / draft / suspended community: refused', async () => {
    const owner = member();
    const reader = member();
    const orphan = pdf(owner.id);
    assert.equal((await get(orphan, reader)).status, 404, 'no post references the key');

    const other = member();
    const stolen = pdf(owner.id);
    post(other.id, stolen); // another author's post lists the owner's key
    assert.equal((await get(stolen, reader)).status, 404, 'uid segment must be the post author');

    for (const status of ['removed', 'pending', 'draft', 'deleted']) {
      const key = pdf(owner.id);
      post(owner.id, key, { status });
      assert.equal((await get(key, reader)).status, 404, status);
    }
    const key = pdf(owner.id);
    const p = post(owner.id, key);
    T.ForumCommunity.rows.find((c) => c.id === p.community_id).status = 'suspended';
    assert.equal((await get(key, reader)).status, 404, 'suspended community');
  });

  test('only keys of the form private/<uuid>/forum/<file> qualify', async () => {
    const owner = member();
    const reader = member();
    const key = pdf(owner.id);
    post(owner.id, key);
    const sneaky = key.replace('/forum/', '/forum/../sebi-certificates/');
    assert.equal((await get(sneaky, reader)).status, 404);
    assert.equal(await Common.canReadForumAttachment(`private/${owner.id}/kyc/x.pdf`, reader), false);
    assert.equal(await Common.canReadForumAttachment(key, null), false);
    assert.equal(await Common.canReadForumAttachment(`private/${owner.id}/forum/a/b.pdf`, reader), false);
  });

  test('signed-url follows the same rule; delete stays owner / staff only', async () => {
    const owner = member();
    const reader = member();
    const key = pdf(owner.id);
    post(owner.id, key);
    const ok = await request(app).post('/api/files/signed-url').set('Authorization', bearer(reader)).send({ key });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.url.includes(key));
    const orphan = pdf(owner.id);
    assert.equal((await request(app).post('/api/files/signed-url').set('Authorization', bearer(reader)).send({ key: orphan })).status, 404);
    assert.equal((await request(app).delete(`/api/files/object/${key}`).set('Authorization', bearer(reader))).status, 404, 'a reader cannot delete');
  });
});
