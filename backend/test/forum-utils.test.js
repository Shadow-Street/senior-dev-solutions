const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateContent, fingerprint } = require('../src/utils/forumSpam');
const V = require('../src/utils/forumValidation');
const P = require('../src/utils/forumPaging');
const { Op } = require('sequelize');

const USER = '11111111-1111-4111-8111-111111111111';
const settings = (over = {}) => ({
  require_approval_all: false, new_account_review_days: 3, link_filter: { enabled: true, max_links: 2, blocked_hosts: [] }, blocked_words: [], ...over,
});
const post = (over = {}) => ({ title: 'Nifty outlook', body: 'I expect a range-bound week because of earnings.', links: [], ...over });

describe('forum spam / approval filter (pure)', () => {
  test('a normal post passes', () => {
    const r = evaluateContent(post(), { settings: settings(), accountAgeDays: 100 });
    assert.deepEqual(r, { flagged: false, reasons: [], summary: '' });
  });

  test('pump-and-dump phrases are flagged, case and spacing insensitive', () => {
    for (const body of ['GUARANTEED   returns in a week', 'This is a multibagger tip!', 'Join my Telegram now', 'buy before it flies', 'Get 100% profit daily']) {
      const r = evaluateContent(post({ body }), { settings: settings(), accountAgeDays: 100 });
      assert.ok(r.reasons.includes('pump_and_dump'), body);
    }
  });

  test('too many links and blocked hosts are flagged', () => {
    const many = evaluateContent(post({ body: 'see https://a.example.com https://b.example.org https://c.example.net' }), { settings: settings(), accountAgeDays: 100 });
    assert.ok(many.reasons.includes('too_many_links'));
    const blocked = evaluateContent(post({ body: 'read https://spam.example.com/x' }), { settings: settings({ link_filter: { enabled: true, max_links: 5, blocked_hosts: ['example.com'] } }), accountAgeDays: 100 });
    assert.ok(blocked.reasons.includes('blocked_host'));
    const built = evaluateContent(post({ body: 'https://t.me/pumpgroup' }), { settings: settings(), accountAgeDays: 100 });
    assert.ok(built.reasons.includes('blocked_host'));
    const off = evaluateContent(post({ body: 'https://a.example.com https://b.example.org https://c.example.net' }), { settings: settings({ link_filter: { enabled: false } }), accountAgeDays: 100 });
    assert.ok(!off.reasons.includes('too_many_links'));
  });

  test('blocked words match whole words only', () => {
    const s = settings({ blocked_words: ['scam coin', 'xyz'] });
    assert.ok(evaluateContent(post({ body: 'buy Scam Coin today' }), { settings: s, accountAgeDays: 100 }).reasons.includes('blocked_word'));
    assert.equal(evaluateContent(post({ body: 'the xyzzy index' }), { settings: s, accountAgeDays: 100 }).flagged, false);
  });

  test('new accounts and require_approval_all are held; staff are exempt', () => {
    assert.deepEqual(evaluateContent(post(), { settings: settings(), accountAgeDays: 1 }).reasons, ['new_account']);
    assert.equal(evaluateContent(post(), { settings: settings(), accountAgeDays: 3 }).flagged, false);
    assert.deepEqual(evaluateContent(post(), { settings: settings({ require_approval_all: true }), accountAgeDays: 50 }).reasons, ['approval_required']);
    assert.equal(evaluateContent(post({ body: 'guaranteed returns' }), { settings: settings({ require_approval_all: true }), accountAgeDays: 0, exempt: true }).flagged, false);
    assert.equal(evaluateContent(post(), { settings: settings({ new_account_review_days: 0 }), accountAgeDays: 0 }).flagged, false);
  });

  test('repeated identical posts are flagged', () => {
    const p = post({ body: 'Same long opinion about the banking sector today.' });
    const r = evaluateContent(p, { settings: settings(), accountAgeDays: 100, recent: [{ title: 'NIFTY outlook ', body: 'same long opinion about the banking sector today' }] });
    assert.ok(r.reasons.includes('duplicate'));
    assert.equal(fingerprint(p), fingerprint({ title: 'nifty   outlook', body: p.body.toUpperCase() }));
  });

  test('comment scope only applies content rules', () => {
    const c = { title: '', body: 'hello', links: [] };
    assert.equal(evaluateContent(c, { settings: settings({ require_approval_all: true }), accountAgeDays: 0, scope: 'comment' }).flagged, false);
    assert.equal(evaluateContent({ ...c, body: 'guaranteed returns' }, { settings: settings(), scope: 'comment' }).flagged, true);
  });
});

describe('forum validation', () => {
  const COMMUNITY = '22222222-2222-4222-8222-222222222222';
  const ok = (over = {}) => V.validatePost({ community_id: COMMUNITY, title: 'A fine title', body: 'Body text', ...over }, { create: true, authorId: USER });

  test('only whitelisted fields come back and control characters are stripped', () => {
    const r = ok({ title: 'Hel\u0000lo   world​', status: 'published', score: 999, author_id: 'x', is_pinned: true, body: 'a\r\nb\u0007' });
    assert.equal(r.error, undefined);
    assert.equal(r.value.title, 'Hello world');
    assert.equal(r.value.body, 'a\nb');
    for (const k of ['score', 'author_id', 'is_pinned']) assert.ok(!(k in r.value));
  });

  test('limits and enums', () => {
    assert.ok(ok({ title: 'ab' }).error);
    assert.ok(ok({ title: 'x'.repeat(301) }).error);
    assert.ok(ok({ body: 'x'.repeat(20001) }).error);
    assert.ok(ok({ post_type: 'hack' }).error);
    assert.ok(ok({ visibility: 'public' }).error);
    assert.ok(ok({ status: 'removed' }).error);
    assert.ok(ok({ tags: ['a', 'b', 'c', 'd', 'e', 'f'] }).error);
    assert.ok(ok({ tags: ['bad tag!'] }).error);
    assert.deepEqual(ok({ tags: ['#Nifty', 'nifty', 'bank_nifty'] }).value.tags, ['nifty', 'bank_nifty']);
    assert.ok(ok({ links: ['javascript:alert(1)'] }).error);
    assert.ok(ok({ links: ['https://user:pw@example.com'] }).error);
    assert.ok(ok({ links: ['http://a.test', 'http://b.test', 'http://c.test', 'http://d.test', 'http://e.test', 'http://f.test'] }).error);
    assert.ok(ok({ stock: { symbol: 'bad symbol!' } }).error);
    assert.ok(ok({ stock: { symbol: 'tcs', exchange: 'LSE' } }).error);
    assert.deepEqual(ok({ stock: { symbol: 'tcs', exchange: 'nse', name: 'TCS' } }).value.stock_symbol, 'TCS');
    assert.ok(V.validatePost({ title: 'x' }, { create: true, authorId: USER }).error); // community required
  });

  test('attachments: public images, own private PDFs only, max 5', () => {
    const img = 'public/forum/11111111-1111-4111-8111-111111111111-chart.png';
    const doc = `private/${USER}/forum/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa-report.pdf`;
    const r = ok({ attachments: [img, doc] });
    assert.equal(r.error, undefined);
    assert.deepEqual(r.value.attachments.map((a) => [a.kind, a.mimetype]), [['image', 'image/png'], ['document', 'application/pdf']]);
    assert.equal(r.value.attachments[0].name, 'chart.png');
    assert.ok(ok({ attachments: [`private/33333333-3333-4333-8333-333333333333/forum/x.pdf`] }).error, "someone else's private file");
    assert.ok(ok({ attachments: [`private/${USER}/sebi-certificates/x.pdf`] }).error, 'wrong folder');
    assert.ok(ok({ attachments: [`private/${USER}/forum/x.exe`] }).error);
    assert.ok(ok({ attachments: ['public/forum/x.svg'] }).error);
    assert.ok(ok({ attachments: ['https://evil.test/a.png'] }).error);
    assert.ok(ok({ attachments: ['public/../etc/passwd.png'] }).error);
    assert.ok(ok({ attachments: Array.from({ length: 6 }, (_, i) => `public/forum/${i}-a.png`) }).error);
    assert.ok(ok({ attachments: [{ key: img, size: 6000000 }] }).error);
  });

  test('profile handle, comments, communities and search text', () => {
    assert.equal(V.validateProfile({ handle: '@Good_Name1' }).value.handle, 'good_name1');
    for (const h of ['ab', 'has space', 'x'.repeat(31), 'UPPER!', '']) assert.ok(V.validateProfile({ handle: h }).error, h);
    assert.ok(V.validateComment({ body: '   ' }).error);
    assert.ok(V.validateComment({ body: 'x'.repeat(5001) }).error);
    assert.ok(V.validateComment({ body: 'hi', parent_id: 'nope' }).error);
    assert.ok(V.validateCommunity({ name: 'ab' }, { create: true }).error);
    assert.equal(V.validateCommunity({ name: 'Value Investors' }, { create: true }).value.slug, 'value-investors');
    assert.ok(V.validateCommunity({ name: 'Value Investors', slug: 'Bad Slug!' }, { create: true }).error);
    assert.ok(V.validateCommunity({ name: 'Value Investors', type: 'secret' }, { create: true }).error);
    assert.ok(V.validateCommunity({ name: 'Value Investors', icon_key: 'private/x/a.png' }, { create: true }).error);
    assert.equal(V.parseForumQuery('M&M'), 'M&M');
    assert.equal(V.parseForumQuery('<script>'), null);
    assert.equal(V.parseForumQuery('a'.repeat(61)), null);
    assert.equal(V.likeEscape('50%_x'), '50\\%\\_x');
    assert.deepEqual(V.mentionsOf('hi @alice_1 and @Bob, mail a@b.com @alice_1'), ['alice_1', 'bob']);
  });
});

describe('forum paging helpers', () => {
  const cols = [{ field: 'score', dir: 'DESC', type: 'number' }, { field: 'id', dir: 'DESC', type: 'uuid' }];

  test('cursor round trip and rejection of forged cursors', () => {
    const c = P.cursorFor({ score: 5, id: USER }, cols);
    assert.deepEqual(P.decodeCursor(c, cols), [5, USER]);
    assert.equal(P.decodeCursor(undefined, cols), null);
    for (const bad of ['%%%', Buffer.from('{"a":1}').toString('base64url'), Buffer.from('["x",1]').toString('base64url'), Buffer.from(`[1,"not-a-uuid"]`).toString('base64url'), 'x'.repeat(500)]) {
      assert.throws(() => P.decodeCursor(bad, cols), (e) => e.status === 400 && e.code === 'BAD_CURSOR');
    }
  });

  test('keyset where selects rows strictly after the cursor in each direction', () => {
    const w = P.keysetWhere(cols, [5, USER]);
    assert.equal(w[Op.or].length, 2);
    assert.deepEqual(Object.getOwnPropertySymbols(w[Op.or][0].score), [Op.lt]);
    assert.equal(P.keysetWhere(cols, null), null);
  });

  test('hot rank rewards score and recency; slugs are ascii, hyphenated, <= 80', () => {
    const t = new Date('2026-06-01T00:00:00Z');
    assert.ok(P.hotRank(10, t) > P.hotRank(0, t));
    assert.ok(P.hotRank(-10, t) < P.hotRank(0, t));
    assert.ok(P.hotRank(0, new Date(t.getTime() + 86400000)) > P.hotRank(5, t));
    const slug = P.postSlug('Why Éclair & Nifty? '.repeat(20));
    assert.match(slug, /^[a-z0-9-]+$/);
    assert.ok(slug.length <= 80);
    assert.match(P.postSlug('!!!'), /^post-[0-9a-f]{6}$/);
    assert.equal(P.excerptOf('a'.repeat(400)).length, 280);
    assert.equal(P.parseLimit('500'), 50);
    assert.equal(P.parseLimit('abc'), 20);
  });
});
