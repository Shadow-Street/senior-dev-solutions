import { memo, useState } from 'react';
import PropTypes from 'prop-types';
import { toast } from 'sonner';
import { ChevronDown, ChevronRight, Flag, Heart, MessageSquare, Pencil, Pin, Trash2 } from 'lucide-react';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { forumErrorMessage } from '@/lib/forumApi';
import { cn } from '@/lib/utils';
import CommentComposer from './CommentComposer';
import { AuthorAvatar, AuthorName, ChipLink, Spinner } from './ForumBits';
import { compact, relTime, plural } from './forumFormat';
import { useForumAuth } from './forumAuth';
import Markdown from './Markdown';
import ReasonDialog from './ReasonDialog';
import { useDeleteComment, useLikeComment, useLoadReplies, useModerateComment, usePinComment } from './useForumData';

const ACT = 'inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const MAX_DEPTH = 6;

function CommentNode({ comment, post, sort }) {
  const { requireAuth, openReport } = useForumAuth();
  const like = useLikeComment();
  const del = useDeleteComment(post);
  const pin = usePinComment();
  const loadReplies = useLoadReplies(post.slug, sort);
  const moderate = useModerateComment(post);
  const [collapsed, setCollapsed] = useState(false);
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removing, setRemoving] = useState(false);

  const removed = comment.status === 'deleted' || comment.status === 'removed' || !comment.author;
  const isAuthor = Boolean(comment.viewer?.is_author);
  const canModerate = Boolean(comment.viewer?.can_moderate);
  const canPin = Boolean(post.viewer?.is_author || post.viewer?.can_moderate || canModerate);
  const liked = Boolean(comment.viewer?.liked);
  const children = comment.children || [];
  const depth = comment.depth || 0;

  const act = async (mutation, vars, okMessage) => {
    try {
      await mutation.mutateAsync(vars);
      if (okMessage) toast.success(okMessage);
    } catch (e) {
      toast.error(forumErrorMessage(e, 'Could not complete that action.'));
    }
  };

  return (
    <li id={`comment-${comment.id}`} className="space-y-2">
      <div className="flex gap-2.5">
        <div className="flex flex-col items-center">
          {removed ? <span className="h-7 w-7 rounded-full bg-surface-2" aria-hidden="true" /> : <AuthorAvatar author={comment.author} className="h-7 w-7" />}
          {children.length > 0 && !collapsed && <span className="mt-1 w-px flex-1 bg-border" aria-hidden="true" />}
        </div>
        <div className="min-w-0 flex-1 pb-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {removed ? <span className="text-sm italic text-muted-foreground">[deleted]</span> : <AuthorName author={comment.author} />}
            {!removed && comment.author?.role_label && <span className="text-xs text-muted-foreground">{comment.author.role_label}</span>}
            {!removed && <time dateTime={comment.created_at} className="text-xs text-muted-foreground">{relTime(comment.created_at)}{comment.edited_at ? ' (edited)' : ''}</time>}
            {comment.is_pinned && <ChipLink tone="primary"><Pin className="h-3 w-3" aria-hidden="true" />Pinned</ChipLink>}
            {children.length > 0 && (
              <button type="button" className={ACT} aria-expanded={!collapsed} aria-label={collapsed ? `Expand thread, ${children.length} replies` : 'Collapse thread'} onClick={() => setCollapsed((c) => !c)}>
                {collapsed ? <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
                {collapsed ? `${children.length} ${children.length === 1 ? 'reply' : 'replies'}` : ''}
              </button>
            )}
          </div>

          {!collapsed && (
            <>
              {removed ? (
                <p className="mt-1 text-sm italic text-muted-foreground">This comment was removed.</p>
              ) : editing ? (
                <div className="mt-2"><CommentComposer post={post} comment={comment} autoFocus onDone={() => setEditing(false)} onCancel={() => setEditing(false)} /></div>
              ) : (
                <Markdown text={comment.body || ''} className="mt-1" />
              )}

              {removed && comment.status === 'removed' && canModerate && (
                <button type="button" className={ACT} onClick={() => act(moderate, { comment, action: 'restore' }, 'Comment restored')}>Restore (moderator)</button>
              )}

              {!removed && !editing && (
                <div className="-ml-2 mt-1 flex flex-wrap items-center gap-0.5">
                  <button type="button" className={cn(ACT, liked && 'text-primary')} aria-pressed={liked} aria-label={`${liked ? 'Unlike' : 'Like'} comment, ${plural(comment.like_count || 0, 'like')}`}
                    onClick={() => { if (requireAuth('Sign in to like comments.')) like.mutate({ comment, liked: !liked }); }}>
                    <Heart className={cn('h-3.5 w-3.5', liked && 'fill-current')} aria-hidden="true" />{compact(comment.like_count)}
                  </button>
                  {!post.is_locked && depth < MAX_DEPTH && (
                    <button type="button" className={ACT} onClick={() => { if (requireAuth('Sign in to reply.')) setReplying((r) => !r); }}>
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />Reply
                    </button>
                  )}
                  {canPin && !comment.parent_id && (
                    <button type="button" className={ACT} onClick={() => act(pin, { comment }, 'Comment pinned')}><Pin className="h-3.5 w-3.5" aria-hidden="true" />{comment.is_pinned ? 'Pinned' : 'Pin'}</button>
                  )}
                  {isAuthor && <button type="button" className={ACT} onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" aria-hidden="true" />Edit</button>}
                  {isAuthor && <button type="button" className={ACT} onClick={() => setConfirmDelete(true)}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Delete</button>}
                  {canModerate && !isAuthor && <button type="button" className={ACT} onClick={() => setRemoving(true)}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Remove</button>}
                  {!isAuthor && <button type="button" className={ACT} onClick={() => openReport({ type: 'forum_comment', id: comment.id })}><Flag className="h-3.5 w-3.5" aria-hidden="true" />Report</button>}
                </div>
              )}

              {replying && (
                <div className="mt-2"><CommentComposer post={post} parent={comment} autoFocus onDone={() => setReplying(false)} onCancel={() => setReplying(false)} /></div>
              )}

              {(children.length > 0 || comment.more_children > 0) && (
                <ul className={cn('mt-2 space-y-3', depth < 4 ? '' : '-ml-9')} aria-label="Replies">
                  {children.map((child) => <CommentNode key={child.id} comment={child} post={post} sort={sort} />)}
                  {comment.more_children > 0 && (
                    <li>
                      <button type="button" className={cn(ACT, 'text-primary')} disabled={loadReplies.isPending}
                        onClick={() => act(loadReplies, { comment })}>
                        {loadReplies.isPending ? <Spinner label="Loading replies" /> : null}
                        Load more replies ({comment.more_children})
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
      <ReasonDialog
        open={removing} onClose={() => setRemoving(false)} destructive title="Remove this comment?" confirmLabel="Remove"
        description="The comment is hidden and the author is told why."
        onConfirm={async ({ reason }) => {
          try {
            await moderate.mutateAsync({ comment, action: 'remove', reason });
            toast.success('Comment removed');
            setRemoving(false);
          } catch (e) {
            toast.error(forumErrorMessage(e, 'Could not remove the comment.'));
            throw e;
          }
        }}
      />
      <ConfirmDialog
        isOpen={confirmDelete} onClose={() => setConfirmDelete(false)} variant="destructive" title="Delete this comment?"
        message="The comment will be replaced with [deleted]. Replies stay in place." confirmText="Delete"
        onConfirm={() => { setConfirmDelete(false); act(del, { comment }, 'Comment deleted'); }}
      />
    </li>
  );
}
CommentNode.propTypes = { comment: PropTypes.object.isRequired, post: PropTypes.object.isRequired, sort: PropTypes.string };
const MemoNode = memo(CommentNode);

export default function CommentTree({ comments, post, sort }) {
  return (
    <ul className="space-y-4" aria-label="Comments">
      {comments.map((c) => <MemoNode key={c.id} comment={c} post={post} sort={sort} />)}
    </ul>
  );
}
CommentTree.propTypes = { comments: PropTypes.array.isRequired, post: PropTypes.object.isRequired, sort: PropTypes.string };
