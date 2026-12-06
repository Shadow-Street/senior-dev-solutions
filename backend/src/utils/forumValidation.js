/**
 * Input validation for the Social Forum. Every validator returns `{ error }`
 * for a client mistake or `{ value }` holding ONLY the whitelisted, normalised
 * fields (callers write `value`, never `req.body`). Text is stored as plain
 * text: control characters are stripped and no HTML is ever stored or served.
 */
const path = require('path');
const C = require('./forumConstants');
const { publicImageKey } = require('./storageKeys');
const { slugify } = require('./forumPaging');

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g;

/** Single-line text: no control chars, whitespace collapsed. Null when not a string. */
const cleanLine = (v) => (typeof v === 'string' ? v.replace(CONTROL, '').replace(/\s+/g, ' ').trim() : null);

/** Multi-line text: control chars removed, newlines kept (max two blank lines in a row). */
const cleanBody = (v) => (typeof v === 'string'
  ? v.replace(/\r\n?/g, '\n').replace(CONTROL, '').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim()
  : null);

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function tagList(raw) {
  if (!Array.isArray(raw)) return { error: 'Tags must be a list' };
  const out = [];
  for (const item of raw) {
    const t = cleanLine(item);
    if (t === null) return { error: 'Tags must be text' };
    const tag = t.replace(/^#+/, '').toLowerCase();
    if (!tag) continue;
    if (!C.TAG_RE.test(tag)) return { error: 'Tags may use letters, numbers and underscores only (max 30 characters)' };
    if (!out.includes(tag)) out.push(tag);
  }
  if (out.length > C.LIMITS.tags_max) return { error: `Use at most ${C.LIMITS.tags_max} tags` };
  return { value: out };
}

function linkList(raw) {
  if (!Array.isArray(raw)) return { error: 'Links must be a list' };
  const out = [];
  for (const item of raw) {
    const s = cleanLine(item);
    if (s === null) return { error: 'Links must be text' };
    if (!s) continue;
    let u;
    try { u = new URL(s); } catch { return { error: 'Each link must be a full http(s) address' }; }
    if (!['http:', 'https:'].includes(u.protocol) || s.length > 500 || u.username || u.password) {
      return { error: 'Each link must be a full http(s) address' };
    }
    if (!out.includes(u.toString())) out.push(u.toString());
  }
  if (out.length > C.LIMITS.links_max) return { error: `Add at most ${C.LIMITS.links_max} links` };
  return { value: out };
}

/** "<uuid>-<name>.ext" -> "name.ext" for display. */
const displayName = (key) => path.basename(key).replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, '').slice(0, 150);

/**
 * Attachments are storage KEYS of files already uploaded through /files/upload.
 * public/ keys must be images; private/ keys must be the author's own
 * private/<author>/forum/<file> PDF. Accepts a key or { key, name?, size? }.
 */
function attachmentList(raw, authorId, hosts = new Set()) {
  if (!Array.isArray(raw)) return { error: 'Attachments must be a list' };
  if (raw.length > C.LIMITS.attachments_max) return { error: `Attach at most ${C.LIMITS.attachments_max} files` };
  const out = [];
  const escId = String(authorId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const privateRe = new RegExp(`^private/${escId}/forum/(?!\\.+$)(?!.*\\.\\.)[\\w.-]+$`);
  for (const item of raw) {
    const entry = typeof item === 'string' ? { key: item } : isObj(item) ? item : null;
    if (!entry || typeof entry.key !== 'string') return { error: 'Invalid attachment' };
    const ext = path.extname(entry.key).toLowerCase();
    let key = null;
    let kind = null;
    let mimetype = null;
    if (entry.key.startsWith('private/') || entry.key.includes('/files/view/private/')) {
      key = entry.key.startsWith('private/') ? entry.key : null;
      if (!key || !privateRe.test(key) || !C.DOCUMENT_EXTS[ext]) return { error: 'Documents must be your own PDF uploads' };
      kind = 'document';
      mimetype = C.DOCUMENT_EXTS[ext];
    } else {
      key = publicImageKey(entry.key, hosts);
      if (!key || !C.IMAGE_EXTS[ext]) return { error: 'Images must be JPG, PNG, WEBP or GIF uploads' };
      kind = 'image';
      mimetype = C.IMAGE_EXTS[ext];
    }
    if (out.some((a) => a.key === key)) continue;
    let size = null;
    if (entry.size !== undefined && entry.size !== null) {
      if (!Number.isInteger(entry.size) || entry.size < 0 || entry.size > C.LIMITS.attachment_bytes) return { error: 'Attachments may be at most 5 MB' };
      size = entry.size;
    }
    const name = cleanLine(entry.name) || displayName(key);
    out.push({ key, name: name.slice(0, 150), mimetype, size, kind });
  }
  return { value: out };
}

function stockValue(raw) {
  if (raw === null) return { value: { stock_symbol: null, stock_name: null, exchange: null } };
  if (!isObj(raw)) return { error: 'Stock must be an object' };
  const symbol = cleanLine(raw.symbol);
  if (!symbol) return { value: { stock_symbol: null, stock_name: null, exchange: null } };
  const sym = symbol.toUpperCase();
  if (!C.SYMBOL_RE.test(sym)) return { error: 'Stock symbol may use letters, numbers, & . and - only (max 20 characters)' };
  let name = null;
  if (raw.name !== undefined && raw.name !== null) {
    name = cleanLine(raw.name);
    if (name === null || name.length > 150) return { error: 'Stock name must be at most 150 characters' };
  }
  let exchange = null;
  if (raw.exchange !== undefined && raw.exchange !== null && raw.exchange !== '') {
    exchange = String(raw.exchange).toUpperCase();
    if (!C.EXCHANGES.includes(exchange)) return { error: `Exchange must be one of ${C.EXCHANGES.join(', ')}` };
  }
  return { value: { stock_symbol: sym, stock_name: name || null, exchange } };
}

/**
 * Post create / edit.
 *   create: community_id, title and body are required.
 *   edit:   only the fields present are validated and returned; community_id is ignored.
 * `status` may only be 'draft' or 'published' (a request, not a decision: the
 * spam filter may still turn a published request into 'pending').
 */
function validatePost(input, { create, authorId, hosts } = {}) {
  const b = isObj(input) ? input : {};
  const out = {};
  const L = C.LIMITS;

  if (create) {
    if (typeof b.community_id !== 'string' || !C.UUID_RE.test(b.community_id)) return { error: 'Choose a community' };
    out.community_id = b.community_id;
  }

  const status = b.status === undefined ? (create ? 'published' : undefined) : b.status;
  if (status !== undefined) {
    if (status !== 'draft' && status !== 'published') return { error: 'Status must be draft or published' };
    out.status = status;
  }
  const isDraft = status === 'draft';

  if (create || has(b, 'title')) {
    const title = cleanLine(b.title);
    if (title === null) return { error: 'Title is required' };
    if (title.length < (isDraft ? 1 : L.title_min)) return { error: isDraft ? 'Add a title to save a draft' : `Title must be at least ${L.title_min} characters` };
    if (title.length > L.title_max) return { error: `Title must be at most ${L.title_max} characters` };
    out.title = title;
  }
  if (create || has(b, 'body')) {
    const body = cleanBody(b.body);
    if (body === null) return { error: 'Write something in your post' };
    if (!isDraft && body.length < 1) return { error: 'Write something in your post' };
    if (body.length > L.body_max) return { error: `Post must be at most ${L.body_max} characters` };
    out.body = body;
  }
  if (has(b, 'post_type') || create) {
    const t = b.post_type === undefined ? 'general_opinion' : b.post_type;
    if (!C.POST_TYPES.includes(t)) return { error: 'Choose a valid post type' };
    out.post_type = t;
  }
  if (has(b, 'visibility') || create) {
    const v = b.visibility === undefined ? 'everyone' : b.visibility;
    if (!C.VISIBILITIES.includes(v)) return { error: 'Visibility must be everyone or followers' };
    out.visibility = v;
  }
  if (has(b, 'stock')) {
    const r = stockValue(b.stock);
    if (r.error) return r;
    Object.assign(out, r.value);
  }
  if (has(b, 'tags') || create) {
    const r = tagList(b.tags === undefined ? [] : b.tags);
    if (r.error) return r;
    out.tags = r.value;
  }
  if (has(b, 'links') || create) {
    const r = linkList(b.links === undefined ? [] : b.links);
    if (r.error) return r;
    out.links = r.value;
  }
  if (has(b, 'attachments') || create) {
    const r = attachmentList(b.attachments === undefined ? [] : b.attachments, authorId, hosts);
    if (r.error) return r;
    out.attachments = r.value;
  }
  return { value: out };
}

function validateComment(input) {
  const b = isObj(input) ? input : {};
  const body = cleanBody(b.body);
  if (!body) return { error: 'Write a comment' };
  if (body.length > C.LIMITS.comment_max) return { error: `Comment must be at most ${C.LIMITS.comment_max} characters` };
  const out = { body };
  if (b.parent_id !== undefined && b.parent_id !== null) {
    if (typeof b.parent_id !== 'string' || !C.UUID_RE.test(b.parent_id)) return { error: 'Invalid parent comment' };
    out.parent_id = b.parent_id;
  }
  return { value: out };
}

function rulesList(raw) {
  if (!Array.isArray(raw)) return { error: 'Rules must be a list' };
  if (raw.length > C.LIMITS.community_rules_max) return { error: `Add at most ${C.LIMITS.community_rules_max} rules` };
  const out = [];
  for (const r of raw) {
    if (!isObj(r)) return { error: 'Each rule needs a title' };
    const title = cleanLine(r.title);
    const body = r.body === undefined || r.body === null ? '' : cleanBody(r.body);
    if (!title || body === null) return { error: 'Each rule needs a title' };
    if (title.length > 80) return { error: 'Rule titles must be at most 80 characters' };
    if (body.length > 500) return { error: 'Rule text must be at most 500 characters' };
    out.push({ title, body });
  }
  return { value: out };
}

function imageKeyField(raw, label, hosts) {
  if (raw === null || raw === '') return { value: null };
  const key = publicImageKey(raw, hosts);
  if (!key || !C.IMAGE_EXTS[path.extname(key).toLowerCase()]) return { error: `${label} must be an uploaded JPG, PNG, WEBP or GIF image` };
  return { value: key };
}

/** Community create (`create: true`) / edit. */
function validateCommunity(input, { create, hosts } = {}) {
  const b = isObj(input) ? input : {};
  const out = {};
  if (create || has(b, 'name')) {
    const name = cleanLine(b.name);
    if (!name || name.length < 3) return { error: 'Community name must be at least 3 characters' };
    if (name.length > C.LIMITS.community_name_max) return { error: `Community name must be at most ${C.LIMITS.community_name_max} characters` };
    out.name = name;
  }
  if (create) {
    const slug = b.slug === undefined || b.slug === null || b.slug === '' ? slugify(out.name, 60) : String(b.slug).toLowerCase();
    if (!C.SLUG_RE.test(slug)) return { error: 'Community address may use lowercase letters, numbers and hyphens (3-80 characters)' };
    out.slug = slug;
  }
  if (create || has(b, 'description')) {
    const d = b.description === undefined || b.description === null ? '' : cleanBody(b.description);
    if (d === null) return { error: 'Description must be text' };
    if (d.length > C.LIMITS.community_description_max) return { error: `Description must be at most ${C.LIMITS.community_description_max} characters` };
    out.description = d;
  }
  if (create || has(b, 'rules')) {
    const r = rulesList(b.rules === undefined ? [] : b.rules);
    if (r.error) return r;
    out.rules = r.value;
  }
  if (create || has(b, 'type')) {
    const t = b.type === undefined ? 'public' : b.type;
    if (!C.COMMUNITY_TYPES.includes(t)) return { error: 'Type must be public or restricted' };
    out.type = t;
  }
  for (const [field, label] of [['icon_key', 'Icon'], ['banner_key', 'Banner']]) {
    if (has(b, field)) {
      const r = imageKeyField(b[field], label, hosts);
      if (r.error) return r;
      out[field] = r.value;
    }
  }
  return { value: out };
}

function validateProfile(input) {
  const b = isObj(input) ? input : {};
  const out = {};
  if (has(b, 'handle')) {
    const h = typeof b.handle === 'string' ? b.handle.trim().toLowerCase().replace(/^@/, '') : '';
    if (!C.HANDLE_RE.test(h)) return { error: 'Handle must be 3-30 characters: lowercase letters, numbers and underscores' };
    out.handle = h;
  }
  if (has(b, 'bio')) {
    const bio = b.bio === null ? '' : cleanBody(b.bio);
    if (bio === null || bio.length > C.LIMITS.bio_max) return { error: `Bio must be at most ${C.LIMITS.bio_max} characters` };
    out.bio = bio || null;
  }
  if (has(b, 'interests')) {
    if (!Array.isArray(b.interests) || b.interests.length > C.LIMITS.interests_max) return { error: `Choose at most ${C.LIMITS.interests_max} interests` };
    const list = [];
    for (const i of b.interests) {
      const v = cleanLine(i);
      if (!v || v.length > 40) return { error: 'Each interest must be 1-40 characters' };
      if (!list.some((x) => x.toLowerCase() === v.toLowerCase())) list.push(v);
    }
    out.interests = list;
  }
  return { value: out };
}

/** Search text for LIKE queries: letters/digits/space and & . - _ #, <= 60 chars. */
function parseForumQuery(value) {
  if (typeof value !== 'string') return null;
  const q = cleanLine(value);
  if (!q || q.length > 60) return null;
  return /^[\p{L}\p{N} &._#-]+$/u.test(q) ? q : null;
}

/** Escapes LIKE wildcards. */
const likeEscape = (s) => String(s).replace(/[\\%_]/g, (c) => `\\${c}`);

const mentionsOf = (text) => {
  const out = new Set();
  const re = /(?<![\w@])@([a-z0-9_]{3,30})\b/g;
  let m;
  while ((m = re.exec(String(text || '').toLowerCase())) && out.size < 5) out.add(m[1]);
  return [...out];
};

module.exports = {
  cleanLine, cleanBody, validatePost, validateComment, validateCommunity, validateProfile,
  parseForumQuery, likeEscape, mentionsOf, tagList, linkList, attachmentList, displayName,
};
