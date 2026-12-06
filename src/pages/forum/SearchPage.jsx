import { Link, useSearchParams } from 'react-router-dom';
import { Search, TrendingUp } from 'lucide-react';
import { AuthorAvatar, EmptyPanel, ListSkeleton, QueryError, VerifiedTick } from '@/components/forum/ForumBits';
import { plural } from '@/components/forum/forumFormat';
import { ForumSearchBox, SortChips } from '@/components/forum/ForumHeader';
import FollowButton from '@/components/forum/FollowButton';
import PostCard from '@/components/forum/PostCard';
import { CommunityCard } from './CommunitiesPage';
import { useSearchResults } from '@/components/forum/useForumData';
import LoadMore from '@/components/forum/LoadMore';
import { useDocumentMeta } from '@/lib/useDocumentMeta';

const TYPES = ['all', 'posts', 'communities', 'users', 'stocks'];
const LABELS = { all: 'All', posts: 'Posts', communities: 'Communities', users: 'Users', stocks: 'Stocks' };

/** /forum/search?q=&type= */
export default function SearchPage() {
  const [params] = useSearchParams();
  const q = (params.get('q') || '').trim();
  const type = TYPES.includes(params.get('type')) ? params.get('type') : 'all';
  const query = useSearchResults({ q, type });
  useDocumentMeta({ title: q ? `Search: ${q} | Protocall Social Forum` : 'Search | Protocall Social Forum' });
  const tabs = TYPES.map((t) => ({ key: t, label: LABELS[t], to: `/forum/search?q=${encodeURIComponent(q)}${t === 'all' ? '' : `&type=${t}`}`, replace: true }));
  const d = query.data || {};
  const posts = d.posts || [];
  const communities = d.communities || [];
  const users = d.users || [];
  const stocks = d.stocks || [];
  const show = (t) => type === 'all' || type === t;
  const total = posts.length + communities.length + users.length + stocks.length;

  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Search</h1>
      <ForumSearchBox initial={q} />
      <SortChips items={tabs} current={type} label="Search results type" />
      {!q ? <EmptyPanel icon={Search} title="Search the forum">Look for posts, stocks, hashtags, communities or members.</EmptyPanel>
        : query.isPending ? <ListSkeleton count={3} />
        : query.isError ? <QueryError error={query.error} onRetry={query.refetch} />
        : total === 0 ? <EmptyPanel icon={Search} title={`No results for "${q}"`}>Check the spelling or try a different keyword.</EmptyPanel>
        : (
          <div className="space-y-6">
            {show('posts') && posts.length > 0 && (
              <section aria-labelledby="sr-posts" className="space-y-3"><h2 id="sr-posts" className="font-semibold">Posts</h2>
                <ul className="space-y-3">{posts.map((p) => <li key={p.id}><PostCard post={p} /></li>)}</ul>
                <LoadMore hasNextPage={Boolean(query.hasNextPage)} isFetchingNextPage={query.isFetchingNextPage} fetchNextPage={query.fetchNextPage} error={query.isError} /></section>
            )}
            {show('communities') && communities.length > 0 && (
              <section aria-labelledby="sr-comm" className="space-y-3"><h2 id="sr-comm" className="font-semibold">Communities</h2>
                <ul className="grid gap-3 sm:grid-cols-2">{communities.map((c) => <CommunityCard key={c.id} community={c} />)}</ul></section>
            )}
            {show('users') && users.length > 0 && (
              <section aria-labelledby="sr-users" className="space-y-2"><h2 id="sr-users" className="font-semibold">Users</h2>
                <ul className="divide-y divide-border rounded-xl border border-border bg-card px-3">
                  {users.map((a) => (
                    <li key={a.id} className="flex items-center gap-3 py-2.5">
                      <AuthorAvatar author={a} />
                      <Link to={`/forum/u/${encodeURIComponent(a.handle)}`} className="flex min-w-0 flex-1 flex-col hover:text-primary">
                        <span className="flex items-center gap-1 truncate text-sm font-semibold">{a.display_name}{a.verified && <VerifiedTick />}</span>
                        <span className="truncate text-xs text-muted-foreground">@{a.handle}{a.role_label ? ` · ${a.role_label}` : ''}</span>
                      </Link>
                      <FollowButton author={a} />
                    </li>
                  ))}
                </ul></section>
            )}
            {show('stocks') && stocks.length > 0 && (
              <section aria-labelledby="sr-stocks" className="space-y-2"><h2 id="sr-stocks" className="font-semibold">Stocks</h2>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {stocks.map((s) => (
                    <li key={s.symbol}>
                      <Link to={`/forum?stock=${encodeURIComponent(s.symbol)}`} className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-sm transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <TrendingUp className="h-4 w-4 text-primary" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{s.name || s.symbol} <span className="text-muted-foreground">· {s.symbol}</span></span>
                        <span className="text-xs text-muted-foreground">{plural(s.post_count, 'post')}</span>
                      </Link>
                    </li>
                  ))}
                </ul></section>
            )}
          </div>
        )}
    </>
  );
}
