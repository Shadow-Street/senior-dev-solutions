import apiClient from '@/lib/apiClient';

/**
 * Social Forum API (docs/engineering/social-forum-plan.md section 7).
 * Thin wrappers on the shared client; everything returns response.data.
 * Lists are cursor pages: { items, next_cursor }.
 */
const clean = (params = {}) => {
  const out = {};
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  });
  return out;
};
const get = (url, params) => apiClient.get(`/forum${url}`, { params: clean(params) }).then((r) => r.data);
const send = (method, url, body) => apiClient({ method, url: `/forum${url}`, data: body }).then((r) => r.data);
const seg = encodeURIComponent;

export const forumApi = {
  // ---- public reads
  feed: (params) => get('/feed', params),
  followingFeed: (params) => get('/feed/following', params),
  savedFeed: (params) => get('/feed/saved', params),
  myFeed: (params) => get('/feed/mine', params),
  discussionsFeed: (params) => get('/feed/discussions', params),
  post: (slug) => get(`/posts/${seg(slug)}`),
  comments: (slug, params) => get(`/posts/${seg(slug)}/comments`, params),
  replies: (commentId, params) => get(`/comments/${seg(commentId)}/replies`, params),
  communities: (params) => get('/communities', params),
  community: (slug) => get(`/communities/${seg(slug)}`),
  communityMembers: (slug, params) => get(`/communities/${seg(slug)}/members`, params),
  trending: () => get('/trending'),
  search: (params) => get('/search', params),
  profile: (handle) => get(`/users/${seg(handle)}`),
  userPosts: (handle, params) => get(`/users/${seg(handle)}/posts`, params),
  userComments: (handle, params) => get(`/users/${seg(handle)}/comments`, params),
  followers: (handle, params) => get(`/users/${seg(handle)}/followers`, params),
  following: (handle, params) => get(`/users/${seg(handle)}/following`, params),
  options: () => get('/meta/options'),
  me: () => get('/me'),

  // ---- member actions
  createPost: (payload) => send('post', '/posts', payload),
  updatePost: (id, payload) => send('patch', `/posts/${seg(id)}`, payload),
  deletePost: (id) => send('delete', `/posts/${seg(id)}`),
  votePost: (id, value) => send('post', `/posts/${seg(id)}/vote`, { value }),
  savePost: (id, saved) => send(saved ? 'put' : 'delete', `/posts/${seg(id)}/save`),
  createComment: (postId, body, parentId) =>
    send('post', `/posts/${seg(postId)}/comments`, parentId ? { body, parent_id: parentId } : { body }),
  updateComment: (id, body) => send('patch', `/comments/${seg(id)}`, { body }),
  deleteComment: (id, reason) => send('delete', `/comments/${seg(id)}`, reason ? { reason } : undefined),
  likeComment: (id, liked) => send(liked ? 'put' : 'delete', `/comments/${seg(id)}/like`),
  pinComment: (id) => send('post', `/comments/${seg(id)}/pin`),
  follow: (handle, following) => send(following ? 'put' : 'delete', `/users/${seg(handle)}/follow`),
  updateMyProfile: (payload) => send('put', '/me/profile', payload),
  createCommunity: (payload) => send('post', '/communities', payload),
  updateCommunity: (slug, payload) => send('patch', `/communities/${seg(slug)}`, payload),
  membership: (slug, member) => send(member ? 'put' : 'delete', `/communities/${seg(slug)}/membership`),
  favourite: (slug, fav) => send(fav ? 'put' : 'delete', `/communities/${seg(slug)}/favourite`),
  report: ({ targetType, targetId, reason, note }) =>
    send('post', '/reports', clean({ target_type: targetType, target_id: targetId, reason, note })),
  modPost: (id, action, reason) => send('post', `/mod/posts/${seg(id)}`, clean({ action, reason })),
  modComment: (id, action, reason) => send('post', `/mod/comments/${seg(id)}`, clean({ action, reason })),

  // ---- community moderation (own community; owners also manage moderators)
  modQueue: (slug, params) => get('/mod/queue', { community: slug, ...params }),
  ban: (slug, userId, { reason, until }) => send('put', `/communities/${seg(slug)}/bans/${seg(userId)}`, clean({ reason, until })),
  /** Current bans in a community (moderators only): { items: [{ user, banned_until, permanent, reason, banned_by }], next_cursor }. */
  communityBans: (slug, params) => get(`/communities/${seg(slug)}/bans`, params),
  unban: (slug, userId) => send('delete', `/communities/${seg(slug)}/bans/${seg(userId)}`),
  addModerator: (slug, userId) => send('post', `/communities/${seg(slug)}/moderators`, { user_id: userId }),
  removeModerator: (slug, userId) => send('delete', `/communities/${seg(slug)}/moderators/${seg(userId)}`),

  // ---- admin (/api/forum/admin; admin and super_admin only)
  admin: {
    stats: (range) => get('/admin/stats', { range }),
    // Pending posts with review_reason (admins see every community); { pending_posts, reports, next_cursor }.
    queue: (params) => get('/mod/queue', params),
    posts: (params) => get('/admin/posts', params),
    comments: (params) => get('/admin/comments', params),
    communities: (params) => get('/admin/communities', params),
    updateCommunity: (id, payload) => send('patch', `/admin/communities/${seg(id)}`, payload),
    deleteCommunity: (id) => send('delete', `/admin/communities/${seg(id)}`),
    settings: () => get('/admin/settings'),
    saveSettings: (payload) => send('put', '/admin/settings', payload),
  },
};

/** User-facing text for a failed forum call; `code` is set for MIGRATION_PENDING. */
export function forumErrorInfo(error, fallback = 'Something went wrong. Please try again.') {
  const status = error?.response?.status;
  const code = error?.response?.data?.code;
  const serverMessage = error?.response?.data?.error;
  if (status === 503 && code === 'MIGRATION_PENDING') {
    return { kind: 'setup', status, message: 'The forum is being set up. Please check back shortly.' };
  }
  const FRIENDLY = {
    STAFF_REMOVED: 'Removed by Protocall staff. Only staff can restore it.',
    OWN_CONTENT: 'You cannot do that to your own content.',
    NOT_A_MEMBER: 'That person is not a member of this community yet.',
    ACCOUNT_TOO_NEW: 'Your account must be 3 days old to create a community.',
    RESERVED_NAME: 'That name is reserved. Please choose another.',
    HANDLE_RESERVED: 'That handle is reserved. Please choose another.',
    REASON_REQUIRED: 'Please give a reason (3 to 300 characters).',
    ALREADY_PUBLISHED: 'A published post cannot be turned back into a draft.',
    COMMUNITY_IMMUTABLE: 'A post cannot be moved to another community.',
  };
  if (FRIENDLY[code]) return { kind: status === 403 ? 'forbidden' : 'error', status, code, message: FRIENDLY[code] };
  if (code === 'BANNED') return { kind: 'forbidden', status, code, message: "You're banned from this community." };
  const LIMIT_CODES = ['POST_LIMIT', 'COMMENT_LIMIT'];
  if (code === 'CONTENT_BLOCKED') return { kind: 'blocked', status, code, message: serverMessage || 'This was blocked by the spam filter. Please edit it and try again.' };
  if (status === 429 && LIMIT_CODES.includes(code) && serverMessage) return { kind: 'rate', status, code, message: serverMessage };
  if (['MEMBERS_ONLY', 'LOCKED', 'MAX_DEPTH', 'CREATION_DISABLED', 'PIN_LIMIT', 'INVALID_STATE', 'EXISTS'].includes(code) && serverMessage) return { kind: status === 403 ? 'forbidden' : 'error', status, code, message: serverMessage };
  if (status === 429 && /upload/i.test(error?.config?.url || '')) return { kind: 'rate', status, message: 'Upload limit reached (30 per hour). Please try again later.' };
  if (status === 429) return { kind: 'rate', status, message: 'You are doing that too quickly. Please wait a moment and try again.' };
  if (status === 401) return { kind: 'auth', status, message: 'Sign in to continue.' };
  if (status === 403) return { kind: 'forbidden', status, message: serverMessage || 'You do not have permission to do that.' };
  if (status === 404) return { kind: 'notfound', status, message: serverMessage || 'This could not be found.' };
  if (!error?.response) return { kind: 'network', status: 0, message: 'Could not reach the server. Check your connection and try again.' };
  return { kind: 'error', status, message: serverMessage || fallback };
}

export const forumErrorMessage = (error, fallback) => forumErrorInfo(error, fallback).message;

/** Constants mirrored from the contract; /meta/options is authoritative when loaded. */
export const POST_TYPES = [
  { value: 'general_opinion', label: 'General Market Opinion' },
  { value: 'stock_analysis', label: 'Stock Analysis' },
  { value: 'bullish', label: 'Bullish View' },
  { value: 'bearish', label: 'Bearish View' },
  { value: 'news_update', label: 'News & Updates' },
  { value: 'educational', label: 'Educational Content' },
  { value: 'trading_idea', label: 'Trading Idea' },
];
export const EXCHANGES = ['NSE', 'BSE', 'NASDAQ', 'NYSE', 'OTHER'];
export const REPORT_REASONS = [
  { value: 'spam', label: 'Spam or promotion' },
  { value: 'misleading', label: 'Misleading information' },
  { value: 'manipulation', label: 'Pump and dump / manipulation' },
  { value: 'harassment', label: 'Abuse or harassment' },
  { value: 'private_info', label: 'Shares private information' },
  { value: 'other', label: 'Something else' },
];
export const DEFAULT_LIMITS = {
  title_max: 300, body_max: 20000, comment_max: 5000, tags_max: 5, links_max: 5, attachments_max: 5, attachment_bytes: 5242880,
};
export const postTypeLabel = (value) => POST_TYPES.find((t) => t.value === value)?.label || value;
