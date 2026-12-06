import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { Bookmark, Clock, Lock, MessageSquare, Paperclip, Pin, Share2, Users } from 'lucide-react';
import { postTypeLabel } from '@/lib/forumApi';
import { cn } from '@/lib/utils';
import FollowButton from './FollowButton';
import { AuthorAvatar, AuthorName, ChipLink } from './ForumBits';
import { compact, relTime, plural } from './forumFormat';
import PostMenu from './PostMenu';
import VoteControl from './VoteControl';
import { sharePath, postPath } from './shareUtils';
import { useForumAuth } from './forumAuth';
import { useSavePost } from './useForumData';

const ACTION = 'inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const TYPE_TONE = { bullish: 'buy', bearish: 'sell' };

export function PostChips({ post }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {post.stock && (
        <ChipLink to={`/forum?stock=${encodeURIComponent(post.stock.symbol)}`} tone="primary" aria-label={`Stock ${post.stock.name} ${post.stock.symbol}`}>
          {post.stock.name ? `${post.stock.name} · ${post.stock.symbol}` : post.stock.symbol}
        </ChipLink>
      )}
      {post.community && <ChipLink to={`/forum/community/${post.community.slug}`}>{post.community.name}</ChipLink>}
      {post.post_type && <ChipLink tone={TYPE_TONE[post.post_type] || 'muted'}>{postTypeLabel(post.post_type)}</ChipLink>}
      {post.visibility === 'followers' && <ChipLink><Users className="h-3 w-3" aria-hidden="true" />Followers only</ChipLink>}
      {post.status === 'pending' && <ChipLink><Clock className="h-3 w-3" aria-hidden="true" />Pending approval</ChipLink>}
      {post.status === 'draft' && <ChipLink>Draft</ChipLink>}
      {post.status === 'removed' && <ChipLink tone="sell">Removed</ChipLink>}
    </div>
  );
}
PostChips.propTypes = { post: PropTypes.object.isRequired };

export function SaveButton({ post }) {
  const { requireAuth } = useForumAuth();
  const save = useSavePost();
  const saved = Boolean(post.viewer?.saved);
  return (
    <button
      type="button" className={cn(ACTION, saved && 'text-primary')} aria-pressed={saved}
      aria-label={saved ? 'Remove from saved' : 'Save post'}
      onClick={() => { if (requireAuth('Sign in to save posts and read them later.')) save.mutate({ post, saved: !saved }); }}
    >
      <Bookmark className={cn('h-4 w-4', saved && 'fill-current')} aria-hidden="true" />
      <span className="hidden sm:inline">{saved ? 'Saved' : 'Save'}</span>
    </button>
  );
}
SaveButton.propTypes = { post: PropTypes.object.isRequired };

export function PostAuthorLine({ post, showFollow = true }) {
  const { author } = post;
  return (
    <div className="flex items-start gap-3">
      <AuthorAvatar author={author} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2">
          <AuthorName author={author} />
          <span className="text-xs text-muted-foreground">
            <time dateTime={post.created_at}>{relTime(post.created_at)}</time>
            {post.edited_at && <span> (edited)</span>}
          </span>
        </div>
        {author?.role_label && <p className="truncate text-xs text-muted-foreground">{author.role_label}</p>}
      </div>
      {showFollow && !post.viewer?.is_author && <FollowButton author={author} following={post.viewer?.following_author} />}
    </div>
  );
}
PostAuthorLine.propTypes = { post: PropTypes.object.isRequired, showFollow: PropTypes.bool };

/** One post in a feed. */
export default function PostCard({ post }) {
  const path = postPath(post);
  return (
    <article className="rounded-xl border border-border bg-card p-4 shadow-sm transition-all duration-200 hover:border-primary/30 hover:shadow-md" aria-label={post.title}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1"><PostAuthorLine post={post} /></div>
        <PostMenu post={post} />
      </div>
      <h2 className="mt-3 text-base font-semibold leading-snug text-foreground sm:text-lg">
        <Link to={path} className="rounded-sm hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {post.is_pinned && <Pin className="mr-1 inline h-4 w-4 text-primary" aria-label="Pinned" />}
          {post.title}
        </Link>
      </h2>
      <div className="mt-2"><PostChips post={post} /></div>
      {post.excerpt && <p className="mt-3 line-clamp-3 break-words text-sm text-muted-foreground">{post.excerpt}</p>}
      {post.tags?.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-x-2 text-xs text-primary">
          {post.tags.map((t) => <Link key={t} to={`/forum?tag=${encodeURIComponent(t)}`} className="hover:underline">#{t}</Link>)}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <VoteControl post={post} />
        <Link to={`${path}#discussion`} className={ACTION} aria-label={plural(post.comment_count || 0, 'comment')}>
          <MessageSquare className="h-4 w-4" aria-hidden="true" />{compact(post.comment_count)}
        </Link>
        <button type="button" className={ACTION} aria-label="Share post" onClick={() => sharePath(path, post.title)}>
          <Share2 className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">Share</span>
        </button>
        <SaveButton post={post} />
        {post.has_attachments && <span className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground"><Paperclip className="h-3.5 w-3.5" aria-hidden="true" />Attachments</span>}
        {post.is_locked && <span className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="h-3.5 w-3.5" aria-hidden="true" />Locked</span>}
      </div>
    </article>
  );
}
PostCard.propTypes = { post: PropTypes.object.isRequired };
