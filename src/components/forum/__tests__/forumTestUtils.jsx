import { vi } from 'vitest';

export const forumApiNames = [
  'feed', 'followingFeed', 'savedFeed', 'myFeed', 'discussionsFeed', 'post', 'comments', 'replies', 'communities', 'community',
  'communityMembers', 'trending', 'search', 'profile', 'userPosts', 'userComments', 'followers', 'following', 'options', 'me',
  'createPost', 'updatePost', 'deletePost', 'votePost', 'savePost', 'createComment', 'updateComment', 'deleteComment',
  'likeComment', 'pinComment', 'follow', 'updateMyProfile', 'createCommunity', 'updateCommunity', 'membership', 'favourite',
  'report', 'modPost', 'modComment', 'modQueue', 'ban', 'unban', 'addModerator', 'removeModerator', 'communityBans',
];

/** Resets every mock on `api` to a harmless empty-state default. */
export function resetForumApi(api) {
  forumApiNames.forEach((n) => api[n].mockReset());
  const empty = { items: [], next_cursor: null };
  ['feed', 'followingFeed', 'savedFeed', 'myFeed', 'discussionsFeed', 'comments', 'communities', 'userPosts', 'userComments', 'followers', 'following']
    .forEach((n) => api[n].mockResolvedValue(empty));
  api.post.mockRejectedValue({ response: { status: 404, data: { error: 'Post not found' } } });
  api.trending.mockResolvedValue({ posts: [], stocks: [], communities: [], tags: [] });
  api.modQueue.mockResolvedValue({ pending_posts: [], reports: [], next_cursor: null });
  api.communityMembers.mockResolvedValue({ items: [], next_cursor: null });
  api.communityBans.mockResolvedValue({ items: [], next_cursor: null });
  api.me.mockResolvedValue({ author: { id: 'u1', handle: 'me', display_name: 'Me' }, favourite_communities: [] });
  api.options.mockResolvedValue({ limits: { title_max: 300, body_max: 20000, comment_max: 5000, tags_max: 5, links_max: 5, attachments_max: 5, attachment_bytes: 5242880 } });
}

export const author = (over = {}) => ({ id: 'a1', handle: 'asha', display_name: 'Asha Rao', avatar_url: null, role_label: 'SEBI Registered Research Analyst', verified: true, ...over });

export const makePost = (over = {}) => ({
  id: 'p1', slug: 'nifty-view', url: '/forum/post/nifty-view', title: 'Nifty outlook', excerpt: 'Short take on the index.',
  community: { id: 'c1', slug: 'indian-market', name: 'Indian Market', icon_url: null }, author: author(), post_type: 'bullish',
  stock: { symbol: 'RELIANCE', name: 'Reliance Industries', exchange: 'NSE' }, tags: ['nifty'], score: 10, upvotes: 12, downvotes: 2,
  comment_count: 3, view_count: 40, has_attachments: false, is_pinned: false, is_locked: false, status: 'published', visibility: 'everyone',
  created_at: '2026-11-20T10:00:00Z', edited_at: null, viewer: { vote: 0, saved: false, is_author: false, can_moderate: false }, ...over,
});

export const makeComment = (over = {}) => ({
  id: 'k1', post_id: 'p1', parent_id: null, author: author({ id: 'a2', handle: 'ravi', display_name: 'Ravi', verified: false, role_label: 'Member' }),
  body: 'First comment', depth: 0, like_count: 1, status: 'published', is_pinned: false, created_at: '2026-11-20T11:00:00Z', edited_at: null,
  children: [], more_children: 0, viewer: { liked: false, is_author: false, can_moderate: false }, ...over,
});

export const makeCommunity = (over = {}) => ({
  id: 'c1', slug: 'indian-market', name: 'Indian Market', description: 'Indian equities.', rules: [{ title: 'Be kind', body: '' }],
  icon_url: null, banner_url: null, type: 'public', is_official: true, member_count: 100, post_count: 20, created_at: '2026-01-01T00:00:00Z',
  moderators: [], viewer: { is_member: false, role: null, is_banned: false }, ...over,
});

/** Fresh object of vi.fn()s for every forumApi method. */
export const createApiMock = () => Object.fromEntries(forumApiNames.map((n) => [n, vi.fn()]));
