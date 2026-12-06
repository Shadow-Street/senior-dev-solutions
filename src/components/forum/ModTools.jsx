import { useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Ban, CheckCircle, ShieldCheck, ShieldOff, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { forumApi, forumErrorMessage } from '@/lib/forumApi';
import { AuthorAvatar, AuthorName, ChipLink, EmptyPanel, ListSkeleton, QueryError } from './ForumBits';
import { relTime } from './forumFormat';
import { useForumAuth } from './forumAuth';
import LoadMore from './LoadMore';
import ReasonDialog from './ReasonDialog';
import { useCommunityBans, useCommunityMembers, useModQueue } from './useForumData';

const SMALL = 'h-8 px-2.5 text-xs';

/** Moderator panel for one community: approval queue, reports, members, bans and moderators. */
export default function ModTools({ community }) {
  const slug = community.slug;
  const isOwner = community.viewer?.role === 'owner';
  const { user } = useForumAuth();
  const qc = useQueryClient();
  const queue = useModQueue(slug);
  const members = useCommunityMembers(slug);
  const bans = useCommunityBans(slug);
  const [dialog, setDialog] = useState(null); // { kind: 'remove-post'|'ban', post?, member? }

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['forum', 'modqueue', slug] });
    qc.invalidateQueries({ queryKey: ['forum', 'members', slug] });
    qc.invalidateQueries({ queryKey: ['forum', 'bans', slug] });
    qc.invalidateQueries({ queryKey: ['forum', 'community', slug] });
    qc.invalidateQueries({ queryKey: ['forum', 'feed'] });
  };
  /** Runs a call, toasts success or the server's message, refreshes; rethrows so dialogs stay open. */
  const run = async (call, ok) => {
    try {
      await call();
      toast.success(ok);
      refresh();
    } catch (e) {
      toast.error(forumErrorMessage(e, 'Could not complete that action.'));
      throw e;
    }
  };
  const quiet = (call, ok) => run(call, ok).catch(() => {});

  const pending = queue.data?.pending_posts || [];
  const reports = queue.data?.reports || [];

  return (
    <div className="space-y-6">
      <section aria-labelledby="mod-pending" className="space-y-3">
        <h2 id="mod-pending" className="text-lg font-semibold">Awaiting approval {pending.length > 0 && <span className="text-sm font-normal text-muted-foreground">({pending.length})</span>}</h2>
        {queue.isPending ? <ListSkeleton count={2} label="Loading moderation queue" />
          : queue.isError ? <QueryError error={queue.error} onRetry={queue.refetch} />
          : pending.length === 0 ? <EmptyPanel icon={CheckCircle} title="Nothing waiting for approval">Posts held by the filters will appear here.</EmptyPanel>
          : (
            <ul className="space-y-2">
              {pending.map((p) => (
                <li key={p.id} className="rounded-xl border border-border bg-card p-3">
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <Link to={p.url || `/forum/post/${p.slug}`} className="font-medium hover:text-primary">{p.title}</Link>
                      <p className="text-xs text-muted-foreground">by {p.author?.display_name || 'member'} · {relTime(p.created_at)}</p>
                      {p.review_reason && <p className="mt-1 text-xs text-hold-muted-foreground">Held because: {p.review_reason}</p>}
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" className={SMALL} onClick={() => quiet(() => forumApi.modPost(p.id, 'approve'), 'Post approved')}>Approve</Button>
                      <Button size="sm" variant="outline" className={SMALL} onClick={() => setDialog({ kind: 'remove-post', post: p })}>Remove</Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </section>

      <section aria-labelledby="mod-reports" className="space-y-3">
        <h2 id="mod-reports" className="text-lg font-semibold">Open reports {reports.length > 0 && <span className="text-sm font-normal text-muted-foreground">({reports.length})</span>}</h2>
        {queue.isSuccess && reports.length === 0 ? <p className="text-sm text-muted-foreground">No open reports.</p> : (
          <ul className="space-y-2">
            {reports.map((r) => (
              <li key={r.id} className="rounded-xl border border-border bg-card p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <ChipLink tone="sell">{r.reason}</ChipLink>
                  <span className="text-xs text-muted-foreground">{r.target_type === 'forum_comment' ? 'Comment' : 'Post'} · {relTime(r.created_at)}</span>
                </div>
                {r.title && <Link to={r.url || '#'} className="mt-1 block font-medium hover:text-primary">{r.title}</Link>}
                {r.note && <p className="mt-1 text-muted-foreground">&ldquo;{r.note}&rdquo;</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="mod-members" className="space-y-3">
        <h2 id="mod-members" className="text-lg font-semibold">Members</h2>
        {members.isPending ? <ListSkeleton count={2} label="Loading members" />
          : members.isError && !members.items.length ? <QueryError error={members.error} onRetry={members.refetch} />
          : members.items.length === 0 ? <EmptyPanel title="No members yet" />
          : (
            <>
              <ul className="divide-y divide-border rounded-xl border border-border bg-card px-3" aria-label="Community members">
                {members.items.map((m) => {
                  const self = m.id === user?.id;
                  const banned = Boolean(m.is_banned || m.banned_until);
                  return (
                    <li key={m.id} className="flex flex-wrap items-center gap-2 py-2.5">
                      <AuthorAvatar author={m} className="h-8 w-8" />
                      <div className="min-w-0 flex-1">
                        <AuthorName author={m} />
                        <p className="text-xs text-muted-foreground">{m.role || 'member'}{m.joined_at ? ` · joined ${relTime(m.joined_at)}` : ''}{banned ? ' · banned' : ''}</p>
                      </div>
                      {!self && m.role !== 'owner' && (
                        <div className="flex flex-wrap gap-1.5">
                          {isOwner && m.role === 'member' && (
                            <Button size="sm" variant="outline" className={SMALL} aria-label={`Make ${m.display_name} a moderator`} onClick={() => quiet(() => forumApi.addModerator(slug, m.id), 'Moderator added')}><ShieldCheck className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Make moderator</Button>
                          )}
                          {isOwner && m.role === 'moderator' && (
                            <Button size="sm" variant="outline" className={SMALL} aria-label={`Remove ${m.display_name} as moderator`} onClick={() => quiet(() => forumApi.removeModerator(slug, m.id), 'Moderator removed')}><ShieldOff className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Remove moderator</Button>
                          )}
                          {banned ? (
                            <Button size="sm" variant="outline" className={SMALL} aria-label={`Unban ${m.display_name}`} onClick={() => quiet(() => forumApi.unban(slug, m.id), 'Ban lifted')}><Undo2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Unban</Button>
                          ) : (
                            <Button size="sm" variant="outline" className={SMALL} aria-label={`Ban ${m.display_name}`} onClick={() => setDialog({ kind: 'ban', member: m })}><Ban className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Ban</Button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <LoadMore hasNextPage={Boolean(members.hasNextPage)} isFetchingNextPage={members.isFetchingNextPage} fetchNextPage={members.fetchNextPage} error={members.isError} />
            </>
          )}
      </section>

      <section aria-labelledby="mod-bans" className="space-y-3">
        <h2 id="mod-bans" className="text-lg font-semibold">Banned</h2>
        {bans.isPending ? <ListSkeleton count={1} label="Loading bans" />
          : bans.isError && !bans.items.length ? <QueryError error={bans.error} onRetry={bans.refetch} />
          : bans.items.length === 0 ? <EmptyPanel title="Nobody is banned" />
          : (
            <>
              <ul className="divide-y divide-border rounded-xl border border-border bg-card px-3" aria-label="Banned members">
                {bans.items.map((b) => (
                  <li key={b.user.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <AuthorAvatar author={b.user} className="h-8 w-8" />
                      <div className="min-w-0">
                        <AuthorName author={b.user} />
                        <p className="text-xs text-muted-foreground">
                          {b.permanent ? 'Permanent ban' : `Banned until ${new Date(b.banned_until).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`}
                          {b.reason ? ` · ${b.reason}` : ''}
                          {b.banned_by ? ` · by ${b.banned_by.display_name}` : ''}
                        </p>
                      </div>
                    </div>
                    <Button size="sm" variant="outline" className={SMALL} aria-label={`Unban ${b.user.display_name}`} onClick={() => quiet(() => forumApi.unban(slug, b.user.id), 'Ban lifted')}>
                      <Undo2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Unban
                    </Button>
                  </li>
                ))}
              </ul>
              <LoadMore hasNextPage={Boolean(bans.hasNextPage)} isFetchingNextPage={bans.isFetchingNextPage} fetchNextPage={bans.fetchNextPage} error={bans.isError} />
            </>
          )}
      </section>

      <ReasonDialog
        open={dialog?.kind === 'remove-post'} onClose={() => setDialog(null)} destructive title="Remove this post?" confirmLabel="Remove"
        description="The author is told why it was removed."
        onConfirm={async ({ reason }) => { await run(() => forumApi.modPost(dialog.post.id, 'remove', reason), 'Post removed'); setDialog(null); }}
      />
      <ReasonDialog
        open={dialog?.kind === 'ban'} onClose={() => setDialog(null)} destructive withUntil title={`Ban ${dialog?.member?.display_name || 'member'}?`} confirmLabel="Ban"
        description="They can still read the community but cannot post, comment, vote or save in it."
        onConfirm={async ({ reason, until }) => { await run(() => forumApi.ban(slug, dialog.member.id, { reason, until }), 'Member banned'); setDialog(null); }}
      />
    </div>
  );
}
ModTools.propTypes = { community: PropTypes.object.isRequired };
