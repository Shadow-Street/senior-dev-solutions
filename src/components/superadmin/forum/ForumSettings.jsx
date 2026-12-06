import { useEffect } from 'react';
import PropTypes from 'prop-types';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { forumApi, forumErrorInfo } from '@/lib/forumApi';
import { ADMIN_KEY, useAdminSettings } from './forumAdminData';
import { AdminError, TableSkeleton } from './AdminBits';
import TagInput from './TagInput';
import { hostProblem, settingsSchema, toForm, toPayload, wordProblem } from './settingsSchema';

const FieldError = ({ error }) => (error ? <p className="mt-1 text-xs text-sell-muted-foreground" role="alert">{error.message}</p> : null);
FieldError.propTypes = { error: PropTypes.object };

function SwitchRow({ control, name, label, help }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={`forum-${name}`}>{label}</Label>
        <p className="text-xs text-muted-foreground">{help}</p>
      </div>
      <Controller control={control} name={name} render={({ field }) => (
        <Switch id={`forum-${name}`} checked={field.value} onCheckedChange={field.onChange} />
      )} />
    </div>
  );
}
SwitchRow.propTypes = { control: PropTypes.object.isRequired, name: PropTypes.string.isRequired, label: PropTypes.string.isRequired, help: PropTypes.string };

function NumberField({ register, name, label, help, error }) {
  return (
    <div>
      <Label htmlFor={`forum-${name}`}>{label}</Label>
      <Input id={`forum-${name}`} type="number" inputMode="numeric" className="mt-1" aria-invalid={Boolean(error)} {...register(name)} />
      {help && <p className="mt-1 text-xs text-muted-foreground">{help}</p>}
      <FieldError error={error} />
    </div>
  );
}
NumberField.propTypes = { register: PropTypes.func.isRequired, name: PropTypes.string.isRequired, label: PropTypes.string.isRequired, help: PropTypes.string, error: PropTypes.object };

function SettingsFormBody({ settings }) {
  const client = useQueryClient();
  const { register, control, handleSubmit, reset, setError, formState: { errors, isSubmitting, isDirty } } = useForm({
    resolver: zodResolver(settingsSchema), defaultValues: toForm(settings),
  });
  useEffect(() => { reset(toForm(settings)); }, [settings, reset]);

  const FIELD_OF = { link_filter: 'link_max', blocked_words: 'blocked_words' };
  const onSubmit = async (values) => {
    try {
      const saved = await forumApi.admin.saveSettings(toPayload(values));
      client.setQueryData([ADMIN_KEY, 'settings'], saved);
      reset(toForm(saved));
      toast.success('Forum settings saved.');
    } catch (e) {
      const fields = e?.response?.data?.fields;
      if (fields && typeof fields === 'object') {
        Object.entries(fields).forEach(([k, m]) => setError(FIELD_OF[k] || k, { type: 'server', message: String(m) }));
      }
      toast.error(forumErrorInfo(e, 'Could not save the settings.').message);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate aria-label="Forum settings">
      <Card className="shadow-sm">
        <CardHeader><CardTitle className="text-base">Approval</CardTitle><CardDescription>Which posts wait in the approval queue.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <SwitchRow control={control} name="require_approval_all" label="Approve every post" help="When on, no post is published until an admin or community moderator approves it." />
          <NumberField register={register} name="new_account_review_days" label="Review posts from new accounts (days)" help="Posts from accounts younger than this go to the queue. 0 turns it off." error={errors.new_account_review_days} />
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader><CardTitle className="text-base">Spam controls</CardTitle><CardDescription>Posts that trip these filters are held for approval.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <SwitchRow control={control} name="link_enabled" label="Link filter" help="Hold posts with too many links or links to blocked domains." />
          <NumberField register={register} name="link_max" label="Maximum links before a post is held" error={errors.link_max} />
          <div>
            <Label htmlFor="forum-blocked_hosts">Blocked domains</Label>
            <p className="mb-1 text-xs text-muted-foreground">Press Enter after each domain, for example example.com.</p>
            <Controller control={control} name="blocked_hosts" render={({ field }) => (
              <TagInput id="forum-blocked_hosts" label="Blocked domains" value={field.value} onChange={field.onChange} validate={hostProblem} placeholder="example.com" />
            )} />
            <FieldError error={errors.blocked_hosts} />
          </div>
          <div>
            <Label htmlFor="forum-blocked_words">Blocked words and phrases</Label>
            <p className="mb-1 text-xs text-muted-foreground">Press Enter after each one. Posts containing them are held for review.</p>
            <Controller control={control} name="blocked_words" render={({ field }) => (
              <TagInput id="forum-blocked_words" label="Blocked words" value={field.value} onChange={field.onChange} validate={wordProblem} placeholder="Add a word or phrase" />
            )} />
            <FieldError error={errors.blocked_words} />
          </div>
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader><CardTitle className="text-base">Limits and communities</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <NumberField register={register} name="max_posts_per_day" label="Posts per member per day" error={errors.max_posts_per_day} />
            <NumberField register={register} name="max_comments_per_hour" label="Comments per member per hour" error={errors.max_comments_per_hour} />
          </div>
          <SwitchRow control={control} name="allow_community_creation" label="Members can create communities" help="When off, only admins create communities." />
          <NumberField register={register} name="min_account_age_days_to_create_community" label="Account age needed to create a community (days)" help="0 means any member can create one." error={errors.min_account_age_days_to_create_community} />
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" disabled={isSubmitting || !isDirty}>
          {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
          Save settings
        </Button>
      </div>
    </form>
  );
}
SettingsFormBody.propTypes = { settings: PropTypes.object.isRequired };

export default function ForumSettings() {
  const query = useAdminSettings();
  if (query.isPending) return <TableSkeleton rows={4} label="Loading forum settings" />;
  if (query.isError) return <AdminError error={query.error} onRetry={() => query.refetch()} />;
  return <SettingsFormBody settings={query.data} />;
}
