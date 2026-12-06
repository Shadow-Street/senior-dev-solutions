/**
 * Impersonation guards: reserved handles and look-alike community names.
 * Pure functions (unit tested). Text is folded to a "skeleton" (lowercase, no
 * accents, common look-alike characters mapped, punctuation removed, i and l
 * unified, rn -> m, vv -> w) before it is compared.
 */
const { OFFICIAL_COMMUNITIES } = require('./forumConstants');

const LOOKALIKES = {
  // Cyrillic
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'һ': 'h', 'к': 'k', 'м': 'm', 'т': 't', 'н': 'h', 'в': 'b',
  // Greek
  'ο': 'o', 'α': 'a', 'ν': 'v', 'ι': 'i', 'ρ': 'p', 'τ': 't', 'ε': 'e', 'κ': 'k', 'χ': 'x', 'β': 'b', 'η': 'n', 'μ': 'u',
  0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'l', '|': 'l',
};

function skeleton(value) {
  let s = String(value || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  s = [...s].map((ch) => (Object.prototype.hasOwnProperty.call(LOOKALIKES, ch) ? LOOKALIKES[ch] : ch)).join('');
  s = s.replace(/[^a-z0-9]+/g, '').replace(/i/g, 'l');
  return s.replace(/rn/g, 'm').replace(/vv/g, 'w');
}

const RESERVED_HANDLES = ['admin', 'administrator', 'protocall', 'support', 'help', 'moderator', 'mod', 'sebi', 'official', 'staff', 'team', 'root', 'system', 'null', 'undefined'];
const RESERVED_HANDLE_SKELETONS = new Set(RESERVED_HANDLES.map(skeleton));
// Impersonation keywords: a handle containing one of these (in skeleton form) is refused.
const HANDLE_KEYWORDS = ['admin', 'protocall', 'official', 'support', 'sebi', 'moderator', 'staff'].map(skeleton);
// Ordinary words that merely contain a keyword; they are removed before the keyword check.
const HANDLE_ALLOWLIST = ['badminton', 'administration'].map(skeleton);
const NAME_KEYWORDS = ['protocall', 'official', 'admin'].map(skeleton);
const OFFICIAL_SKELETONS = new Set(OFFICIAL_COMMUNITIES.flatMap((c) => [skeleton(c.name), skeleton(c.slug)]));

/** True for a handle nobody but the platform may use. */
const isReservedHandle = (handle) => {
  const s = skeleton(handle);
  if (RESERVED_HANDLE_SKELETONS.has(s)) return true;
  const cleaned = HANDLE_ALLOWLIST.reduce((acc, w) => acc.split(w).join(''), s);
  return HANDLE_KEYWORDS.some((k) => cleaned.includes(k));
};

/** True for a community name / slug that imitates the platform or an official community. */
const isReservedCommunityName = (value) => {
  const s = skeleton(value);
  if (!s) return false;
  return NAME_KEYWORDS.some((k) => s.includes(k)) || OFFICIAL_SKELETONS.has(s);
};

module.exports = { skeleton, isReservedHandle, isReservedCommunityName, RESERVED_HANDLES };
