import { useMemo, useState } from 'react';
import { CheckCircle, Eye, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { forumApi } from '@/lib/forumApi';
import { AuthorName } from '@/components/forum/ForumBits';
import { relTime } from '@/components/forum/forumFormat';
import { useAdminAction, useAdminList } from './forumAdminData';
import { ConfirmReasonDialog, ListState } from './AdminBits';
import PostPreviewDialog from './PostPreviewDialog';

const fetchPending = (params) => forumApi.admin.queue(params).then((r) => ({ items: r.pending_posts || [], next_cursor: r.next_cursor }));

export default function ApprovalQueue() {
  const list = useAdminList('queue', fetchPending, {});
  const [selected, setSelected] = useState(() => new Set());
  const [previewSlug, setPreviewSlug] = useState(null);
  const [dialog, setDialog] = useState(null); // { kind: 'remove'|'bulk-approve'|'bulk-remove', post? }

  const ids = useMemo(() => new Set(list.items.map((p) => p.id)), [list.items]);
  const chosen = [...selected].filter((id) => ids.has(id));
  const allChosen = list.items.length > 0 && chosen.length === list.items.length;

  const toggle = (id) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const decide = useAdminAction(({ id, action, reason }) => forumApi.modPost(id, action, reason),
    { success: (_d, v) => (v.action === 'approve' ? 'Post approved and published.' : 'Post removed.') });
  const bulk = useAdminAction(async ({ targets, action, reason }) => {
    const results = await Promise.allSettled(targets.map((id) => forumApi.modPost(id, action, reason)));
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed === results.length) throw results[0].reason;
    return { done: results.length - failed, failed, action };
  }, { success: (r) => `${r.done} post(s) ${r.action === 'approve' ? 'approved' : 'removed'}${r.failed ? `, ${r.failed} failed` : ''}.` });

  const runSingle = (post, action) => decide.mutate({ id: post.id, action }, { onSuccess: () => setSelected(new Set()) });
  const confirm = async (reason) => {
    try {
      if (dialog.kind === 'remove') await decide.mutateAsync({ id: dialog.post.id, action: 'remove', reason });
      else await bulk.mutateAsync({ targets: chosen, action: dialog.kind === 'bulk-approve' ? 'approve' : 'remove', reason });
      setSelected(new Set());
      setDialog(null);
    } catch {
      // useAdminAction already toasted the failure; keep the dialog open to retry.
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Posts held by the spam, link or new-account filters, or by the approve-everything setting. Nothing here is public until approved.
      </p>
      {list.items.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-3" role="region" aria-label="Bulk actions">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={allChosen}
              onCheckedChange={(v) => setSelected(v ? new Set(list.items.map((p) => p.id)) : new Set())}
              aria-label="Select all pending posts"
            />
            {chosen.length ? `${chosen.length} selected` : 'Select all'}
          </label>
          <Button size="sm" disabled={!chosen.length} onClick={() => setDialog({ kind: 'bulk-approve' })}>
            <CheckCircle className="mr-1 h-4 w-4" aria-hidden="true" /> Approve selected
          </Button>
          <Button size="sm" variant="destructive" disabled={!chosen.length} onClick={() => setDialog({ kind: 'bulk-remove' })}>
            <Trash2 className="mr-1 h-4 w-4" aria-hidden="true" /> Remove selected
          </Button>
        </div>
      )}

      <ListState list={list} label="pending posts" emptyTitle="Nothing waiting for approval" emptyText="New posts caught by the filters will appear here.">
        <ul className="space-y-3">
          {list.items.map((p) => (
            <li key={p.id} className="rounded-xl border border-border bg-card p-4">
              <div className="flex items-start gap-3">
                <Checkbox checked={selected.has(p.id)} onCheckedChange={() => toggle(p.id)} aria-label={`Select post ${p.title}`} className="mt-1" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <AuthorName author={p.author} />
                    <span>in {p.community?.name || 'unknown community'}</span>
                    <span>{relTime(p.created_at)}</span>
                  </div>
                  <h3 className="break-words font-semibold text-foreground">{p.title}</h3>
                  <p className="rounded-md bg-hold-muted px-2 py-1 text-xs text-hold-muted-foreground">
                    Held because: {p.review_reason || 'queued for review (reason not recorded)'}
                  </p>
                  <p className="line-clamp-3 break-words text-sm text-muted-foreground">{p.excerpt}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button size="sm" variant="outline" onClick={() => setPreviewSlug(p.slug)} aria-label={`Preview ${p.title}`}>
                      <Eye className="mr-1 h-4 w-4" aria-hidden="true" /> Preview
                    </Button>
                    <Button size="sm" onClick={() => runSingle(p, 'approve')} disabled={decide.isPending} aria-label={`Approve ${p.title}`}>
                      <CheckCircle className="mr-1 h-4 w-4" aria-hidden="true" /> Approve
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => setDialog({ kind: 'remove', post: p })} aria-label={`Remove ${p.title}`}>
                      <Trash2 className="mr-1 h-4 w-4" aria-hidden="true" /> Remove
                    </Button>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </ListState>

      <PostPreviewDialog slug={previewSlug} onClose={() => setPreviewSlug(null)} />
      <ConfirmReasonDialog
        open={Boolean(dialog)}
        onClose={() => setDialog(null)}
        title={dialog?.kind === 'bulk-approve' ? `Approve ${chosen.length} post(s)?` : dialog?.kind === 'bulk-remove' ? `Remove ${chosen.length} post(s)?` : 'Remove this post?'}
        description={dialog?.kind === 'bulk-approve' ? 'The selected posts will be published immediately.' : 'The post is hidden from everyone and the author is told why.'}
        confirmLabel={dialog?.kind === 'bulk-approve' ? 'Approve' : 'Remove'}
        reasonMode={dialog?.kind === 'bulk-approve' ? 'none' : 'required'}
        destructive={dialog?.kind !== 'bulk-approve'}
        onConfirm={confirm}
      />
    </div>
  );
}
