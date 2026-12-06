import { QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { forumApi } from '@/lib/forumApi';
import { useForumAuth } from './forumAuth';

/** Module-level client: the forum brings its own provider, like the advisor portal. */
export const forumQueryClient = new QueryClient();

const NO_RETRY = [400, 401, 403, 404, 422, 429, 503];
const QUERY_DEFAULTS = {
  staleTime: 20_000,
  refetchOnWindowFocus: false,
  retry: (count, error) => count < 1 && !NO_RETRY.includes(error?.response?.status),
};

export const forumKeys = {
  all: ['forum'],
  feed: (kind, params) => ['forum', 'feed', kind, params || {}],
  post: (slug) => ['forum', 'post', slug],
  comments: (slug, sort) => ['forum', 'comments', slug, sort || 'best'],
  communities: (params) => ['forum', 'communities', params || {}],
  community: (slug) => ['forum', 'community', slug],
  trending: ['forum', 'trending'],
  profile: (handle) => ['forum', 'profile', handle],
  userList: (kind, handle) => ['forum', 'user', kind, handle],
  search: (params) => ['forum', 'search', params || {}],
  options: ['forum', 'options'],
  me: ['forum', 'me'],
  followState: ['forum', 'follow-state'],
};

const FEEDS = {
  all: forumApi.feed,
  following: forumApi.followingFeed,
  saved: forumApi.savedFeed,
  mine: forumApi.myFeed,
  discussions: forumApi.discussionsFeed,
};

/** Keeps the first occurrence of each id (cursor pages can overlap when content changes between loads). */
export function uniqueById(list) {
  const seen = new Set();
  return list.filter((item) => {
    const key = item?.id;
    if (key === undefined || key === null) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Cancels in-flight REFETCHES only. A query that has no data yet is a first
 * load: cancelling it in TanStack Query v5 leaves it pending forever.
 */
const cancelRefetches = (qc) => qc.cancelQueries({ queryKey: forumKeys.all, predicate: (q) => q.state.data !== undefined });

/** Cursor pages -> one flat list plus the query, for infinite scroll. */
function useCursorQuery(queryKey, fetchPage, enabled = true) {
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.next_cursor || undefined,
    enabled,
    ...QUERY_DEFAULTS,
  });
  const items = query.data ? uniqueById(query.data.pages.flatMap((p) => p?.items || [])) : [];
  return { ...query, items };
}

export const useFeed = (kind, params, enabled = true) =>
  useCursorQuery(forumKeys.feed(kind, params), (cursor) => FEEDS[kind]({ ...params, cursor }), enabled);

export const useComments = (slug, sort) =>
  useCursorQuery(forumKeys.comments(slug, sort), (cursor) => forumApi.comments(slug, { sort, cursor }), Boolean(slug));

export const useCommunities = (params) =>
  useCursorQuery(forumKeys.communities(params), (cursor) => forumApi.communities({ ...params, cursor }));

export const useUserList = (kind, handle, enabled = true) =>
  useCursorQuery(forumKeys.userList(kind, handle), (cursor) => forumApi[kind](handle, { cursor }), enabled && Boolean(handle));

export const useCommunityMembers = (slug, enabled = true) =>
  useCursorQuery(['forum', 'members', slug], (cursor) => forumApi.communityMembers(slug, { cursor }), enabled && Boolean(slug));

/** Current bans in a community (moderators only). */
export const useCommunityBans = (slug, enabled = true) =>
  useCursorQuery(['forum', 'bans', slug], (cursor) => forumApi.communityBans(slug, { cursor }), enabled && Boolean(slug));

/** Pending posts and open reports for a community's moderators. */
export const useModQueue = (slug, enabled = true) =>
  useQuery({ queryKey: ['forum', 'modqueue', slug], queryFn: () => forumApi.modQueue(slug), enabled: enabled && Boolean(slug), ...QUERY_DEFAULTS, staleTime: 10_000 });

/** Search: first page carries every section; later pages (type=posts only) add posts. */
export function useSearchResults(params) {
  const query = useInfiniteQuery({
    queryKey: forumKeys.search(params),
    queryFn: ({ pageParam }) => forumApi.search({ ...params, cursor: pageParam }),
    initialPageParam: undefined,
    getNextPageParam: (last) => (params.type === 'posts' && last?.next_cursor) || undefined,
    enabled: Boolean(params.q),
    ...QUERY_DEFAULTS,
  });
  const first = query.data?.pages?.[0];
  const data = first ? { ...first, posts: uniqueById(query.data.pages.flatMap((p) => p?.posts || [])) } : undefined;
  return { ...query, data };
}

export const usePost = (slug) =>
  useQuery({ queryKey: forumKeys.post(slug), queryFn: () => forumApi.post(slug), enabled: Boolean(slug), ...QUERY_DEFAULTS });

export const useCommunity = (slug) =>
  useQuery({ queryKey: forumKeys.community(slug), queryFn: () => forumApi.community(slug), enabled: Boolean(slug), ...QUERY_DEFAULTS });

export const useProfile = (handle) =>
  useQuery({ queryKey: forumKeys.profile(handle), queryFn: () => forumApi.profile(handle), enabled: Boolean(handle), ...QUERY_DEFAULTS });

export const useTrending = () =>
  useQuery({ queryKey: forumKeys.trending, queryFn: forumApi.trending, ...QUERY_DEFAULTS, staleTime: 60_000 });

export const useForumOptions = () =>
  useQuery({ queryKey: forumKeys.options, queryFn: forumApi.options, ...QUERY_DEFAULTS, staleTime: 10 * 60_000 });

/** The signed-in member's own forum profile (handle, favourite communities). */
export const useMyForumProfile = (enabled) =>
  useQuery({ queryKey: forumKeys.me, queryFn: forumApi.me, enabled, ...QUERY_DEFAULTS, staleTime: 60_000 });

/** Handles followed or unfollowed in this session ({ [handle]: boolean }). Cleared with the cache when the signed-in user changes (ForumApp). */
export const useFollowState = () =>
  useQuery({ queryKey: forumKeys.followState, queryFn: () => ({}), initialData: {}, staleTime: Infinity }).data;

export const favouriteSlugs = (me) =>
  (me?.favourite_communities || []).map((c) => (typeof c === 'string' ? c : c?.slug)).filter(Boolean);

// ---------------------------------------------------------------------------
// Cache patching shared by the optimistic mutations
// ---------------------------------------------------------------------------

/** Rebuilds `node` with `patch` applied to every object that `match` accepts. */
export function mapTree(node, match, patch) {
  if (Array.isArray(node)) {
    let changed = false;
    const out = node.map((n) => {
      const r = mapTree(n, match, patch);
      if (r !== n) changed = true;
      return r;
    });
    return changed ? out : node;
  }
  if (node && typeof node === 'object') {
    const cur = match(node) ? patch(node) : node;
    let changed = cur !== node;
    const out = { ...cur };
    Object.keys(cur).forEach((k) => {
      const v = cur[k];
      if (v && typeof v === 'object') {
        const r = mapTree(v, match, patch);
        if (r !== v) { out[k] = r; changed = true; }
      }
    });
    return changed ? out : node;
  }
  return node;
}

export const isPost = (id) => (o) => o.id === id && 'comment_count' in o && 'score' in o;
export const isComment = (id) => (o) => o.id === id && 'like_count' in o && 'post_id' in o;
export const isCommunity = (slug) => (o) => o.slug === slug && 'member_count' in o && 'post_count' in o;
export const isProfile = (handle) => (o) => o.author?.handle === handle && o.counts && 'followers' in o.counts;

/** Applies a patch to every cached forum entity; returns snapshots to roll back. */
export function patchForumCaches(qc, match, patch) {
  const snapshots = qc.getQueriesData({ queryKey: forumKeys.all });
  qc.setQueriesData({ queryKey: forumKeys.all }, (data) => mapTree(data, match, patch));
  return snapshots;
}

export function rollbackCaches(qc, snapshots) {
  (snapshots || []).forEach(([key, data]) => qc.setQueryData(key, data));
}

/** Optimistic mutation: patch caches now, roll back and report on failure. */
function useOptimistic({ mutationFn, match, patch, settle, onFailure }) {
  const qc = useQueryClient();
  const { notifyError } = useForumAuth();
  return useMutation({
    mutationFn,
    onMutate: async (vars) => {
      await cancelRefetches(qc);
      return { snapshots: patchForumCaches(qc, match(vars), (o) => patch(o, vars)) };
    },
    onError: (error, vars, ctx) => {
      rollbackCaches(qc, ctx?.snapshots);
      if (onFailure) onFailure(qc, vars);
      notifyError(error);
    },
    onSuccess: (data, vars) => {
      if (settle) patchForumCaches(qc, match(vars), (o) => settle(o, data, vars));
    },
  });
}

/** Up/down vote. `value` is the target state (-1, 0, 1). */
export const useVotePost = () =>
  useOptimistic({
    mutationFn: ({ post, value }) => forumApi.votePost(post.id, value),
    match: ({ post }) => isPost(post.id),
    patch: (p, { value }) => {
      const cur = p.viewer?.vote || 0;
      return {
        ...p,
        score: (p.score || 0) + value - cur,
        upvotes: (p.upvotes || 0) - (cur === 1 ? 1 : 0) + (value === 1 ? 1 : 0),
        downvotes: (p.downvotes || 0) - (cur === -1 ? 1 : 0) + (value === -1 ? 1 : 0),
        viewer: { ...p.viewer, vote: value },
      };
    },
    settle: (p, data) => ({
      ...p,
      score: data?.score ?? p.score,
      upvotes: data?.upvotes ?? p.upvotes,
      downvotes: data?.downvotes ?? p.downvotes,
      viewer: { ...p.viewer, vote: data?.vote ?? p.viewer?.vote ?? 0 },
    }),
  });

export const useSavePost = () =>
  useOptimistic({
    mutationFn: ({ post, saved }) => forumApi.savePost(post.id, saved),
    match: ({ post }) => isPost(post.id),
    patch: (p, { saved }) => ({ ...p, viewer: { ...p.viewer, saved } }),
  });

export const useLikeComment = () =>
  useOptimistic({
    mutationFn: ({ comment, liked }) => forumApi.likeComment(comment.id, liked),
    match: ({ comment }) => isComment(comment.id),
    patch: (c, { liked }) => {
      const was = Boolean(c.viewer?.liked);
      return { ...c, like_count: Math.max(0, (c.like_count || 0) + (liked ? 1 : 0) - (was ? 1 : 0)), viewer: { ...c.viewer, liked } };
    },
    settle: (c, data) => ({ ...c, like_count: data?.like_count ?? c.like_count }),
  });

export const useMembership = () =>
  useOptimistic({
    mutationFn: ({ community, member }) => forumApi.membership(community.slug, member),
    match: ({ community }) => isCommunity(community.slug),
    patch: (c, { member }) => {
      const was = Boolean(c.viewer?.is_member);
      return {
        ...c,
        member_count: Math.max(0, (c.member_count || 0) + (member ? 1 : 0) - (was ? 1 : 0)),
        viewer: { ...c.viewer, is_member: member, role: member ? c.viewer?.role || 'member' : null },
      };
    },
    settle: (c, data) => ({ ...c, member_count: data?.member_count ?? c.member_count }),
  });

/** Follow / unfollow a member; keeps profile counts and the session follow map in step. */
export function useFollow() {
  const qc = useQueryClient();
  const { notifyError } = useForumAuth();
  const setState = (handle, value) =>
    qc.setQueryData(forumKeys.followState, (prev) => ({ ...(prev || {}), [handle]: value }));
  return useMutation({
    mutationFn: ({ handle, following }) => forumApi.follow(handle, following),
    onMutate: async ({ handle, following }) => {
      await cancelRefetches(qc);
      const snapshots = qc.getQueriesData({ queryKey: forumKeys.all });
      qc.setQueriesData({ queryKey: forumKeys.all }, (data) => mapTree(data, isProfile(handle), (p) => {
        const was = Boolean(p.viewer?.is_following);
        return {
          ...p,
          counts: { ...p.counts, followers: Math.max(0, (p.counts.followers || 0) + (following ? 1 : 0) - (was ? 1 : 0)) },
          viewer: { ...p.viewer, is_following: following },
        };
      }));
      setState(handle, following);
      return { snapshots };
    },
    onError: (error, vars, ctx) => {
      rollbackCaches(qc, ctx?.snapshots);
      notifyError(error);
    },
    onSuccess: (data, { handle }) => {
      if (data && typeof data.following === 'boolean') setState(handle, data.following);
      qc.invalidateQueries({ queryKey: ['forum', 'feed', 'following'] });
    },
  });
}

/** Favourite star on a community; mirrors into the cached /me profile. */
export function useFavourite() {
  const qc = useQueryClient();
  const { notifyError } = useForumAuth();
  return useMutation({
    mutationFn: ({ slug, favourite }) => forumApi.favourite(slug, favourite),
    onMutate: async ({ slug, favourite }) => {
      await qc.cancelQueries({ queryKey: forumKeys.me, predicate: (q) => q.state.data !== undefined });
      const prev = qc.getQueryData(forumKeys.me);
      qc.setQueryData(forumKeys.me, (me) => {
        const slugs = favouriteSlugs(me).filter((s) => s !== slug);
        return { ...(me || {}), favourite_communities: favourite ? [...slugs, slug] : slugs };
      });
      return { prev };
    },
    onError: (error, vars, ctx) => {
      qc.setQueryData(forumKeys.me, ctx?.prev);
      notifyError(error);
    },
    // The PUT/DELETE reply lists community ids while GET /me lists slugs, so the
    // optimistic slug list is kept and /me is re-read to settle on the server's.
    onSuccess: () => qc.invalidateQueries({ queryKey: forumKeys.me }),
  });
}

// ---------------------------------------------------------------------------
// Comment tree edits (written straight into the cache, no refetch needed)
// ---------------------------------------------------------------------------

const bumpPostComments = (qc, postId, delta) =>
  qc.setQueriesData({ queryKey: forumKeys.all }, (data) =>
    mapTree(data, isPost(postId), (p) => ({ ...p, comment_count: Math.max(0, (p.comment_count || 0) + delta) })));

/** Adds a freshly created comment to its parent (or the top of the thread). */
export function insertComment(qc, slug, postId, comment) {
  if (comment.parent_id) {
    qc.setQueriesData({ queryKey: ['forum', 'comments', slug] }, (data) =>
      mapTree(data, isComment(comment.parent_id), (c) => ({ ...c, children: [...(c.children || []), { children: [], more_children: 0, ...comment }] })));
  } else {
    qc.setQueriesData({ queryKey: ['forum', 'comments', slug] }, (data) => {
      if (!data?.pages?.length) return data;
      const [first, ...rest] = data.pages;
      return { ...data, pages: [{ ...first, items: [{ children: [], more_children: 0, ...comment }, ...(first.items || [])] }, ...rest] };
    });
  }
  bumpPostComments(qc, postId, 1);
}

export function useCreateComment(post) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ body, parentId }) => forumApi.createComment(post.id, body, parentId),
    onSuccess: (comment) => insertComment(qc, post.slug, post.id, comment),
  });
}

export function useEditComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ comment, body }) => forumApi.updateComment(comment.id, body),
    onSuccess: (data, { comment, body }) =>
      qc.setQueriesData({ queryKey: forumKeys.all }, (d) =>
        mapTree(d, isComment(comment.id), (c) => ({ ...c, body: data?.body ?? body, edited_at: data?.edited_at || new Date().toISOString() }))),
  });
}

export function useDeleteComment(post) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ comment }) => forumApi.deleteComment(comment.id),
    onSuccess: (data, { comment }) => {
      qc.setQueriesData({ queryKey: forumKeys.all }, (d) =>
        mapTree(d, isComment(comment.id), (c) => ({ ...c, status: 'deleted', body: null, author: null, viewer: undefined })));
      if (post) bumpPostComments(qc, post.id, -1);
    },
  });
}

export function usePinComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ comment }) => forumApi.pinComment(comment.id),
    onSuccess: (data, { comment }) => {
      qc.setQueriesData({ queryKey: forumKeys.all }, (d) =>
        mapTree(d, (o) => o.post_id === comment.post_id && 'like_count' in o && 'is_pinned' in o,
          (c) => ({ ...c, is_pinned: c.id === comment.id })));
      qc.invalidateQueries({ queryKey: ['forum', 'comments'] });
    },
  });
}

/** "Load more replies": appends the next page of replies into the cached comment. */
export function useLoadReplies(slug, sort = 'best') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ comment }) => forumApi.replies(comment.id, { cursor: comment.replies_cursor, sort }),
    onSuccess: (page, { comment }) =>
      qc.setQueriesData({ queryKey: ['forum', 'comments', slug] }, (d) =>
        mapTree(d, isComment(comment.id), (c) => ({
          ...c,
          children: [...(c.children || []), ...(page?.items || []).filter((n) => !(c.children || []).some((x) => x.id === n.id))],
          more_children: page?.next_cursor ? Math.max(1, (c.more_children || 0) - (page?.items || []).length) : 0,
          replies_cursor: page?.next_cursor || null,
        }))),
  });
}

/** Moderator remove (reason required) / restore of someone else's comment. */
export function useModerateComment(post) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ comment, action, reason }) => forumApi.modComment(comment.id, action, reason),
    onSuccess: (data, { comment, action }) => {
      if (action === 'remove') {
        qc.setQueriesData({ queryKey: forumKeys.all }, (d) =>
          mapTree(d, isComment(comment.id), (c) => ({ ...c, status: 'removed', body: null, author: null })));
        if (post) bumpPostComments(qc, post.id, -1);
      } else {
        qc.invalidateQueries({ queryKey: ['forum', 'comments'] });
        qc.invalidateQueries({ queryKey: ['forum', 'post'] });
      }
    },
  });
}
