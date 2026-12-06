import PropTypes from 'prop-types';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { CalendarDays, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import EditProfileDialog from '@/components/forum/EditProfileDialog';
import FollowButton from '@/components/forum/FollowButton';
import FollowListDialog from '@/components/forum/FollowListDialog';
import { AuthorAvatar, EmptyPanel, ListSkeleton, QueryError, VerifiedTick } from '@/components/forum/ForumBits';
import { compact, relTime, plural } from '@/components/forum/forumFormat';
import LoadMore from '@/components/forum/LoadMore';
import Markdown from '@/components/forum/Markdown';
import PostFeed from '@/components/forum/PostFeed';
import { useProfile, useUserList } from '@/components/forum/useForumData';
import { formatDate } from '@/lib/format';
import { canonicalFor, useDocumentMeta } from '@/lib/useDocumentMeta';

function CommentsTab({ handle }) {
  const q = useUserList('userComments', handle);
  if (q.isPending) return <ListSkeleton count={2} />;
  if (q.isError && !q.items.length) return <QueryError error={q.error} onRetry={q.refetch} />;
  if (!q.items.length) return <EmptyPanel title="No comments yet" />;
  return (
    <div className="space-y-3">
      <ul className="space-y-3" aria-label="Comments">
        {q.items.map((c) => {
          const slug = c.post_slug || c.post?.slug;
          return (
            <li key={c.id} className="rounded-xl border border-border bg-card p-4">
              {slug && <Link to={`/forum/post/${slug}#comment-${c.id}`} className="mb-1 block truncate text-xs font-medium text-primary hover:underline">{c.post?.title || 'View discussion'}</Link>}
              <Markdown text={c.body || ''} />
              <p className="mt-1 text-xs text-muted-foreground">{relTime(c.created_at)} · {plural(c.like_count, 'like')}</p>
            </li>
          );
        })}
      </ul>
      <LoadMore hasNextPage={Boolean(q.hasNextPage)} isFetchingNextPage={q.isFetchingNextPage} fetchNextPage={q.fetchNextPage} error={q.isError} />
    </div>
  );
}
CommentsTab.propTypes = { handle: PropTypes.string.isRequired };

/** /forum/u/:handle */
export default function ProfilePage() {
  const { handle } = useParams();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState(false);
  const [list, setList] = useState(null);
  const profile = useProfile(handle);
  const posts = useUserList('userPosts', handle);
  const p = profile.data;
  const tab = ['posts', 'comments', 'about'].includes(params.get('tab')) ? params.get('tab') : 'posts';
  useDocumentMeta({
    title: p ? `${p.author.display_name} (@${p.author.handle}) | Protocall Social Forum` : 'Profile | Protocall Social Forum',
    description: p?.bio || undefined,
    canonical: canonicalFor(`/forum/u/${handle}`),
  });

  if (profile.isPending) return <div className="space-y-3" role="status" aria-label="Loading profile"><Skeleton className="h-28 w-full rounded-xl" /><ListSkeleton count={1} /></div>;
  if (profile.isError) return <QueryError error={profile.error} onRetry={profile.refetch} />;

  const { author } = p;
  const isSelf = Boolean(p.viewer?.is_self);
  return (
    <>
      <section className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5" aria-label="Profile">
        <div className="flex flex-wrap items-start gap-4">
          <AuthorAvatar author={author} className="h-16 w-16 text-xl" />
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-1.5 text-xl font-bold sm:text-2xl"><span className="truncate">{author.display_name}</span>{author.verified && <VerifiedTick className="h-5 w-5" />}</h1>
            <p className="text-sm text-muted-foreground">@{author.handle}</p>
            {author.role_label && <p className="text-sm text-foreground">{author.role_label}</p>}
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />Joined {formatDate(p.joined_at)}</p>
          </div>
          {isSelf
            ? <Button variant="outline" size="sm" onClick={() => setEditing(true)}><Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Edit profile</Button>
            : <FollowButton author={author} following={p.viewer?.is_following} />}
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-surface-2 py-2"><dd className="text-lg font-semibold">{compact(p.counts?.posts)}</dd><dt className="text-xs text-muted-foreground">{p.counts?.posts === 1 ? 'Post' : 'Posts'}</dt></div>
          <button type="button" onClick={() => setList('followers')} className="rounded-lg bg-surface-2 py-2 transition-colors hover:bg-premium-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="block text-lg font-semibold">{compact(p.counts?.followers)}</span><span className="text-xs text-muted-foreground">{p.counts?.followers === 1 ? 'Follower' : 'Followers'}</span>
          </button>
          <button type="button" onClick={() => setList('following')} className="rounded-lg bg-surface-2 py-2 transition-colors hover:bg-premium-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="block text-lg font-semibold">{compact(p.counts?.following)}</span><span className="text-xs text-muted-foreground">Following</span>
          </button>
        </dl>
      </section>

      <Tabs value={tab} onValueChange={(v) => { const n = new URLSearchParams(params); n.set('tab', v); setParams(n, { replace: true }); }}>
        <TabsList aria-label="Profile sections">
          <TabsTrigger value="posts">Posts</TabsTrigger>
          <TabsTrigger value="comments">Comments</TabsTrigger>
          <TabsTrigger value="about">About</TabsTrigger>
        </TabsList>
        <TabsContent value="posts" className="mt-3"><PostFeed query={posts} emptyTitle="No posts yet" emptyText={isSelf ? 'Share your first opinion.' : 'This member has not posted yet.'} /></TabsContent>
        <TabsContent value="comments" className="mt-3"><CommentsTab handle={handle} /></TabsContent>
        <TabsContent value="about" className="mt-3">
          <dl className="space-y-4 rounded-xl border border-border bg-card p-4 text-sm">
            <div><dt className="font-semibold">Bio</dt><dd className="mt-1 whitespace-pre-line text-muted-foreground">{p.bio || 'No bio yet.'}</dd></div>
            <div>
              <dt className="font-semibold">Areas of interest</dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">{p.interests?.length ? p.interests.map((i) => <span key={i} className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs">{i}</span>) : <span className="text-muted-foreground">Not shared.</span>}</dd>
            </div>
            <div><dt className="font-semibold">Verification</dt><dd className="mt-1 text-muted-foreground">{author.verified ? (author.role_label || 'Verified member') : 'Not verified'}</dd></div>
            <div><dt className="font-semibold">Joined</dt><dd className="mt-1 text-muted-foreground">{formatDate(p.joined_at)}</dd></div>
          </dl>
        </TabsContent>
      </Tabs>
      <EditProfileDialog open={editing} onOpenChange={setEditing} profile={p} />
      <FollowListDialog open={Boolean(list)} onOpenChange={(o) => !o && setList(null)} handle={author.handle} kind={list || 'followers'} />
    </>
  );
}
