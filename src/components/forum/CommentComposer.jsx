import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { DEFAULT_LIMITS, forumErrorInfo } from '@/lib/forumApi';
import { useForumAuth } from './forumAuth';
import { useCreateComment, useEditComment } from './useForumData';

export const COMPOSER_HINT = 'Be respectful. No tips, no pump-and-dump calls.';

const schema = z.object({
  body: z.string().trim().min(1, 'Write something before posting.').max(DEFAULT_LIMITS.comment_max, `Comments can be up to ${DEFAULT_LIMITS.comment_max} characters.`),
});

/**
 * New comment (parent undefined), reply (parent = comment) or edit (comment).
 * Guests see a button that opens the sign-in prompt instead of a text box.
 */
export default function CommentComposer({ post, parent, comment, onDone, onCancel, autoFocus = false, label }) {
  const { isAuthed, requireAuth, notifyError } = useForumAuth();
  const create = useCreateComment(post);
  const edit = useEditComment();
  const editing = Boolean(comment);
  const [serverError, setServerError] = useState('');
  const { register, handleSubmit, reset, setFocus, formState: { errors } } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { body: comment?.body || '' },
  });
  useEffect(() => { if (autoFocus && isAuthed) setFocus('body'); }, [autoFocus, isAuthed, setFocus]);

  if (!isAuthed) {
    return (
      <button
        type="button" onClick={() => requireAuth('Sign in to comment and reply.')}
        className="w-full rounded-lg border border-input bg-background px-3 py-3 text-left text-sm text-muted-foreground transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Sign in to join the discussion
      </button>
    );
  }

  const pending = create.isPending || edit.isPending;
  const submit = handleSubmit(async ({ body }) => {
    setServerError('');
    try {
      if (editing) await edit.mutateAsync({ comment, body });
      else await create.mutateAsync({ body, parentId: parent?.id });
      reset({ body: '' });
      if (!editing) toast.success(parent ? 'Reply posted' : 'Comment posted');
      if (onDone) onDone();
    } catch (e) {
const info = forumErrorInfo(e, 'Could not post your comment.');
      if (info.kind === 'auth') notifyError(e);
      else if (info.kind === 'blocked' || info.status === 422) setServerError(info.message);
      else toast.error(info.message);
    }
  });
  const fieldLabel = label || (editing ? 'Edit your comment' : parent ? 'Write a reply' : 'Add a comment');

  return (
    <form onSubmit={submit} className="space-y-2" aria-label={fieldLabel} noValidate>
      <label htmlFor={`composer-${comment?.id || parent?.id || 'new'}`} className="sr-only">{fieldLabel}</label>
      <Textarea
        id={`composer-${comment?.id || parent?.id || 'new'}`} rows={parent || editing ? 3 : 4} maxLength={DEFAULT_LIMITS.comment_max}
        placeholder={parent ? 'Write a reply…' : COMPOSER_HINT} aria-invalid={Boolean(errors.body)} {...register('body')}
      />
      {serverError && <p className="text-xs text-sell-muted-foreground" role="alert">{serverError}</p>}
      {errors.body && <p className="text-xs text-sell-muted-foreground" role="alert">{errors.body.message}</p>}
      <div className="flex items-center justify-end gap-2">
        {onCancel && <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>Cancel</Button>}
        <Button type="submit" size="sm" disabled={pending}>
          {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {editing ? 'Save' : parent ? 'Reply' : 'Comment'}
        </Button>
      </div>
    </form>
  );
}
CommentComposer.propTypes = {
  post: PropTypes.object.isRequired, parent: PropTypes.object, comment: PropTypes.object,
  onDone: PropTypes.func, onCancel: PropTypes.func, autoFocus: PropTypes.bool, label: PropTypes.string,
};
