import { useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { Bookmark, Flame, MessageCircle, PenSquare, TrendingUp, UserCheck, Users } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { AuthorAvatar, VerifiedTick } from './ForumBits';
import { plural } from './forumFormat';
import FollowButton from './FollowButton';
import FollowListDialog from './FollowListDialog';
import { useForumAuth } from './forumAuth';
import { useFollowState, useMyForumProfile, useTrending } from './useForumData';

export const DISCLAIMER_RIGHT = 'Opinions shared here are personal views. Do your own research and consult a SEBI-registered advisor before investing.';

const LINK = 'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function RailCard({ title, icon: Icon, children, id }) {
  return (
    <section aria-labelledby={id} className="rounded-xl border border-border bg-card p-3 shadow-sm">
      <h2 id={id} className="mb-2 flex items-center gap-2 px-1 text-sm font-semibold text-foreground">
        {Icon && <Icon className="h-4 w-4 text-primary" aria-hidden="true" />}{title}
      </h2>
      {children}
    </section>
  );
}
RailCard.propTypes = { title: PropTypes.string, icon: PropTypes.elementType, children: PropTypes.node, id: PropTypes.string };

const RailSkeleton = () => <div className="space-y-2" role="status" aria-label="Loading">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8 w-full" />)}</div>;

/** Right column: shortcuts, trending posts, popular communities, hot stocks, suggested members. */
export default function ForumRail({ className }) {
  const { user, isAuthed, requireAuth } = useForumAuth();
  const trending = useTrending();
  const me = useMyForumProfile(isAuthed).data;
  const follows = useFollowState();
  const [listKind, setListKind] = useState(null);
  const data = trending.data;

  const suggested = [];
  (data?.posts || []).forEach((p) => {
    const a = p.author;
    if (a && a.id !== user?.id && !follows[a.handle] && !p.viewer?.following_author && !suggested.some((s) => s.id === a.id)) suggested.push(a);
  });

  return (
    <aside aria-label="Forum highlights" className={cn('space-y-3', className)}>
      <RailCard title="More for you" id="rail-shortcuts">
        <ul>
          <li><Link to="/forum/mine" className={LINK}><PenSquare className="h-4 w-4" aria-hidden="true" />My Posts</Link></li>
          <li><Link to="/forum/saved" className={LINK}><Bookmark className="h-4 w-4" aria-hidden="true" />Saved</Link></li>
          <li>
            <button type="button" className={cn(LINK, 'w-full text-left')} onClick={() => { if (requireAuth('Sign in to see your followers.')) setListKind('followers'); }}>
              <Users className="h-4 w-4" aria-hidden="true" />Followers
            </button>
          </li>
          <li><Link to="/forum/following" className={LINK}><UserCheck className="h-4 w-4" aria-hidden="true" />Following</Link></li>
          <li><Link to="/forum/discussions" className={LINK}><MessageCircle className="h-4 w-4" aria-hidden="true" />My Discussions</Link></li>
        </ul>
      </RailCard>

      {trending.isPending ? <RailCard title="Trending" id="rail-loading"><RailSkeleton /></RailCard> : trending.isError ? (
        <RailCard title="Trending" id="rail-error">
          <p className="px-1 text-sm text-muted-foreground">Could not load trending. <button type="button" className="text-primary underline" onClick={() => trending.refetch()}>Retry</button></p>
        </RailCard>
      ) : (
        <>
          <RailCard title="Trending posts" icon={Flame} id="rail-posts">
            {data?.posts?.length ? (
              <ol className="space-y-1">
                {data.posts.map((p) => (
                  <li key={p.id}>
                    <Link to={p.url || `/forum/post/${p.slug}`} className="block rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="line-clamp-2 text-sm font-medium text-foreground">{p.title}</span>
                      <span className="text-xs text-muted-foreground">{plural(p.score, 'point')} · {plural(p.comment_count, 'comment')}</span>
                    </Link>
                  </li>
                ))}
              </ol>
            ) : <p className="px-1 text-sm text-muted-foreground">No trending posts yet.</p>}
          </RailCard>

          <RailCard title="Popular communities" icon={Users} id="rail-communities">
            {data?.communities?.length ? (
              <ul>
                {data.communities.map((c) => (
                  <li key={c.id}>
                    <Link to={`/forum/community/${c.slug}`} className={LINK}>
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      <span className="text-xs text-muted-foreground">{plural(c.member_count, 'member')}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="px-1 text-sm text-muted-foreground">No communities yet.</p>}
          </RailCard>

          <RailCard title="Most discussed stocks" icon={TrendingUp} id="rail-stocks">
            {data?.stocks?.length ? (
              <ul>
                {data.stocks.map((s) => (
                  <li key={s.symbol}>
                    <Link to={`/forum?stock=${encodeURIComponent(s.symbol)}`} className={LINK}>
                      <span className="min-w-0 flex-1 truncate">{s.name || s.symbol} <span className="text-muted-foreground">· {s.symbol}</span></span>
                      <span className="text-xs text-muted-foreground">{plural(s.post_count, 'post')}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="px-1 text-sm text-muted-foreground">No stock discussions yet.</p>}
          </RailCard>

          {suggested.length > 0 && (
            <RailCard title="Suggested members" icon={UserCheck} id="rail-members">
              <ul className="space-y-1">
                {suggested.slice(0, 4).map((a) => (
                  <li key={a.id} className="flex items-center gap-2 px-1 py-1">
                    <AuthorAvatar author={a} className="h-8 w-8" />
                    <Link to={`/forum/u/${encodeURIComponent(a.handle)}`} className="flex min-w-0 flex-1 items-center gap-1 truncate text-sm font-medium hover:text-primary">
                      <span className="truncate">{a.display_name || a.handle}</span>{a.verified && <VerifiedTick className="h-3.5 w-3.5" />}
                    </Link>
                    <FollowButton author={a} />
                  </li>
                ))}
              </ul>
            </RailCard>
          )}
        </>
      )}
      <p className="px-2 text-xs leading-relaxed text-muted-foreground">{DISCLAIMER_RIGHT}</p>
      {me?.author?.handle && <FollowListDialog open={Boolean(listKind)} onOpenChange={(o) => !o && setListKind(null)} handle={me.author.handle} kind={listKind || 'followers'} />}
    </aside>
  );
}
ForumRail.propTypes = { className: PropTypes.string };
