import { useState } from 'react';
import PropTypes from 'prop-types';
import { Link, useLocation } from 'react-router-dom';
import { Bookmark, Flame, MessageCircle, PenSquare, Plus, Star, UserCheck, Users } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import CommunityDialog from './CommunityDialog';
import { useForumAuth } from './forumAuth';
import { favouriteSlugs, useCommunities, useFavourite, useMyForumProfile } from './useForumData';

export const DISCLAIMER_LEFT = 'Community opinions are user-generated and not personalised investment advice.';

const FEEDS = [
  { to: '/forum', label: 'All', icon: Flame, match: (p) => ['/forum', '/forum/trending', '/forum/new', '/forum/top'].includes(p) },
  { to: '/forum/saved', label: 'Saved', icon: Bookmark },
  { to: '/forum/following', label: 'Following', icon: UserCheck },
  { to: '/forum/mine', label: 'My Posts', icon: PenSquare },
  { to: '/forum/discussions', label: 'My Discussions', icon: MessageCircle },
];

const ITEM = 'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function CommunityRow({ community, favourite, onNavigate }) {
  const { requireAuth } = useForumAuth();
  const fav = useFavourite();
  const location = useLocation();
  const href = `/forum/community/${community.slug}`;
  const active = location.pathname === href;
  return (
    <li className="group flex items-center">
      <Link
        to={href} onClick={onNavigate} aria-current={active ? 'page' : undefined}
        className={cn(ITEM, 'min-w-0 flex-1 text-foreground hover:bg-surface-2', active && 'bg-premium-muted font-semibold text-primary')}
      >
        {community.icon_url
          ? <img src={community.icon_url} alt="" className="h-5 w-5 shrink-0 rounded-full object-cover" />
          : <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary" aria-hidden="true">{community.name.charAt(0).toUpperCase()}</span>}
        <span className="truncate">{community.name}</span>
      </Link>
      <button
        type="button" aria-pressed={favourite} aria-label={`${favourite ? 'Remove' : 'Add'} ${community.name} ${favourite ? 'from' : 'to'} favourites`}
        onClick={() => { if (requireAuth('Sign in to favourite communities.')) fav.mutate({ slug: community.slug, favourite: !favourite }); }}
        className={cn('mr-1 rounded-full p-1.5 text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', favourite ? 'text-primary' : 'opacity-60 group-hover:opacity-100')}
      >
        <Star className={cn('h-4 w-4', favourite && 'fill-current')} aria-hidden="true" />
      </button>
    </li>
  );
}
CommunityRow.propTypes = { community: PropTypes.object.isRequired, favourite: PropTypes.bool, onNavigate: PropTypes.func };

/** "Your feed" links and the communities list; shared by the left rail and the mobile sheet. */
export default function ForumNav({ onNavigate }) {
  const location = useLocation();
  const { isAuthed, requireAuth } = useForumAuth();
  const { items, isPending, isError, refetch } = useCommunities({ sort: 'popular' });
  const me = useMyForumProfile(isAuthed).data;
  const [creating, setCreating] = useState(false);
  const favs = new Set(favouriteSlugs(me));
  const shown = items
    .filter((c) => c.is_official || c.viewer?.is_member || favs.has(c.slug))
    .sort((a, b) => Number(favs.has(b.slug)) - Number(favs.has(a.slug)));

  return (
    <nav aria-label="Forum navigation" className="space-y-5">
      <section aria-labelledby="forum-your-feed">
        <h2 id="forum-your-feed" className="px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Your feed</h2>
        <ul className="space-y-0.5">
          {FEEDS.map(({ to, label, icon: Icon, match }) => {
            const active = match ? match(location.pathname) : location.pathname === to;
            return (
              <li key={to}>
                <Link to={to} onClick={onNavigate} aria-current={active ? 'page' : undefined}
                  className={cn(ITEM, 'text-foreground hover:bg-surface-2', active && 'bg-primary font-semibold text-primary-foreground hover:bg-primary')}>
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{label}
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="forum-communities">
        <div className="flex items-center justify-between px-3 pb-1">
          <h2 id="forum-communities" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Communities</h2>
          <button type="button" aria-label="Create a community" className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-surface-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => { if (requireAuth('Sign in to create a community.')) setCreating(true); }}>
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {isPending ? (
          <div className="space-y-2 px-3" role="status" aria-label="Loading communities">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-6 w-full" />)}</div>
        ) : isError ? (
          <p className="px-3 text-sm text-muted-foreground">Could not load communities. <button type="button" className="text-primary underline" onClick={() => refetch()}>Retry</button></p>
        ) : shown.length === 0 ? (
          <p className="px-3 text-sm text-muted-foreground">No communities yet. Be the first to create one.</p>
        ) : (
          <ul className="space-y-0.5">{shown.map((c) => <CommunityRow key={c.id} community={c} favourite={favs.has(c.slug)} onNavigate={onNavigate} />)}</ul>
        )}
        <Link to="/forum/communities" onClick={onNavigate} className={cn(ITEM, 'mt-1 text-primary hover:bg-surface-2')}>
          <Users className="h-4 w-4" aria-hidden="true" />Browse all communities
        </Link>
      </section>

      <p className="px-3 text-xs leading-relaxed text-muted-foreground">{DISCLAIMER_LEFT}</p>
      <CommunityDialog open={creating} onOpenChange={setCreating} />
    </nav>
  );
}
ForumNav.propTypes = { onNavigate: PropTypes.func };
