import { useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, FileText, Flag, Lock, Share2 } from 'lucide-react';
import CommentComposer, { COMPOSER_HINT } from '@/components/forum/CommentComposer';
import CommentTree from '@/components/forum/CommentTree';
import { EmptyPanel, ListSkeleton, QueryError } from '@/components/forum/ForumBits';
import { plural } from '@/components/forum/forumFormat';
import { useForumAuth } from '@/components/forum/forumAuth';
import LoadMore from '@/components/forum/LoadMore';
import Markdown from '@/components/forum/Markdown';
import { PostAuthorLine, PostChips, SaveButton } from '@/components/forum/PostCard';
import PostMenu from '@/components/forum/PostMenu';
import VoteControl from '@/components/forum/VoteControl';
import { postPath, sharePath } from '@/components/forum/shareUtils';
import { useComments, usePost } from '@/components/forum/useForumData';
import PrivateDocumentViewer from '@/components/common/PrivateDocumentViewer';
import { Skeleton } from '@/components/ui/skeleton';
import { safeHref } from '@/lib/forumMarkdown';
import { privateKeyFrom } from '@/lib/privateFiles';
import { canonicalFor, useDocumentMeta } from '@/lib/useDocumentMeta';
import { DISCLAIMER_RIGHT } from '@/components/forum/ForumRail';

const SORTS = [['best', 'Best'], ['new', 'Newest'], ['old', 'Oldest']];
const ACTION = 'inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function Attachments({ items }) {
  const [openKey, setOpenKey] = useState(null);
  if (!items?.length) return null;
  return (
    <section aria-label="Attachments" className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        {items.map((a) => (a.kind === 'image' ? (
          <a key={a.key || a.url} href={a.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <img src={a.url} alt={a.name || 'Attached image'} loading="lazy" className="max-h-80 w-full object-cover transition-transform duration-200 hover:scale-[1.01]" />
          </a>
        ) : (
          <button key={a.key || a.url} type="button" onClick={() => setOpenKey(privateKeyFrom(a.url) || a.key)}
            className="flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-left text-sm transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <FileText className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{a.name || 'Document'}</span>
          </button>
        )))}
      </div>
      <PrivateDocumentViewer fileKey={openKey} title="Attachment" description="Attached document" onClose={() => setOpenKey(null)} />
    </section>
  );
}

function Discussion({ post }) {
  const [sort, setSort] = useState('best');
  const q = useComments(post.slug, sort);
  const { hash } = useLocation();
  // Stable slice of the post for the comment tree, so voting on the post
  // does not re-render every comment.
  const { id, slug, is_locked: locked } = post;
  const isAuthor = Boolean(post.viewer?.is_author);
  const canModerate = Boolean(post.viewer?.can_moderate);
  const treePost = useMemo(() => ({ id, slug, is_locked: locked, viewer: { is_author: isAuthor, can_moderate: canModerate } }), [id, slug, locked, isAuthor, canModerate]);

  // A link like #comment-<id> (e.g. from a notification) scrolls to the comment and highlights it briefly.
  useEffect(() => {
    const m = /^#comment-(.+)$/.exec(hash || '');
    if (!m || q.isPending) return undefined;
    const el = document.getElementById(`comment-${m[1]}`);
    if (!el) return undefined;
    const marks = ['rounded-lg', 'bg-premium-muted', 'ring-2', 'ring-primary/50', 'transition-colors'];
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add(...marks);
    const t = setTimeout(() => el.classList.remove(...marks), 2500);
    return () => { clearTimeout(t); el.classList.remove(...marks); };
  }, [hash, q.isPending, q.items.length]);
  return (
    <section id="discussion" aria-labelledby="discussion-heading" className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="discussion-heading" className="text-lg font-semibold">Discussion · {post.comment_count || 0}</h2>
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor="comment-sort" className="text-muted-foreground">Sort</label>
          <select id="comment-sort" value={sort} onChange={(e) => setSort(e.target.value)} className="h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      </div>
      {post.is_locked ? (
        <p className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm text-muted-foreground"><Lock className="h-4 w-4" aria-hidden="true" />Comments are locked on this post.</p>
      ) : (
        <div>
          <CommentComposer post={post} />
          <p className="mt-1 text-xs text-muted-foreground">{COMPOSER_HINT}</p>
        </div>
      )}
      {q.isPending ? <ListSkeleton count={2} />
        : q.isError && !q.items.length ? <QueryError error={q.error} onRetry={q.refetch} />
        : q.items.length === 0 ? <EmptyPanel title="No comments yet">Start the discussion.</EmptyPanel>
        : (
          <>
            <CommentTree comments={q.items} post={treePost} sort={sort} />
            <LoadMore hasNextPage={Boolean(q.hasNextPage)} isFetchingNextPage={q.isFetchingNextPage} fetchNextPage={q.fetchNextPage} error={q.isError} />
          </>
        )}
    </section>
  );
}

Attachments.propTypes = { items: PropTypes.array };
Discussion.propTypes = { post: PropTypes.object.isRequired };

/** /forum/post/:slug */
export default function PostPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { openReport } = useForumAuth();
  const { data: post, isPending, isError, error, refetch } = usePost(slug);
  useDocumentMeta({
    title: post ? (post.seo?.title || `${post.title} | Protocall Social Forum`) : 'Post | Protocall Social Forum',
    description: post ? (post.seo?.description || post.excerpt) : undefined,
    canonical: post ? (post.seo?.canonical || canonicalFor(postPath(post))) : undefined,
  });

  const back = (
    <Link to={post?.community ? `/forum/community/${post.community.slug}` : '/forum'} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />Back to {post?.community ? post.community.name : 'forum'}
    </Link>
  );

  if (isPending) {
    return <div className="space-y-3" role="status" aria-label="Loading post"><Skeleton className="h-4 w-32" /><ListSkeleton count={1} /></div>;
  }
  if (isError) return <div className="space-y-3">{back}<QueryError error={error} onRetry={refetch} /></div>;

  const links = (post.links || []).map((l) => ({ raw: l, href: safeHref(l) })).filter((l) => l.href);
  return (
    <>
      {back}
      <article className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5" aria-labelledby="post-title">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1"><PostAuthorLine post={post} /></div>
          <PostMenu post={post} onDeleted={() => navigate('/forum', { replace: true })} />
        </div>
        {post.status === 'pending' && post.viewer?.is_author && (
          <p role="status" className="rounded-lg bg-hold-muted px-3 py-2 text-sm text-hold-muted-foreground">
            {post.notice || 'Your post is awaiting review'}. It will be visible to others once a moderator approves it.
          </p>
        )}
        <h1 id="post-title" className="break-words text-xl font-bold leading-snug sm:text-2xl">{post.title}</h1>
        <PostChips post={post} />
        <Markdown text={post.body || ''} />
        <Attachments items={post.attachments} />
        {links.length > 0 && (
          <section aria-label="Reference links">
            <h2 className="mb-1 text-sm font-semibold">Reference links</h2>
            <ul className="space-y-1">
              {links.map((l) => (
                <li key={l.href}>
                  <a href={l.href} target="_blank" rel="noopener noreferrer nofollow ugc" className="inline-flex max-w-full items-center gap-1.5 break-all text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{l.href}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
        {post.tags?.length > 0 && (
          <p className="flex flex-wrap gap-x-2 text-sm text-primary">{post.tags.map((t) => <Link key={t} to={`/forum?tag=${encodeURIComponent(t)}`} className="hover:underline">#{t}</Link>)}</p>
        )}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
          <VoteControl post={post} />
          <a href="#discussion" className={ACTION}>{plural(post.comment_count, 'comment')}</a>
          <button type="button" className={ACTION} onClick={() => sharePath(postPath(post), post.title)}><Share2 className="h-4 w-4" aria-hidden="true" />Share</button>
          <SaveButton post={post} />
          {!post.viewer?.is_author && (
            <button type="button" className={ACTION} onClick={() => openReport({ type: 'forum_post', id: post.id, label: post.title })}><Flag className="h-4 w-4" aria-hidden="true" />Report</button>
          )}
          <span className="ml-auto text-xs text-muted-foreground">{plural(post.view_count, 'view')}</span>
        </div>
      </article>
      <Discussion post={post} />
      <p className="text-xs leading-relaxed text-muted-foreground">{DISCLAIMER_RIGHT}</p>
    </>
  );
}
