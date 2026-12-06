/**
 * Safe post-login redirect targets.
 *
 * `?next=` comes from the URL, so it is attacker-controlled. Only a
 * same-origin relative path is honoured: it must start with a single "/",
 * carry no scheme, no protocol-relative "//", no backslashes (browsers treat
 * "/\evil.com" like "//evil.com") and no control characters. The auth pages
 * themselves are refused to avoid redirect loops.
 */
const AUTH_PATH = /^\/(login|register|forgot-password|reset-password)(?:[/?#]|$)/i;
const hasControlOrBackslash = (v) => [...v].some((ch) => ch === '\\' || ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);

export function safeNext(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  if (hasControlOrBackslash(value)) return null;
  if (AUTH_PATH.test(value)) return null;
  try {
    const base = 'http://safe-next.invalid';
    if (new URL(value, base).origin !== base) return null;
  } catch {
    return null;
  }
  return value;
}

/** `?next=` value from a search string, validated. */
export function nextFromSearch(search) {
  return safeNext(new URLSearchParams(search || '').get('next'));
}

/** pathname + search + hash of a router/browser location. */
export function pathOf(location) {
  return `${location?.pathname || '/'}${location?.search || ''}${location?.hash || ''}`;
}

/** `/login` or `/register` carrying a validated return path. */
export function authUrl(page, next) {
  const safe = safeNext(next);
  return safe ? `${page}?next=${encodeURIComponent(safe)}` : page;
}
