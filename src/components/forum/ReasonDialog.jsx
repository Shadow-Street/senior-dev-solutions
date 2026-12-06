import { useEffect } from 'react';
import PropTypes from 'prop-types';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

const reasonSchema = (required) => z.object({
  reason: required
    ? z.string().trim().min(3, 'Give a reason of at least 3 characters.').max(300, 'Keep the reason under 300 characters.')
    : z.string().trim().max(300, 'Keep the reason under 300 characters.'),
  until: z.string().optional().default(''),
});

/**
 * Moderator action dialog with a reason (3-300 chars when required) and an
 * optional "until" date (bans). onConfirm({ reason, until }) may throw; the
 * dialog stays open so the moderator can retry.
 */
export default function ReasonDialog({ open, onClose, title, description, confirmLabel, required = true, withUntil = false, destructive = false, onConfirm }) {
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(reasonSchema(required)), defaultValues: { reason: '', until: '' },
  });
  useEffect(() => { if (open) reset({ reason: '', until: '' }); }, [open, reset]);
  const submit = async (v) => {
    try {
      await onConfirm({ reason: v.reason.trim() || undefined, until: v.until ? new Date(`${v.until}T23:59:59`).toISOString() : undefined });
    } catch {
      // The caller has already shown the failure; keep the dialog open.
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !isSubmitting) onClose(); }}>
      <DialogContent className="max-w-md">
        <form onSubmit={handleSubmit(submit)} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <div>
            <Label htmlFor="forum-mod-reason">{required ? 'Reason (required)' : 'Reason (optional)'}</Label>
            <Textarea id="forum-mod-reason" rows={3} className="mt-1" maxLength={300} aria-invalid={Boolean(errors.reason)} {...register('reason')} />
            {errors.reason && <p className="mt-1 text-xs text-sell-muted-foreground" role="alert">{errors.reason.message}</p>}
          </div>
          {withUntil && (
            <div>
              <Label htmlFor="forum-mod-until">Ban until (leave empty for permanent)</Label>
              <Input id="forum-mod-until" type="date" className="mt-1" min={new Date().toISOString().slice(0, 10)} {...register('until')} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}{confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
ReasonDialog.propTypes = {
  open: PropTypes.bool.isRequired, onClose: PropTypes.func.isRequired, title: PropTypes.string.isRequired, description: PropTypes.node,
  confirmLabel: PropTypes.string.isRequired, required: PropTypes.bool, withUntil: PropTypes.bool, destructive: PropTypes.bool, onConfirm: PropTypes.func.isRequired,
};
