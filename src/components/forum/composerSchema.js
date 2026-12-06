import { z } from 'zod';
import { DEFAULT_LIMITS, EXCHANGES, POST_TYPES } from '@/lib/forumApi';
import { safeHref } from '@/lib/forumMarkdown';

/** Zod schema for the post form. `publish` additionally requires a body. */
export function buildPostSchema(limits = DEFAULT_LIMITS, publish = true) {
  return z.object({
    title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(limits.title_max, `Title must be ${limits.title_max} characters or fewer.`),
    community_id: z.string().min(1, 'Choose a community.'),
    post_type: z.enum(POST_TYPES.map((t) => t.value)),
    exchange: z.enum(['', ...EXCHANGES]).default(''),
    body: publish
      ? z.string().trim().min(1, 'Write your post before publishing.').max(limits.body_max, `Posts can be up to ${limits.body_max} characters.`)
      : z.string().max(limits.body_max, `Posts can be up to ${limits.body_max} characters.`),
    visibility: z.enum(['everyone', 'followers']),
  });
}

/** "#Nifty 50!" -> "nifty50"; empty when nothing usable remains. */
export const normaliseTag = (raw) => String(raw || '').replace(/^#+/, '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 30);

export const normaliseExchange = (raw) => {
  const up = String(raw || '').toUpperCase();
  return EXCHANGES.includes(up) ? up : up ? 'OTHER' : '';
};

/** Builds the POST/PATCH /posts payload (contract section 7). */
export function buildPostPayload({ values, stock, tags, links, attachments, status, editing = false, hadStock = false }) {
  const payload = {
    community_id: values.community_id,
    title: values.title.trim(),
    body: values.body.trim(),
    post_type: values.post_type,
    tags,
    links,
    attachments: attachments.map((a) => a.key),
    visibility: values.visibility,
    status,
  };
  if (stock?.symbol) payload.stock = { symbol: stock.symbol, name: stock.name || stock.symbol, exchange: values.exchange || stock.exchange || 'OTHER' };
  // Editing: the community cannot change, and a cleared stock is sent as null.
  if (editing) {
    delete payload.community_id;
    if (!stock?.symbol && hadStock) payload.stock = null;
  }
  return payload;
}

export const validLink = (raw) => safeHref(raw);
