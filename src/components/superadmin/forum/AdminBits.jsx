import { useEffect } from 'react';
import PropTypes from 'prop-types';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, Loader2, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { forumErrorInfo } from '@/lib/forumApi';
import { EmptyPanel } from '@/components/forum/ForumBits';
import LoadMore from '@/components/forum/LoadMore';
import { STATUS_TONES } from './forumAdminData';

export const SELECT_CLASS =
  'h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function StatusBadge({ status }) {
  return <Badge className={`${STATUS_TONES[status] || STATUS_TONES.draft} border-0 capitalize`}>{status}</Badge>;
}
StatusBadge.propTypes = { status: PropTypes.string };

/** Error panel with the admin-specific copy for 503 MIGRATION_PENDING and 403. */
export function AdminError({ error, onRetry }) {
  const info = forumErrorInfo(error);
  const setup = info.kind === 'setup';
  const Icon = setup ? Wrench : AlertTriangle;
  const title = setup ? 'Forum tables are not created yet' : info.kind === 'forbidden' ? 'Admin access required' : 'Something went wrong';
  const text = setup
    ? 'Apply database migration 026 (social forum) and reload this page.'
    : info.message;
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-8 text-center">
      <Icon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
      <div>
        <p className="font-semibold text-foreground">{title}</p>
        <p className="mt-1 text-sm text-muted-foreground">{text}</p>
      </div>
      {onRetry && info.kind !== 'forbidden' && <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  );
}
AdminError.propTypes = { error: PropTypes.object, onRetry: PropTypes.func };

export function TableSkeleton({ rows = 5, label = 'Loading' }) {
  return (
    <div className="space-y-2" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}
    </div>
  );
}
TableSkeleton.propTypes = { rows: PropTypes.number, label: PropTypes.string };

/**
 * Loading / error / empty / success wrapper for a useAdminList result.
 * `children` renders the rows once there is data; a pager follows.
 */
export function ListState({ list, label, emptyTitle, emptyText, children }) {
  if (list.isPending) return <TableSkeleton label={`Loading ${label}`} />;
  if (list.isError) return <AdminError error={list.error} onRetry={() => list.refetch()} />;
  if (list.items.length === 0) return <EmptyPanel title={emptyTitle}>{emptyText}</EmptyPanel>;
  return (
    <div className="space-y-2">
      {children}
      <LoadMore hasNextPage={Boolean(list.hasNextPage)} isFetchingNextPage={list.isFetchingNextPage} fetchNextPage={list.fetchNextPage} error={null} />
    </div>
  );
}
ListState.propTypes = {
  list: PropTypes.object.isRequired, label: PropTypes.string.isRequired, emptyTitle: PropTypes.string.isRequired,
  emptyText: PropTypes.string, children: PropTypes.node,
};

const reasonSchema = (required) =>
  z.object({
    reason: required
      ? z.string().trim().min(3, 'Give a reason (at least 3 characters)').max(500, 'Keep it under 500 characters')
      : z.string().trim().max(500, 'Keep it under 500 characters').optional(),
  });

/**
 * Confirmation dialog, optionally collecting a reason (react-hook-form + zod).
 * `onConfirm(reason)` returns a promise; the dialog stays open while it runs.
 */
export function ConfirmReasonDialog({ open, onClose, title, description, confirmLabel, reasonMode = 'none', destructive = false, onConfirm }) {
  const required = reasonMode === 'required';
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(reasonSchema(required)), defaultValues: { reason: '' },
  });
  useEffect(() => { if (open) reset({ reason: '' }); }, [open, reset]);
  const submit = async ({ reason }) => {
    await onConfirm(reason ? reason.trim() : undefined);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !isSubmitting) onClose(); }}>
      <DialogContent>
        <form onSubmit={handleSubmit(submit)} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {destructive && <AlertTriangle className="h-5 w-5 text-sell" aria-hidden="true" />}
              {title}
            </DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {reasonMode !== 'none' && (
            <div>
              <Label htmlFor="forum-admin-reason">{required ? 'Reason (shown to the author)' : 'Reason (optional)'}</Label>
              <Textarea id="forum-admin-reason" rows={3} className="mt-1" aria-invalid={Boolean(errors.reason)} {...register('reason')} />
              {errors.reason && <p className="mt-1 text-xs text-sell-muted-foreground" role="alert">{errors.reason.message}</p>}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
ConfirmReasonDialog.propTypes = {
  open: PropTypes.bool.isRequired, onClose: PropTypes.func.isRequired, title: PropTypes.string.isRequired,
  description: PropTypes.node, confirmLabel: PropTypes.string.isRequired,
  reasonMode: PropTypes.oneOf(['none', 'optional', 'required']), destructive: PropTypes.bool, onConfirm: PropTypes.func.isRequired,
};
