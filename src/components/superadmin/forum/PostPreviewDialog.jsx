import PropTypes from 'prop-types';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { forumApi } from '@/lib/forumApi';
import Markdown from '@/components/forum/Markdown';
import { relTime } from '@/components/forum/forumFormat';
import { ADMIN_KEY } from './forumAdminData';
import { AdminError, StatusBadge, TableSkeleton } from './AdminBits';

/** Full post for review. The body goes through the safe Markdown renderer (no raw HTML). */
export default function PostPreviewDialog({ slug, onClose }) {
  const query = useQuery({
    queryKey: [ADMIN_KEY, 'post', slug],
    queryFn: () => forumApi.post(slug),
    enabled: Boolean(slug),
  });
  const post = query.data;
  return (
    <Dialog open={Boolean(slug)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{post?.title || 'Post preview'}</DialogTitle>
          <DialogDescription>
            {post ? `${post.author?.display_name || post.author?.handle || 'Member'} in ${post.community?.name || 'a community'}, ${relTime(post.created_at)}` : 'Loading the full post'}
          </DialogDescription>
        </DialogHeader>
        {query.isPending && <TableSkeleton rows={3} label="Loading post" />}
        {query.isError && <AdminError error={query.error} onRetry={() => query.refetch()} />}
        {post && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <StatusBadge status={post.status} />
              {post.stock && <span className="rounded-full bg-surface-2 px-2 py-0.5">{post.stock.symbol}</span>}
              {(post.tags || []).map((t) => <span key={t} className="rounded-full bg-surface-2 px-2 py-0.5">#{t}</span>)}
            </div>
            <Markdown text={post.body || ''} />
            {(post.links || []).length > 0 && (
              <ul className="space-y-1 text-xs text-muted-foreground" aria-label="Links in the post">
                {post.links.map((l) => <li key={l} className="break-all">{l}</li>)}
              </ul>
            )}
            {(post.attachments || []).length > 0 && (
              <p className="text-xs text-muted-foreground">{post.attachments.length} attachment(s): {post.attachments.map((a) => a.name).join(', ')}</p>
            )}
            <a href={post.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
              Open on the forum <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
PostPreviewDialog.propTypes = { slug: PropTypes.string, onClose: PropTypes.func.isRequired };
