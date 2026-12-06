import { useState } from 'react';
import { CheckCircle, ExternalLink, Lock, LockOpen, Pin, PinOff, RotateCcw, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { forumApi } from '@/lib/forumApi';
import { AuthorName } from '@/components/forum/ForumBits';
import { relTime } from '@/components/forum/forumFormat';
import { useAdminAction, useAdminList, useDebounced } from './forumAdminData';
import { ConfirmReasonDialog, ListState, SELECT_CLASS, StatusBadge } from './AdminBits';

const STATUSES = ['published', 'pending', 'removed', 'deleted'];
const fetchPosts = (params) => forumApi.admin.posts(params);

export default function ForumPosts() {
  const [status, setStatus] = useState('');
  const [community, setCommunity] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const slug = useDebounced(community.trim().toLowerCase());
  const list = useAdminList('posts', fetchPosts, { status, community: slug, q });
  const [removing, setRemoving] = useState(null);

  const act = useAdminAction(({ id, action, reason }) => forumApi.modPost(id, action, reason), {
    success: (_d, v) => ({ remove: 'Post removed.', restore: 'Post restored.', pin: 'Post pinned.', unpin: 'Post unpinned.', lock: 'Post locked.', unlock: 'Post unlocked.', approve: 'Post approved.' }[v.action]),
  });
  const run = (p, action) => act.mutate({ id: p.id, action });
  const confirmRemove = async (reason) => {
    try {
      await act.mutateAsync({ id: removing.id, action: 'remove', reason });
      setRemoving(null);
    } catch {
      // Already toasted; keep the dialog open.
    }
  };

  const btn = (p, action, Icon, label) => (
    <Button size="icon" variant="ghost" onClick={() => run(p, action)} disabled={act.isPending} aria-label={`${label} ${p.title}`} title={label}>
      <Icon className="h-4 w-4" aria-hidden="true" />
    </Button>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search post titles" placeholder="Search post titles" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={100} />
        </div>
        <select aria-label="Post status" className={SELECT_CLASS} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
        </select>
        <Input aria-label="Community slug" placeholder="Community slug" className="w-44" value={community} onChange={(e) => setCommunity(e.target.value)} maxLength={60} />
      </div>

      <ListState list={list} label="posts" emptyTitle="No posts found" emptyText="Try changing the search or filters.">
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Post</TableHead><TableHead>Author</TableHead><TableHead>Community</TableHead>
                <TableHead>Status</TableHead><TableHead className="text-right">Score</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.items.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="max-w-xs">
                    <p className="truncate font-medium">{p.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {relTime(p.created_at)}{p.is_pinned ? ' · pinned' : ''}{p.is_locked ? ' · locked' : ''}
                    </p>
                  </TableCell>
                  <TableCell><AuthorName author={p.author} /></TableCell>
                  <TableCell className="text-sm">{p.community?.name || ''}</TableCell>
                  <TableCell><StatusBadge status={p.status} /></TableCell>
                  <TableCell className="text-right">{p.score}</TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-0.5">
                      <Button asChild size="icon" variant="ghost">
                        <a href={p.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${p.title} in a new tab`} title="Open in new tab">
                          <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        </a>
                      </Button>
                      {p.status === 'pending' && btn(p, 'approve', CheckCircle, 'Approve')}
                      {p.status === 'published' && (p.is_pinned ? btn(p, 'unpin', PinOff, 'Unpin') : btn(p, 'pin', Pin, 'Pin'))}
                      {p.status === 'published' && (p.is_locked ? btn(p, 'unlock', LockOpen, 'Unlock') : btn(p, 'lock', Lock, 'Lock'))}
                      {p.status === 'removed' && btn(p, 'restore', RotateCcw, 'Restore')}
                      {(p.status === 'published' || p.status === 'pending') && (
                        <Button size="icon" variant="ghost" onClick={() => setRemoving(p)} aria-label={`Remove ${p.title}`} title="Remove">
                          <Trash2 className="h-4 w-4 text-sell" aria-hidden="true" />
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
        open={Boolean(removing)} onClose={() => setRemoving(null)} title="Remove this post?"
        description={removing ? `"${removing.title}" will be hidden from everyone and the author is told why.` : ''}
        confirmLabel="Remove post" reasonMode="required" destructive onConfirm={confirmRemove}
      />
    </div>
  );
}
