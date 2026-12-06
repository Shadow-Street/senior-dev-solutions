import { useState } from 'react';
import PropTypes from 'prop-types';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, Flag, Lock, LockOpen, MoreHorizontal, Pencil, Pin, PinOff, RotateCcw, Share2, ShieldX, Trash2 } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { forumApi, forumErrorMessage } from '@/lib/forumApi';
import { useForumAuth } from './forumAuth';
import ReasonDialog from './ReasonDialog';
import { copyLink, postPath, sharePath } from './shareUtils';
import { forumKeys } from './useForumData';

const MOD_DONE = { pin: 'Post pinned', unpin: 'Post unpinned', lock: 'Comments locked', unlock: 'Comments unlocked', restore: 'Post restored', remove: 'Post removed', approve: 'Post approved' };

/** The "..." menu on a post: Share, Copy link, Report, Edit/Delete for the author, and moderator actions. */
export default function PostMenu({ post, onDeleted }) {
  const { openReport } = useForumAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removing, setRemoving] = useState(false);
  const isAuthor = Boolean(post.viewer?.is_author);
  const canModerate = Boolean(post.viewer?.can_moderate);
  const path = postPath(post);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['forum', 'feed'] });
    qc.invalidateQueries({ queryKey: ['forum', 'post'] });
    qc.invalidateQueries({ queryKey: ['forum', 'modqueue'] });
    qc.invalidateQueries({ queryKey: forumKeys.trending });
  };

  const deleteOwn = async () => {
    setConfirmDelete(false);
    try {
      await forumApi.deletePost(post.id);
      toast.success('Post deleted');
      refresh();
      if (onDeleted) onDeleted();
    } catch (e) {
      toast.error(forumErrorMessage(e, 'Could not delete the post.'));
    }
  };

  const moderate = async (action, reason) => {
    try {
      await forumApi.modPost(post.id, action, reason);
      toast.success(MOD_DONE[action] || 'Done');
      refresh();
      if (action === 'remove' && onDeleted) onDeleted();
    } catch (e) {
      toast.error(forumErrorMessage(e, 'Could not complete that action.'));
      throw e;
    }
  };
  const quick = (action) => moderate(action).catch(() => {});

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`More actions for ${post.title}`}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem className="cursor-pointer" onSelect={() => sharePath(path, post.title)}><Share2 className="mr-2 h-4 w-4" />Share</DropdownMenuItem>
          <DropdownMenuItem className="cursor-pointer" onSelect={() => copyLink(path)}><Copy className="mr-2 h-4 w-4" />Copy link</DropdownMenuItem>
          {!isAuthor && (
            <DropdownMenuItem className="cursor-pointer" onSelect={() => openReport({ type: 'forum_post', id: post.id, label: post.title })}>
              <Flag className="mr-2 h-4 w-4" />Report
            </DropdownMenuItem>
          )}
          {isAuthor && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate(`/forum/submit?edit=${encodeURIComponent(post.slug)}`)}><Pencil className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
              <DropdownMenuItem className="cursor-pointer text-sell focus:text-sell" onSelect={() => setConfirmDelete(true)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
            </>
          )}
          {canModerate && (
            <>
              <DropdownMenuSeparator />
              {post.status === 'removed' ? (
                <DropdownMenuItem className="cursor-pointer" onSelect={() => quick('restore')}><RotateCcw className="mr-2 h-4 w-4" />Restore (moderator)</DropdownMenuItem>
              ) : (
                <>
                  {post.status === 'pending' && <DropdownMenuItem className="cursor-pointer" onSelect={() => quick('approve')}><Share2 className="mr-2 h-4 w-4" />Approve (moderator)</DropdownMenuItem>}
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => quick(post.is_pinned ? 'unpin' : 'pin')}>
                    {post.is_pinned ? <PinOff className="mr-2 h-4 w-4" /> : <Pin className="mr-2 h-4 w-4" />}{post.is_pinned ? 'Unpin (moderator)' : 'Pin (moderator)'}
                  </DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => quick(post.is_locked ? 'unlock' : 'lock')}>
                    {post.is_locked ? <LockOpen className="mr-2 h-4 w-4" /> : <Lock className="mr-2 h-4 w-4" />}{post.is_locked ? 'Unlock comments' : 'Lock comments'}
                  </DropdownMenuItem>
                  {!isAuthor && <DropdownMenuItem className="cursor-pointer text-sell focus:text-sell" onSelect={() => setRemoving(true)}><ShieldX className="mr-2 h-4 w-4" />Remove (moderator)</DropdownMenuItem>}
                </>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        isOpen={confirmDelete} onClose={() => setConfirmDelete(false)} onConfirm={deleteOwn} variant="destructive"
        title="Delete this post?" message="Your post and its discussion will no longer be visible." confirmText="Delete"
      />
      <ReasonDialog
        open={removing} onClose={() => setRemoving(false)} destructive title="Remove this post?" confirmLabel="Remove"
        description="The post is hidden from the community and the author is told why."
        onConfirm={async ({ reason }) => { await moderate('remove', reason); setRemoving(false); }}
      />
    </>
  );
}
PostMenu.propTypes = { post: PropTypes.object.isRequired, onDeleted: PropTypes.func };
