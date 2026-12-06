import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AuthorAvatar, EmptyPanel, QueryError, Spinner, VerifiedTick } from './ForumBits';
import FollowButton from './FollowButton';
import LoadMore from './LoadMore';
import { useUserList } from './useForumData';

/** Followers / following of a member (kind = 'followers' | 'following'). */
export default function FollowListDialog({ open, onOpenChange, handle, kind }) {
  const q = useUserList(kind, handle, open);
  const title = kind === 'followers' ? 'Followers' : 'Following';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{kind === 'followers' ? 'People who follow this member.' : 'People this member follows.'}</DialogDescription>
        </DialogHeader>
        {q.isPending ? <div className="flex justify-center py-8"><Spinner /></div>
          : q.isError ? <QueryError error={q.error} onRetry={q.refetch} />
          : q.items.length === 0 ? <EmptyPanel title={kind === 'followers' ? 'No followers yet' : 'Not following anyone yet'} />
          : (
            <>
              <ul className="divide-y divide-border">
                {q.items.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 py-2.5">
                    <AuthorAvatar author={a} />
                    <div className="min-w-0 flex-1">
                      <Link to={`/forum/u/${encodeURIComponent(a.handle)}`} onClick={() => onOpenChange(false)} className="flex items-center gap-1 truncate text-sm font-semibold hover:text-primary">
                        {a.display_name || a.handle}{a.verified && <VerifiedTick />}
                      </Link>
                      <p className="truncate text-xs text-muted-foreground">@{a.handle}{a.role_label ? ` · ${a.role_label}` : ''}</p>
                    </div>
                    <FollowButton author={a} />
                  </li>
                ))}
              </ul>
              <LoadMore hasNextPage={Boolean(q.hasNextPage)} isFetchingNextPage={q.isFetchingNextPage} fetchNextPage={q.fetchNextPage} />
            </>
          )}
      </DialogContent>
    </Dialog>
  );
}
FollowListDialog.propTypes = { open: PropTypes.bool.isRequired, onOpenChange: PropTypes.func.isRequired, handle: PropTypes.string, kind: PropTypes.oneOf(['followers', 'following']).isRequired };
