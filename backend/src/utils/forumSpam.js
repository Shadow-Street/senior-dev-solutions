/**
 * Spam / approval filter for forum content. A PURE function: everything it
 * needs (settings, account age, the author's recent posts) is passed in, so it
 * is unit tested without a database and cannot fail a request by itself.
 *
 * evaluateContent returns { flagged, reasons[], summary }. For a post, flagged
 * means "hold for approval" (status 'pending'); for a comment, flagged means
 * "refuse" (comments have no approval queue).
 *
 * Reason codes: approval_required, new_account, too_many_links, blocked_host,
 * blocked_word, pump_and_dump, duplicate.
 */
const crypto = require('crypto');
const { linkHosts } = require('../services/ChatModerationService');

/** Phrases typical of pump-and-dump and tip-selling posts (matched on normalised text). */
const PUMP_PHRASES = [
  'guaranteed returns', 'guaranteed return', 'guaranteed profit', 'guaranteed profits', '100% profit', '100% guaranteed',
  '100% sure', 'sure shot', 'surest shot', 'multibagger tip', 'multibagger tips', 'multibagger call', 'join my telegram',
  'join our telegram', 'join my whatsapp', 'join our whatsapp', 'join my group', 'telegram channel', 'whatsapp group',
  'buy before it flies', 'buy before it explodes', 'before it rockets', 'risk free returns', 'risk free profit',
  'double your money', 'triple your money', 'jackpot call', 'operator driven', 'insider tip', 'insider tips',
  'paid tips', 'premium calls', 'dm for tips', 'dm me for tips', 'pump and dump', 'next 10x',
];

/** Hosts that are only ever links to private groups or referral funnels. */
const ALWAYS_BLOCKED_HOSTS = ['t.me', 'telegram.me', 'wa.me', 'chat.whatsapp.com', 'bit.ly', 'tinyurl.com'];

const normalise = (s) => String(s || '').toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function containsPhrase(text, phrase) {
  const p = normalise(phrase);
  if (!p) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(p)}($|[^\\p{L}\\p{N}])`, 'u').test(text);
}

const hostMatches = (host, list) => list.some((d) => host === d || host.endsWith(`.${d}`));

/** Stable fingerprint of a post for the repeated-post check. */
function fingerprint({ title, body }) {
  return crypto.createHash('sha256').update(`${normalise(title)}\n${normalise(body).replace(/[^\p{L}\p{N} ]/gu, '')}`).digest('hex');
}

/**
 * @param content  { title, body, links[] }
 * @param opts     {
 *   settings:   { require_approval_all, new_account_review_days, link_filter:{enabled,max_links,blocked_hosts}, blocked_words[] }
 *   accountAgeDays: number|null
 *   exempt:     boolean   staff and community moderators skip every rule
 *   recent:     [{ title, body }]  the author's recent posts (repeated-post check)
 *   scope:      'post' (default) | 'edit' | 'comment'
 * }
 */
function evaluateContent(content, opts = {}) {
  const { settings = {}, accountAgeDays = null, exempt = false, recent = [], scope = 'post' } = opts;
  if (exempt) return { flagged: false, reasons: [], summary: '' };
  const reasons = [];
  const add = (r) => { if (!reasons.includes(r)) reasons.push(r); };

  const links = Array.isArray(content.links) ? content.links : [];
  const text = `${content.title || ''}\n${content.body || ''}\n${links.join('\n')}`;
  const norm = normalise(text);

  if (scope === 'post' && settings.require_approval_all) add('approval_required');
  const reviewDays = Number(settings.new_account_review_days) || 0;
  if (scope === 'post' && reviewDays > 0 && accountAgeDays !== null && accountAgeDays < reviewDays) add('new_account');

  const filter = settings.link_filter || {};
  const hosts = [...linkHosts(`${content.body || ''}\n${links.join('\n')}`)];
  if (scope !== 'comment' || hosts.length) {
    if (filter.enabled !== false) {
      const max = Number.isInteger(filter.max_links) ? filter.max_links : 2;
      if (hosts.length > max) add('too_many_links');
    }
  }
  const blockedHosts = [...ALWAYS_BLOCKED_HOSTS, ...((filter.blocked_hosts || []).map((h) => String(h).toLowerCase()))];
  if (hosts.some((h) => hostMatches(h, blockedHosts))) add('blocked_host');

  for (const w of settings.blocked_words || []) {
    if (containsPhrase(norm, w)) { add('blocked_word'); break; }
  }
  if (PUMP_PHRASES.some((p) => containsPhrase(norm, p))) add('pump_and_dump');

  if (scope !== 'comment' && (content.body || '').length >= 20) {
    const fp = fingerprint(content);
    if (recent.some((r) => fingerprint(r) === fp)) add('duplicate');
  }
  // A comment is only refused for the content rules; link count and age do not apply.
  const flaggedReasons = scope === 'comment' ? reasons.filter((r) => r !== 'too_many_links') : reasons;
  return { flagged: flaggedReasons.length > 0, reasons: flaggedReasons, summary: flaggedReasons.join(',').slice(0, 300) };
}

module.exports = { evaluateContent, fingerprint, PUMP_PHRASES, ALWAYS_BLOCKED_HOSTS };
