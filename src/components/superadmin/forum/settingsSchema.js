import { z } from 'zod';

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

export const wordProblem = (w) => (w.length < 2 || w.length > 50 ? 'Each word or phrase must be 2 to 50 characters' : /[<>]/.test(w) ? 'Cannot contain < or >' : null);
export const hostProblem = (h) => (HOST.test(h) ? null : 'Enter a plain domain such as example.com');

const whole = (label, min, max) =>
  z.coerce.number({ invalid_type_error: `${label} must be a number` })
    .int(`${label} must be a whole number`).min(min, `${label} must be at least ${min}`).max(max, `${label} must be at most ${max}`);

/** Same limits the server enforces (PlatformSettingsService); the server stays authoritative. */
export const settingsSchema = z.object({
  require_approval_all: z.boolean(),
  allow_community_creation: z.boolean(),
  new_account_review_days: whole('Review period', 0, 90),
  max_posts_per_day: whole('Posts per day', 1, 500),
  max_comments_per_hour: whole('Comments per hour', 1, 1000),
  min_account_age_days_to_create_community: whole('Account age', 0, 365),
  link_enabled: z.boolean(),
  link_max: whole('Maximum links', 0, 20),
  blocked_hosts: z.array(z.string().regex(HOST, 'Enter plain domains such as example.com')).max(200, 'At most 200 domains'),
  blocked_words: z.array(z.string().min(2).max(50)).max(200, 'At most 200 words or phrases'),
});

export const toForm = (s = {}) => ({
  require_approval_all: Boolean(s.require_approval_all),
  allow_community_creation: s.allow_community_creation !== false,
  new_account_review_days: s.new_account_review_days ?? 3,
  max_posts_per_day: s.max_posts_per_day ?? 20,
  max_comments_per_hour: s.max_comments_per_hour ?? 60,
  min_account_age_days_to_create_community: s.min_account_age_days_to_create_community ?? 0,
  link_enabled: s.link_filter?.enabled !== false,
  link_max: s.link_filter?.max_links ?? 2,
  blocked_hosts: Array.isArray(s.link_filter?.blocked_hosts) ? s.link_filter.blocked_hosts : [],
  blocked_words: Array.isArray(s.blocked_words) ? s.blocked_words : [],
});

export const toPayload = (v) => ({
  require_approval_all: v.require_approval_all,
  allow_community_creation: v.allow_community_creation,
  new_account_review_days: v.new_account_review_days,
  max_posts_per_day: v.max_posts_per_day,
  max_comments_per_hour: v.max_comments_per_hour,
  min_account_age_days_to_create_community: v.min_account_age_days_to_create_community,
  link_filter: { enabled: v.link_enabled, max_links: v.link_max, blocked_hosts: v.blocked_hosts },
  blocked_words: v.blocked_words,
});
