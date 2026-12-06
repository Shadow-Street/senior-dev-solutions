import PropTypes from 'prop-types';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Search, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import CommunityDialog from '@/components/forum/CommunityDialog';
import { EmptyPanel, ListSkeleton, QueryError } from '@/components/forum/ForumBits';
import { plural } from '@/components/forum/forumFormat';
import { useForumAuth } from '@/components/forum/forumAuth';
import JoinButton from '@/components/forum/JoinButton';
import LoadMore from '@/components/forum/LoadMore';
import { useCommunities } from '@/components/forum/useForumData';
import { canonicalFor, useDocumentMeta } from '@/lib/useDocumentMeta';

const SORTS = [['popular', 'Most popular'], ['new', 'Newest'], ['name', 'A to Z']];

export function CommunityCard({ community }) {
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm transition-all duration-200 hover:border-primary/30 hover:shadow-md">
      <div className="flex items-start gap-3">
        {community.icon_url
          ? <img src={community.icon_url} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
          : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 font-bold text-primary" aria-hidden="true">{community.name.charAt(0).toUpperCase()}</span>}
        <div className="min-w-0 flex-1">
          <Link to={`/forum/community/${community.slug}`} className="block truncate font-semibold text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">{community.name}</Link>
          <p className="text-xs text-muted-foreground">{plural(community.member_count, 'member')} · {plural(community.post_count, 'post')}{community.is_official ? ' · Official' : ''}</p>
        </div>
        <JoinButton community={community} />
      </div>
      {community.description && <p className="line-clamp-2 text-sm text-muted-foreground">{community.description}</p>}
    </li>
  );
}
CommunityCard.propTypes = { community: PropTypes.object.isRequired };

/** /forum/communities: directory with search and sort. */
export default function CommunitiesPage() {
  const [params, setParams] = useSearchParams();
  const { requireAuth } = useForumAuth();
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState(params.get('q') || '');
  const q = params.get('q') || '';
  const sort = SORTS.some(([v]) => v === params.get('sort')) ? params.get('sort') : 'popular';
  const query = useCommunities({ q: q || undefined, sort });
  useDocumentMeta({ title: 'Communities | Protocall Social Forum', description: 'Browse investor communities on the Protocall Social Forum.', canonical: canonicalFor('/forum/communities') });

  const update = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Communities</h1>
          <p className="mt-1 text-sm text-muted-foreground">Find a topic and join the conversation.</p>
        </div>
        <Button onClick={() => { if (requireAuth('Sign in to create a community.')) setCreating(true); }}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Create community</Button>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <form role="search" className="relative flex-1" onSubmit={(e) => { e.preventDefault(); update('q', draft.trim()); }}>
          <label htmlFor="community-search" className="sr-only">Search communities</label>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input id="community-search" type="search" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search communities" className="pl-9" />
        </form>
        <label htmlFor="community-sort" className="sr-only">Sort communities</label>
        <select id="community-sort" value={sort} onChange={(e) => update('sort', e.target.value === 'popular' ? '' : e.target.value)}
          className="h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      {query.isPending ? <ListSkeleton count={4} />
        : query.isError && !query.items.length ? <QueryError error={query.error} onRetry={query.refetch} />
        : query.items.length === 0 ? <EmptyPanel icon={Users} title={q ? 'No communities match your search' : 'No communities yet'}>{q ? 'Try a different name.' : 'Create the first community for your favourite topic.'}</EmptyPanel>
        : (
          <>
            <ul className="grid gap-3 sm:grid-cols-2" aria-label="Communities">
              {query.items.map((c) => <CommunityCard key={c.id} community={c} />)}
            </ul>
            <LoadMore hasNextPage={Boolean(query.hasNextPage)} isFetchingNextPage={query.isFetchingNextPage} fetchNextPage={query.fetchNextPage} error={query.isError} />
          </>
        )}
      <CommunityDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
