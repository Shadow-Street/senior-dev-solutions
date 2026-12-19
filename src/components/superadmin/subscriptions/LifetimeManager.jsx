import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Infinity as InfinityIcon, Loader2, AlertTriangle, History, X } from 'lucide-react';
import PropTypes from 'prop-types';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import UserPicker from '../chatrooms/UserPicker';
import ConfirmActionDialog from '../chatrooms/ConfirmActionDialog';
import { lifetimeAdminApi, lifetimeErrorMessage } from '@/lib/subscriptionApi';
import { formatDate } from '@/lib/format';
import { Switch } from '@/components/ui/switch';

const PAGE_SIZE = 20;
const label = (v) => (v && typeof v === 'object' ? v.name || v.email : v) || '—';

function HistoryDialog({ target, onClose }) {
  const [state, setState] = useState({ status: 'loading', items: [] });
  useEffect(() => {
    if (!target) return undefined;
    let cancelled = false;
    setState({ status: 'loading', items: [] });
    lifetimeAdminApi.history(target.id)
      .then((items) => { if (!cancelled) setState({ status: 'ready', items }); })
      .catch(() => { if (!cancelled) setState({ status: 'error', items: [] }); });
    return () => { cancelled = true; };
  }, [target]);

  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Lifetime history</DialogTitle>
          <DialogDescription>{target?.name || target?.email}</DialogDescription>
        </DialogHeader>
        {state.status === 'loading' && <p className="flex items-center gap-2 text-sm text-subtle"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading history…</p>}
        {state.status === 'error' && <p role="alert" className="text-sm text-sell-muted-foreground">Could not load the history.</p>}
        {state.status === 'ready' && state.items.length === 0 && <p className="text-sm text-muted-foreground">No lifetime history for this user.</p>}
        {state.status === 'ready' && state.items.length > 0 && (
          <ul className="max-h-80 divide-y overflow-y-auto rounded-md border">
            {state.items.map((h, i) => (
              <li key={`${h.at}-${i}`} className="space-y-0.5 px-3 py-2 text-sm">
                <p className="font-medium capitalize text-foreground">{h.action}{h.plan_name ? ` · ${h.plan_name}` : ''}</p>
                <p className="text-xs text-muted-foreground">{formatDate(h.at)} by {h.actor_name || 'system'}</p>
                {h.reason && <p className="text-xs text-subtle">Reason: {h.reason}</p>}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

HistoryDialog.propTypes = { target: PropTypes.object, onClose: PropTypes.func.isRequired };
LifetimeManager.propTypes = { permissions: PropTypes.object };

export default function LifetimeManager({ permissions = {} }) {
  const canEdit = !!permissions.canEdit;
  // Grant form
  const [plans, setPlans] = useState([]);
  const [picked, setPicked] = useState(null);
  const [planId, setPlanId] = useState('');
  const [reason, setReason] = useState('');
  const [confirmGrant, setConfirmGrant] = useState(false);
  // Holders list
  const [status, setStatus] = useState('active');
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [historyTarget, setHistoryTarget] = useState(null);
  const [campaign, setCampaign] = useState({
    name: 'Early Member Lifetime Free Access',
    is_enabled: false,
    max_eligible_users: 100,
    eligible_count: 0,
    remaining_slots: 100,
    plan_id: '',
    start_date: '',
    end_date: '',
  });
  const [savingCampaign, setSavingCampaign] = useState(false);

  useEffect(() => {
    lifetimeAdminApi.eligiblePlans().then(setPlans).catch(() => toast.error('Could not load the plans you can grant.'));
    lifetimeAdminApi.getCampaign?.()?.then((c) => {
      if (c) {
        setCampaign({
          ...c,
          plan_id: c.plan_id || '',
          start_date: c.start_date ? String(c.start_date).slice(0, 10) : '',
          end_date: c.end_date ? String(c.end_date).slice(0, 10) : '',
        });
      }
    }).catch(() => {});
  }, []);

  const saveCampaign = async () => {
    setSavingCampaign(true);
    try {
      const updated = await lifetimeAdminApi.saveCampaign({
        ...campaign,
        max_eligible_users: Number(campaign.max_eligible_users),
        start_date: campaign.start_date || null,
        end_date: campaign.end_date || null,
      });
      setCampaign({
        ...updated,
        plan_id: updated.plan_id || '',
        start_date: updated.start_date ? String(updated.start_date).slice(0, 10) : '',
        end_date: updated.end_date ? String(updated.end_date).slice(0, 10) : '',
      });
      toast.success('Lifetime campaign settings saved.');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save campaign settings.');
    } finally {
      setSavingCampaign(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => { setQ(searchInput.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await lifetimeAdminApi.list({ status, q, page });
      setList({ items: Array.isArray(data?.items) ? data.items : [], total: Number(data?.total) || 0 });
    } catch (err) {
      setError(lifetimeErrorMessage(err, 'Could not load lifetime holders.'));
    } finally {
      setLoading(false);
    }
  }, [status, q, page]);

  useEffect(() => { load(); }, [load]);

  const reasonOk = reason.trim().length >= 3;
  const canGrant = canEdit && picked && planId && reasonOk;
  const planName = plans.find((p) => String(p.id) === String(planId))?.name;

  const grant = async () => {
    try {
      await lifetimeAdminApi.grant(picked.id, { plan_id: planId, reason: reason.trim() });
      toast.success(`Lifetime ${planName} granted to ${picked.name || picked.email}.`);
      setPicked(null); setPlanId(''); setReason(''); setConfirmGrant(false);
      load();
    } catch (err) {
      toast.error(lifetimeErrorMessage(err, 'Could not grant lifetime access.'));
      setConfirmGrant(false);
    }
  };

  const revoke = async ({ reason: why }) => {
    try {
      await lifetimeAdminApi.revoke(revokeTarget.user.id, { reason: why });
      toast.success('Lifetime access revoked. The user is back on the Free plan.');
      setRevokeTarget(null);
      load();
    } catch (err) {
      toast.error(lifetimeErrorMessage(err, 'Could not revoke lifetime access.'));
      setRevokeTarget(null);
    }
  };

  const pages = Math.max(1, Math.ceil(list.total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <Card className="border-[#6D28D9]/30">
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <InfinityIcon className="h-4 w-4 text-[#6D28D9]" aria-hidden="true" />
                Registration-Based Lifetime Free Access Campaign
              </CardTitle>
              <CardDescription>
                Automatically grant lifetime free access to the first N registered users within the campaign window.
              </CardDescription>
            </div>
            <div className="flex items-center gap-3">
              <Badge variant="outline" className="text-xs">
                Eligible: {campaign.eligible_count} / {campaign.max_eligible_users} · Remaining: {campaign.remaining_slots}
              </Badge>
              <div className="flex items-center gap-2">
                <Switch
                  checked={Boolean(campaign.is_enabled)}
                  disabled={!canEdit}
                  onCheckedChange={(v) => setCampaign((p) => ({ ...p, is_enabled: v }))}
                />
                <span className="text-xs font-medium">{campaign.is_enabled ? 'Enabled' : 'Disabled'}</span>
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="space-y-1.5">
            <Label>Campaign Name</Label>
            <Input
              value={campaign.name || ''}
              disabled={!canEdit}
              onChange={(e) => setCampaign((p) => ({ ...p, name: e.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Max Eligible Users</Label>
            <Input
              type="number"
              min={1}
              value={campaign.max_eligible_users}
              disabled={!canEdit}
              onChange={(e) => setCampaign((p) => ({ ...p, max_eligible_users: e.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Lifetime Plan</Label>
            <Select value={campaign.plan_id || ''} disabled={!canEdit} onValueChange={(v) => setCampaign((p) => ({ ...p, plan_id: v }))}>
              <SelectTrigger><SelectValue placeholder="Choose plan" /></SelectTrigger>
              <SelectContent>
                {plans.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Start Date</Label>
            <Input
              type="date"
              value={campaign.start_date || ''}
              disabled={!canEdit}
              onChange={(e) => setCampaign((p) => ({ ...p, start_date: e.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label>End Date</Label>
            <div className="flex gap-2">
              <Input
                type="date"
                value={campaign.end_date || ''}
                disabled={!canEdit}
                onChange={(e) => setCampaign((p) => ({ ...p, end_date: e.target.value }))}
              />
              {canEdit && (
                <Button
                  type="button"
                  disabled={savingCampaign}
                  className="bg-[#6D28D9] hover:bg-[#5B21B6] text-white shrink-0"
                  onClick={saveCampaign}
                >
                  {savingCampaign ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><InfinityIcon className="h-5 w-5 text-protocall-premium-text" aria-hidden="true" /> Grant lifetime access</CardTitle>
          <CardDescription>The user keeps the chosen plan forever, with no renewal and no payment.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {picked ? (
            <div className="flex items-center justify-between rounded-md border px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{picked.name}</p>
                <p className="truncate text-xs text-muted-foreground">{picked.email}</p>
              </div>
              <Button type="button" variant="ghost" size="icon" aria-label="Clear selected user" onClick={() => setPicked(null)}><X className="h-4 w-4" /></Button>
            </div>
          ) : (
            <UserPicker id="lifetime-user-search" actionLabel="Select" searchFn={lifetimeAdminApi.searchUsers} onSelect={setPicked} disabled={!canEdit} />
          )}
          {picked?.is_lifetime && <p className="text-xs text-hold-muted-foreground">This user already has lifetime access; granting another plan replaces it.</p>}
          <div className="space-y-1">
            <Label htmlFor="lifetime-plan">Plan</Label>
            <Select value={planId} onValueChange={setPlanId} disabled={!canEdit}>
              <SelectTrigger id="lifetime-plan" className="md:w-72"><SelectValue placeholder="Choose a plan" /></SelectTrigger>
              <SelectContent>
                {plans.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="lifetime-reason">Reason (required, kept in the audit log)</Label>
            <Textarea id="lifetime-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="h-20" disabled={!canEdit} />
          </div>
          <Button onClick={() => setConfirmGrant(true)} disabled={!canGrant}>Grant lifetime access</Button>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-md">
        <CardHeader><CardTitle>Lifetime holders ({list.total})</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 md:flex-row">
            <Input aria-label="Search lifetime holders" placeholder="Search by name or email" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} className="flex-1" />
            <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
              <SelectTrigger className="w-full md:w-48" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="revoked">Revoked</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {error ? (
            <div role="alert" className="py-8 text-center">
              <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-sell-muted-foreground" aria-hidden="true" />
              <p className="font-medium">{error}</p>
              <Button variant="outline" className="mt-3" onClick={load}>Try again</Button>
            </div>
          ) : loading ? (
            <p className="flex items-center justify-center gap-2 py-8 text-subtle"><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> Loading lifetime holders…</p>
          ) : list.items.length === 0 ? (
            <p className="py-8 text-center text-muted-foreground">No {status} lifetime holders found.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead><TableHead>Plan</TableHead><TableHead>Source</TableHead>
                    <TableHead>Granted</TableHead><TableHead>{status === 'revoked' ? 'Revoked' : 'Granted by'}</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.items.map((row) => (
                    <TableRow key={`${row.user?.id}-${row.granted_at}`}>
                      <TableCell>
                        <p className="font-medium">{row.user?.name || '—'}</p>
                        <p className="text-xs text-muted-foreground">{row.user?.email}</p>
                      </TableCell>
                      <TableCell>{label(row.plan)}</TableCell>
                      <TableCell><Badge variant="outline">{row.source || 'admin'}</Badge></TableCell>
                      <TableCell>{formatDate(row.granted_at)}</TableCell>
                      <TableCell>{status === 'revoked' ? formatDate(row.revoked_at) : label(row.granted_by)}</TableCell>
                      <TableCell className="space-x-2 text-right">
                        <Button size="sm" variant="outline" onClick={() => setHistoryTarget(row.user)} aria-label={`History for ${row.user?.name || row.user?.email}`}>
                          <History className="mr-1 h-4 w-4" aria-hidden="true" /> History
                        </Button>
                        {status === 'active' && (
                          <Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setRevokeTarget(row)} aria-label={`Revoke lifetime for ${row.user?.name || row.user?.email}`}>
                            Revoke
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {pages > 1 && (
            <nav className="flex items-center justify-center gap-3" aria-label="Lifetime pages">
              <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1 || loading}>Previous</Button>
              <span className="text-sm text-subtle">Page {page} of {pages}</span>
              <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages || loading}>Next</Button>
            </nav>
          )}
        </CardContent>
      </Card>

      <ConfirmActionDialog
        open={confirmGrant}
        onClose={() => setConfirmGrant(false)}
        onConfirm={grant}
        title="Grant lifetime access?"
        description={`${picked?.name || picked?.email || 'This user'} will get the ${planName || ''} plan forever. This is recorded in the audit log.`}
        confirmLabel="Grant"
      />
      <ConfirmActionDialog
        open={!!revokeTarget}
        onClose={() => setRevokeTarget(null)}
        onConfirm={revoke}
        title="Revoke lifetime access?"
        description={`${revokeTarget?.user?.name || revokeTarget?.user?.email || 'This user'} will go back to the Free plan.`}
        reasonLabel="Reason (required)"
        reasonMinLength={3}
        confirmLabel="Revoke"
        destructive
      />
      <HistoryDialog target={historyTarget} onClose={() => setHistoryTarget(null)} />
    </div>
  );
}
