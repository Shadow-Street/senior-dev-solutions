import { useEffect } from 'react';
import PropTypes from 'prop-types';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { toast } from 'sonner';
import { Flag, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { REPORT_REASONS, forumApi, forumErrorInfo } from '@/lib/forumApi';

const schema = z
  .object({
    reason: z.enum(REPORT_REASONS.map((r) => r.value), { errorMap: () => ({ message: 'Choose a reason.' }) }),
    note: z.string().max(1000, 'Keep it under 1000 characters.').optional().default(''),
  })
  .superRefine((v, ctx) => {
    if (v.reason === 'other' && !v.note.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['note'], message: 'Tell us briefly what is wrong.' });
    }
  });

/** Report a forum post or comment. target = { type: 'forum_post'|'forum_comment', id, label? } */
export default function ReportDialog({ target, onClose }) {
  const open = Boolean(target);
  const { register, handleSubmit, reset, formState: { errors } } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { reason: undefined, note: '' },
  });
  useEffect(() => { if (open) reset({ reason: undefined, note: '' }); }, [open, reset]);

  const mutation = useMutation({
    mutationFn: (values) => forumApi.report({ targetType: target.type, targetId: target.id, reason: values.reason, note: values.note.trim() || undefined }),
    onSuccess: (res) => {
      toast.success(res?.duplicate ? 'You have already reported this. Our moderators will review it.' : 'Thanks. Our moderators will review your report.');
      onClose();
    },
    onError: (e) => toast.error(forumErrorInfo(e, 'Could not send your report. Please try again.').message),
  });
  const title = target?.type === 'forum_comment' ? 'Report comment' : 'Report post';

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !mutation.isPending) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Flag className="h-4 w-4 text-sell" aria-hidden="true" />{title}</DialogTitle>
          <DialogDescription>Reports are reviewed by Protocall moderators. The person you report is not told who reported them.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit((v) => mutation.mutate(v))} className="space-y-4" aria-label={title}>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Why are you reporting this?</legend>
            <div className="space-y-1">
              {REPORT_REASONS.map((r) => (
                <label key={r.value} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-surface-2">
                  <input type="radio" value={r.value} className="h-4 w-4 accent-primary" {...register('reason')} />
                  {r.label}
                </label>
              ))}
            </div>
            {errors.reason && <p className="mt-1 text-xs text-sell-muted-foreground" role="alert">{errors.reason.message}</p>}
          </fieldset>
          <div>
            <Label htmlFor="forum-report-note">Details (optional)</Label>
            <Textarea id="forum-report-note" rows={3} className="mt-1" maxLength={1000} {...register('note')} />
            {errors.note && <p className="mt-1 text-xs text-sell-muted-foreground" role="alert">{errors.note.message}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Send report
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
ReportDialog.propTypes = {
  target: PropTypes.shape({ type: PropTypes.string, id: PropTypes.string, label: PropTypes.string }),
  onClose: PropTypes.func.isRequired,
};
