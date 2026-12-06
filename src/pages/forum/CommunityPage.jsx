import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import ModTools from '@/components/forum/ModTools';
import { Clock, Flame, MessageSquare, Pencil, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import CommunityDialog from '@/components/forum/CommunityDialog';
import { AuthorAvatar, AuthorName, QueryError } from '@/components/forum/ForumBits';
import { plural } from '@/components/forum/forumFormat';
import { ForumTitle, SortChips } from '@/components/forum/ForumHeader';
import { Skeleton } from '@/components/ui/skeleton';
import JoinButton from '@/components/forum/JoinButton';
import PostFeed from '@/components/forum/PostFeed';
import { useCommunity, useFeed, useModQueue } from '@/components/forum/useForumData';
import { canonicalFor, useDocumentMeta } from '@/lib/useDocumentMeta';

const SORT_KEYS = ['hot', 'new', 'top', 'discussed'];

/** /forum/community/:slug */
export default function CommunityPage() {
  const { slug } = useParams();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState(false);
  const sort = SORT_KEYS.includes(params.get('sort')) ? params.get('sort') : 'hot';
  const community = useCommunity(slug);
  const feed = useFeed('all', { community: slug, sort, t: sort === 'top' ? 'week' : undefined });
  const c = community.data;
  const canMod = ['owner', 'moderator'].includes(c?.viewer?.role);
  const modQueue = useModQueue(slug, canMod);
  const pendingCount = (modQueue.data?.pending_posts || []).length + (modQueue.data?.reports || []).length;
  const tab = canMod && params.get('tab') === 'mod' ? 'mod' : 'posts';
  useDocumentMeta({
    title: c ? `${c.name} community | Protocall Social Forum` : 'Community | Protocall Social Forum',
    description: c?.description || undefined,
    canonical: canonicalFor(`/forum/community/${slug}`),
  });

  if (community.isPending) {
    return <div className="space-y-3" role="status" aria-label="Loading community"><Skeleton className="h-32 w-full rounded-xl" /><Skeleton className="h-8 w-1/2" /><Skeleton className="h-16 w-full" /></div>;
  }
  if (community.isError) return <QueryError error={community.error} onRetry={community.refetch} />;

  const base = `/forum/community/${slug}`;
  const sorts = [
    { key: 'hot', label: 'Hot', to: base, icon: Flame },
    { key: 'new', label: 'New', to: `${base}?sort=new`, icon: Clock },
    { key: 'top', label: 'Top', to: `${base}?sort=top`, icon: Trophy },
    { key: 'discussed', label: 'Most Discussed', to: `${base}?sort=discussed`, icon: MessageSquare },
  ];
  const canEdit = ['owner', 'moderator'].includes(c.viewer?.role);

  return (
    <>
      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm" aria-label="About this community">
        <div className="h-24 bg-gradient-to-r from-primary/80 to-primary/30 sm:h-32">
          {c.banner_url && <img src={c.banner_url} alt={`${c.name} banner`} className="h-full w-full object-cover" />}
        </div>
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            {c.icon_url
              ? <img src={c.icon_url} alt="" className="-mt-10 h-16 w-16 shrink-0 rounded-full border-4 border-card bg-card object-cover" />
              : <span className="-mt-10 flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-4 border-card bg-primary text-2xl font-bold text-primary-foreground" aria-hidden="true">{c.name.charAt(0).toUpperCase()}</span>}
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-xl font-bold sm:text-2xl">{c.name}</h1>
              <p className="text-xs text-muted-foreground">
                {plural(c.member_count, 'member')} · {plural(c.post_count, 'post')}
                {c.is_official ? ' · Official' : ''}{c.type === 'restricted' ? ' · Restricted' : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {canEdit && <Button variant="outline" size="sm" onClick={() => setEditing(true)}><Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Edit</Button>}
              <JoinButton community={c} />
            </div>
          </div>
          {c.description && <p className="whitespace-pre-line text-sm text-foreground">{c.description}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            {c.rules?.length > 0 && (
              <div>
                <h2 className="mb-1 text-sm font-semibold">Rules</h2>
                <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                  {c.rules.map((r, i) => <li key={i}><span className="font-medium text-foreground">{r.title}</span>{r.body ? `: ${r.body}` : ''}</li>)}
                </ol>
              </div>
            )}
            {c.moderators?.length > 0 && (
              <div>
                <h2 className="mb-1 text-sm font-semibold">Moderators</h2>
                <ul className="space-y-1.5">
                  {c.moderators.map((m) => <li key={m.id} className="flex items-center gap-2"><AuthorAvatar author={m} className="h-6 w-6" /><AuthorName author={m} /></li>)}
                </ul>
              </div>
            )}
          </div>
        </div>
      </section>
      <Tabs value={tab} onValueChange={(v) => { const n = new URLSearchParams(params); if (v === 'mod') n.set('tab', 'mod'); else n.delete('tab'); setParams(n, { replace: true }); }}>
        {canMod && (
          <TabsList aria-label="Community sections">
            <TabsTrigger value="posts">Posts</TabsTrigger>
            <TabsTrigger value="mod">
              Mod tools
              {pendingCount > 0 && <span className="ml-1.5 rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground" aria-label={`${pendingCount} items need attention`}>{pendingCount}</span>}
            </TabsTrigger>
          </TabsList>
        )}
        <TabsContent value="posts" className="mt-3 space-y-4">
      <ForumTitle title={`Posts in ${c.name}`} tagline="" community={slug} heading="h2" />
      <SortChips items={sorts} current={sort} />
      <PostFeed
        query={feed} emptyTitle="No posts in this community yet" emptyText="Start the first discussion."
        emptyAction={<Link to={`/forum/submit?community=${encodeURIComponent(slug)}`} className="text-sm font-medium text-primary hover:underline">Create a post</Link>}
      />
        </TabsContent>
        {canMod && <TabsContent value="mod" className="mt-3"><ModTools community={c} /></TabsContent>}
      </Tabs>
      <CommunityDialog open={editing} onOpenChange={setEditing} community={c} />
    </>
  );
}
