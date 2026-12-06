import { useEffect } from 'react';
import PropTypes from 'prop-types';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { forumApi, forumErrorMessage } from '@/lib/forumApi';

const profileSchema = z.object({
  handle: z.string().trim().regex(/^[a-zA-Z0-9_]{3,30}$/, 'Use 3 to 30 letters, numbers or underscores.'),
  bio: z.string().trim().max(500, 'Keep your bio under 500 characters.').default(''),
  interests: z.string().max(300, 'Too long.').default(''),
});

/** Edit own forum profile: handle, bio, areas of interest (comma separated). */
export default function EditProfileDialog({ open, onOpenChange, profile }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(profileSchema), defaultValues: { handle: '', bio: '', interests: '' },
  });
  useEffect(() => {
    if (open && profile) reset({ handle: profile.author.handle, bio: profile.bio || '', interests: (profile.interests || []).join(', ') });
  }, [open, profile, reset]);

  const onSubmit = async (v) => {
    const interests = v.interests.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10);
    try {
      await forumApi.updateMyProfile({ handle: v.handle, bio: v.bio, interests });
      toast.success('Profile updated');
      qc.invalidateQueries({ queryKey: ['forum', 'profile'] });
      qc.invalidateQueries({ queryKey: ['forum', 'me'] });
      onOpenChange(false);
      if (v.handle !== profile.author.handle) navigate(`/forum/u/${encodeURIComponent(v.handle)}`, { replace: true });
    } catch (e) {
      toast.error(forumErrorMessage(e, 'Could not update your profile.'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!isSubmitting) onOpenChange(o); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Edit profile</DialogTitle><DialogDescription>This is how you appear on the forum.</DialogDescription></DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate aria-label="Edit forum profile">
          <div>
            <Label htmlFor="profile-handle">Handle</Label>
            <Input id="profile-handle" className="mt-1" aria-invalid={Boolean(errors.handle)} {...register('handle')} />
            {errors.handle && <p className="mt-1 text-xs text-sell-muted-foreground" role="alert">{errors.handle.message}</p>}
          </div>
          <div>
            <Label htmlFor="profile-bio">Bio</Label>
            <Textarea id="profile-bio" rows={3} className="mt-1" maxLength={500} {...register('bio')} />
            {errors.bio && <p className="mt-1 text-xs text-sell-muted-foreground" role="alert">{errors.bio.message}</p>}
          </div>
          <div>
            <Label htmlFor="profile-interests">Areas of interest</Label>
            <Input id="profile-interests" className="mt-1" placeholder="Options, IPOs, Technical analysis" {...register('interests')} />
            <p className="mt-1 text-xs text-muted-foreground">Separate with commas.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting}>{isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
EditProfileDialog.propTypes = { open: PropTypes.bool.isRequired, onOpenChange: PropTypes.func.isRequired, profile: PropTypes.object };
