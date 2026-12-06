import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { useNavigate } from 'react-router-dom';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ImagePlus, Loader2, Plus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { DEFAULT_LIMITS, forumApi, forumErrorMessage } from '@/lib/forumApi';
import { forumKeys } from './useForumData';
import { communitySchema, slugify } from './communityForm';
import { uploadForumFile, validateForumFile } from './forumUploads';

const FIELD_ERR = 'mt-1 text-xs text-sell-muted-foreground';

function ImagePicker({ label, id, value, onChange, hint }) {
  const [busy, setBusy] = useState(false);
  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const problem = validateForumFile(file, { maxBytes: DEFAULT_LIMITS.attachment_bytes });
    if (problem) { toast.error(problem); return; }
    setBusy(true);
    try {
      const up = await uploadForumFile(file);
      onChange({ key: up.key, url: up.url });
    } catch (err) {
      toast.error(forumErrorMessage(err, 'Upload failed. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <div className="mt-1 flex items-center gap-3">
        {value?.url ? <img src={value.url} alt={`${label} preview`} className="h-12 w-12 rounded-lg border border-border object-cover" /> : (
          <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-dashed border-border text-muted-foreground"><ImagePlus className="h-5 w-5" aria-hidden="true" /></div>
        )}
        <Input id={id} type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={pick} disabled={busy} className="cursor-pointer" />
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-label="Uploading" />}
      </div>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
ImagePicker.propTypes = { label: PropTypes.string, id: PropTypes.string, value: PropTypes.object, onChange: PropTypes.func, hint: PropTypes.string };

/** Create (community = undefined) or edit a community. */
export default function CommunityDialog({ open, onOpenChange, community }) {
  const editing = Boolean(community);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [icon, setIcon] = useState(null);
  const [banner, setBanner] = useState(null);
  const { register, control, handleSubmit, reset, watch, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(communitySchema),
    defaultValues: { name: '', description: '', type: 'public', rules: [] },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'rules' });
  const name = watch('name');

  useEffect(() => {
    if (!open) return;
    reset({
      name: community?.name || '',
      description: community?.description || '',
      type: community?.type || 'public',
      rules: (community?.rules || []).map((r) => ({ title: r.title || '', body: r.body || '' })),
    });
    setIcon(community?.icon_url ? { url: community.icon_url } : null);
    setBanner(community?.banner_url ? { url: community.banner_url } : null);
  }, [open, community, reset]);

  const onSubmit = async (values) => {
    const payload = { ...values };
    if (icon?.key) payload.icon_key = icon.key;
    if (banner?.key) payload.banner_key = banner.key;
    try {
      const saved = editing
        ? await forumApi.updateCommunity(community.slug, payload)
        : await forumApi.createCommunity({ ...payload, slug: slugify(values.name) });
      toast.success(editing ? 'Community updated' : 'Community created');
      qc.invalidateQueries({ queryKey: ['forum', 'communities'] });
      qc.invalidateQueries({ queryKey: forumKeys.community(saved?.slug || community?.slug) });
      onOpenChange(false);
      if (!editing && saved?.slug) navigate(`/forum/community/${saved.slug}`);
    } catch (e) {
      toast.error(forumErrorMessage(e, 'Could not save the community.'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!isSubmitting) onOpenChange(o); }}>
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit community' : 'Create a community'}</DialogTitle>
          <DialogDescription>Communities are topic spaces for investors. You become its owner and moderator.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" aria-label={editing ? 'Edit community' : 'Create community'} noValidate>
          <div>
            <Label htmlFor="community-name">Name</Label>
            <Input id="community-name" className="mt-1" maxLength={50} aria-invalid={Boolean(errors.name)} {...register('name')} />
            {!editing && <p className="mt-1 text-xs text-muted-foreground">Address: /forum/community/<span className="font-medium text-foreground">{slugify(name) || 'your-community'}</span></p>}
            {errors.name && <p className={FIELD_ERR} role="alert">{errors.name.message}</p>}
          </div>
          <div>
            <Label htmlFor="community-description">Description</Label>
            <Textarea id="community-description" rows={3} className="mt-1" maxLength={500} {...register('description')} />
            {errors.description && <p className={FIELD_ERR} role="alert">{errors.description.message}</p>}
          </div>
          <div>
            <Label htmlFor="community-type">Who can post</Label>
            <select id="community-type" className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" {...register('type')}>
              <option value="public">Public: any member can post</option>
              <option value="restricted">Restricted: only approved members post</option>
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <ImagePicker id="community-icon" label="Icon" value={icon} onChange={setIcon} />
            <ImagePicker id="community-banner" label="Banner" value={banner} onChange={setBanner} />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Rules</legend>
            {fields.map((field, i) => (
              <div key={field.id} className="space-y-1 rounded-lg border border-border p-3">
                <div className="flex items-center gap-2">
                  <Input aria-label={`Rule ${i + 1} title`} placeholder="Rule title" {...register(`rules.${i}.title`)} />
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove rule ${i + 1}`} onClick={() => remove(i)}><Trash2 className="h-4 w-4" /></Button>
                </div>
                {errors.rules?.[i]?.title && <p className={FIELD_ERR} role="alert">{errors.rules[i].title.message}</p>}
                <Textarea aria-label={`Rule ${i + 1} details`} rows={2} placeholder="Details (optional)" {...register(`rules.${i}.body`)} />
              </div>
            ))}
            {fields.length < 10 && (
              <Button type="button" variant="outline" size="sm" onClick={() => append({ title: '', body: '' })}><Plus className="mr-1 h-4 w-4" />Add rule</Button>
            )}
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {editing ? 'Save changes' : 'Create community'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
CommunityDialog.propTypes = { open: PropTypes.bool.isRequired, onOpenChange: PropTypes.func.isRequired, community: PropTypes.object };
