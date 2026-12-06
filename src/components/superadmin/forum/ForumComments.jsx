import { useState } from 'react';
import { ExternalLink, RotateCcw, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { forumApi } from '@/lib/forumApi';
import { AuthorName } from '@/components/forum/ForumBits';
import { relTime } from '@/components/forum/forumFormat';
import { useAdminAction, useAdminList, useDebounced } from './forumAdminData';
import { ConfirmReasonDialog, ListState, SELECT_CLASS, StatusBadge } from './AdminBits';

const STATUSES = ['published', 'removed', 'deleted'];
const fetchComments = (params) => forumApi.admin.comments(params);
const snippet = (text) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > 160 ? `${t.slice(0, 157)}...` : t;
};

export default function ForumComments() {
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const list = useAdminList('comments', fetchComments, { status, q });
  const [removing, setRemoving] = useState(null);

  const act = useAdminAction(({ id, action, reason }) => forumApi.modComment(id, action, reason), {
    success: (_d, v) => (v.action === 'remove' ? 'Comment removed.' : 'Comment restored.'),
  });
  const confirmRemove = async (reason) => {
    try {
      await act.mutateAsync({ id: removing.id, action: 'remove', reason });
      setRemoving(null);
    } catch {
      // Already toasted; keep the dialog open.
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search comment text" placeholder="Search comment text" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={100} />
        </div>
        <select aria-label="Comment status" className={SELECT_CLASS} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
        </select>
      </div>

      <ListState list={list} label="comments" emptyTitle="No comments found" emptyText="Try changing the search or status.">
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Comment</TableHead><TableHead>Author</TableHead><TableHead>On post</TableHead>
                <TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.items.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="max-w-sm">
                    <p className="break-words text-sm">{snippet(c.body) || '(no text)'}</p>
                    <p className="text-xs text-muted-foreground">{relTime(c.created_at)} · {c.like_count || 0} like(s)</p>
                  </TableCell>
                  <TableCell><AuthorName author={c.author} /></TableCell>
                  <TableCell className="max-w-[14rem]">
                    {c.post ? (
                      <a href={c.post.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
                        <span className="truncate">{c.post.title}</span><ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="sr-only">(opens in a new tab)</span>
                      </a>
                    ) : <span className="text-sm text-muted-foreground">Post unavailable</span>}
                  </TableCell>
                  <TableCell><StatusBadge status={c.status} /></TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      {c.status === 'published' && (
                        <Button size="icon" variant="ghost" onClick={() => setRemoving(c)} aria-label={`Remove comment by ${c.author?.display_name || c.author?.handle || 'member'}`} title="Remove">
                          <Trash2 className="h-4 w-4 text-sell" aria-hidden="true" />
                        </Button>
                      )}
                      {c.status === 'removed' && (
                        <Button size="icon" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ id: c.id, action: 'restore' })}
                          aria-label={`Restore comment by ${c.author?.display_name || c.author?.handle || 'member'}`} title="Restore">
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </ListState>

      <ConfirmReasonDialog
        open={Boolean(removing)} onClose={() => setRemoving(null)} title="Remove this comment?"
        description="The comment is hidden from everyone and the author is told why."
        confirmLabel="Remove comment" reasonMode="required" destructive onConfirm={confirmRemove}
      />
    </div>
  );
}
