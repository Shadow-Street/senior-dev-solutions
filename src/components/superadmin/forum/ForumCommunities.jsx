import { useState } from 'react';
import PropTypes from 'prop-types';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Ban, CheckCircle, ExternalLink, Search, ShieldCheck, ShieldOff, Trash2, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { forumApi } from '@/lib/forumApi';
import { AuthorName } from '@/components/forum/ForumBits';
import { compact, relTime } from '@/components/forum/forumFormat';
import { ADMIN_KEY, useAdminAction, useAdminList, useDebounced } from './forumAdminData';
import { AdminError, ConfirmReasonDialog, ListState, SELECT_CLASS, StatusBadge, TableSkeleton } from './AdminBits';

const STATUSES = ['active', 'suspended', 'deleted'];
const fetchCommunities = (params) => forumApi.admin.communities(params);

/** Prefer the `creator` author the admin list sends; `created_by` is the raw user id. */
const creatorLabel = (c) => {
  if (c.creator) return c.creator.display_name || (c.creator.handle ? `@${c.creator.handle}` : 'Member');
  const by = c.created_by;
  if (!by) return 'System';
  if (typeof by === 'object') return by.display_name || by.handle || by.name || 'Member';
  return `Member ${String(by).slice(0, 8)}`;
};

function ModeratorsDialog({ community, onClose }) {
  const query = useQuery({
    queryKey: [ADMIN_KEY, 'community', community?.slug],
    queryFn: () => forumApi.community(community.slug),
    enabled: Boolean(community),
  });
  const mods = query.data?.moderators || [];
  return (
    <Dialog open={Boolean(community)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Moderators of {community?.name}</DialogTitle>
          <DialogDescription>People who can approve, remove, pin and lock posts in this community.</DialogDescription>
        </DialogHeader>
        {query.isPending && <TableSkeleton rows={2} label="Loading moderators" />}
        {query.isError && <AdminError error={query.error} onRetry={() => query.refetch()} />}
        {query.data && (mods.length === 0
          ? <p className="text-sm text-muted-foreground">This community has no moderators.</p>
          : <ul className="divide-y rounded-lg border">{mods.map((m) => <li key={m.id} className="flex items-center justify-between gap-2 p-2"><AuthorName author={m} /><span className="text-xs text-muted-foreground">{m.community_role === 'owner' ? 'Owner' : m.community_role === 'moderator' ? 'Moderator' : m.role_label}</span></li>)}</ul>)}
      </DialogContent>
    </Dialog>
  );
}
ModeratorsDialog.propTypes = { community: PropTypes.object, onClose: PropTypes.func.isRequired };

export default function ForumCommunities() {
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const list = useAdminList('communities', fetchCommunities, { status, q });
  const [deleting, setDeleting] = useState(null);
  const [viewing, setViewing] = useState(null);

  const patch = useAdminAction(({ id, ...body }) => forumApi.admin.updateCommunity(id, body), {
    success: (_d, v) => (v.status === 'suspended' ? 'Community suspended.' : v.status === 'active' ? 'Community reactivated.' : v.is_official ? 'Marked as official.' : 'Official mark removed.'),
  });
  const remove = useAdminAction((id) => forumApi.admin.deleteCommunity(id), { success: 'Community deleted.' });
  const confirmDelete = async () => {
    try {
      await remove.mutateAsync(deleting.id);
      setDeleting(null);
    } catch {
      // Already toasted (e.g. official communities cannot be deleted).
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search communities" placeholder="Search by name or slug" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={100} />
        </div>
        <select aria-label="Community status" className={SELECT_CLASS} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
        </select>
      </div>

      <ListState list={list} label="communities" emptyTitle="No communities found" emptyText="Try changing the search or status.">
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Community</TableHead><TableHead className="text-right">Members</TableHead><TableHead className="text-right">Posts</TableHead>
                <TableHead>Status</TableHead><TableHead>Created by</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.items.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link to={`/forum/community/${encodeURIComponent(c.slug)}`} target="_blank" rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                        {c.name}<ExternalLink className="h-3 w-3" aria-hidden="true" />
                        <span className="sr-only">(opens in a new tab)</span>
                      </Link>
                      {c.is_official && <Badge className="border-0 bg-premium-muted text-primary">Official</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">/{c.slug} · {relTime(c.created_at)}</p>
                  </TableCell>
                  <TableCell className="text-right">{compact(c.member_count)}</TableCell>
                  <TableCell className="text-right">{compact(c.post_count)}</TableCell>
                  <TableCell><StatusBadge status={c.status || 'active'} /></TableCell>
                  <TableCell className="text-sm">{creatorLabel(c)}</TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-0.5">
                      <Button size="icon" variant="ghost" onClick={() => setViewing(c)} aria-label={`View moderators of ${c.name}`} title="Moderators">
                        <Users className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      {c.status !== 'deleted' && (
                        <>
                          <Button size="icon" variant="ghost" disabled={patch.isPending} title={c.is_official ? 'Remove official mark' : 'Mark official'}
                            aria-label={c.is_official ? `Remove official mark from ${c.name}` : `Mark ${c.name} official`}
                            onClick={() => patch.mutate({ id: c.id, is_official: !c.is_official })}>
                            {c.is_official ? <ShieldOff className="h-4 w-4" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}
                          </Button>
                          {c.status === 'suspended' ? (
                            <Button size="icon" variant="ghost" disabled={patch.isPending} onClick={() => patch.mutate({ id: c.id, status: 'active' })} aria-label={`Reactivate ${c.name}`} title="Reactivate">
                              <CheckCircle className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          ) : (
                            <Button size="icon" variant="ghost" disabled={patch.isPending} onClick={() => patch.mutate({ id: c.id, status: 'suspended' })} aria-label={`Suspend ${c.name}`} title="Suspend">
                              <Ban className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          )}
                          <Button size="icon" variant="ghost" onClick={() => setDeleting(c)} disabled={c.is_official}
                            aria-label={`Delete ${c.name}`} title={c.is_official ? 'Official communities cannot be deleted; suspend instead' : 'Delete'}>
                            <Trash2 className="h-4 w-4 text-sell" aria-hidden="true" />
                          </Button>
                        </>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </ListState>

      <ModeratorsDialog community={viewing} onClose={() => setViewing(null)} />
      <ConfirmReasonDialog
        open={Boolean(deleting)} onClose={() => setDeleting(null)} title={`Delete ${deleting?.name || 'community'}?`}
        description="The community disappears from the forum for everyone. Its posts are kept in the database."
        confirmLabel="Delete community" destructive onConfirm={confirmDelete}
      />
    </div>
  );
}
