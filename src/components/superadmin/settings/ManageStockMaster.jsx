import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import PropTypes from 'prop-types';
import { AlertTriangle, Loader2, Pencil, RefreshCw, Save, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { stockMasterApi } from '@/lib/apiClient';

const ISIN_PATTERN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const editSchema = z.object({
  sector: z.string().trim().max(100, 'Sector is too long'),
  industry: z.string().trim().max(100, 'Industry is too long'),
  isin: z.string().trim().toUpperCase().refine((v) => v === '' || ISIN_PATTERN.test(v), 'ISIN must be 12 characters, e.g. INE002A01018'),
});

const errorText = (e, fallback) => e?.response?.data?.error || fallback;
const when = (v) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString() : 'Never';
};
const redisText = (r) => {
  if (r === true) return 'Connected';
  if (r === false || r == null) return 'Unavailable (using database)';
  const v = typeof r === 'object' ? (r.state || r.status) : String(r);
  return /^(up|ok|ready|connected|true)$/i.test(v) ? 'Connected' : `Unavailable (using database)`;
};

function StatusCard({ status, onSync, syncing }) {
  const last = status.last_sync;
  const lastAt = last && typeof last === 'object' ? (last.finished_at || last.completed_at || last.at || last.started_at) : last;
  const lastResult = last && typeof last === 'object' ? (last.status || last.result || (last.error ? 'failed' : null)) : null;
  const facts = [
    ['Total', status.total], ['Active', status.active], ['Inactive', status.inactive],
    ['NSE', status.nse], ['BSE', status.bse], ['Indices', status.indices],
  ];
  return (
    <section aria-label="Stock master status" className="space-y-4 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-foreground">Master list status</h3>
          <p className="text-sm text-subtle">
            Last sync: {when(lastAt)}{lastResult ? ` (${lastResult})` : ''} · Redis: {redisText(status.redis)}
          </p>
          {last?.error && <p className="text-sm text-sell-muted-foreground">{String(last.error)}</p>}
        </div>
        <Button onClick={onSync} disabled={syncing || status.running}>
          {syncing || status.running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />}
          {status.running ? 'Sync running…' : 'Sync now'}
        </Button>
      </div>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-6">
        {facts.map(([k, v]) => (
          <div key={k} className="rounded-lg border border-border bg-surface-2 p-3">
            <dt className="text-xs font-medium uppercase tracking-wide text-subtle">{k}</dt>
            <dd className="mt-1 text-sm font-semibold text-foreground">{v ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function EditableRow({ stock, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ sector: '', industry: '', isin: '' });
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const start = () => {
    setForm({ sector: stock.sector || '', industry: stock.industry || '', isin: stock.isin || '' });
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    const parsed = editSchema.safeParse(form);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    // Blank fields are left alone: the server never overwrites with blanks.
    const patch = Object.fromEntries(Object.entries(parsed.data).filter(([k, v]) => v !== '' && v !== (stock[k] || '')));
    if (Object.keys(patch).length === 0) { setEditing(false); return; }
    setSaving(true);
    try {
      const updated = await stockMasterApi.update(stock.symbol, patch);
      toast.success(`${stock.symbol} updated.`);
      onSaved({ ...stock, ...patch, ...(updated || {}) });
      setEditing(false);
    } catch (e) {
      setError(errorText(e, 'Could not save this stock.'));
    } finally {
      setSaving(false);
    }
  };

  const field = (key, label, extra = {}) => (
    <Input aria-label={`${label} for ${stock.symbol}`} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className="h-8" {...extra} />
  );

  return (
    <TableRow>
      <TableCell>
        <p className="font-medium">{stock.symbol}</p>
        <p className="text-xs text-muted-foreground">{stock.name}</p>
      </TableCell>
      <TableCell><Badge variant="outline">{stock.exchange}</Badge></TableCell>
      {editing ? (
        <>
          <TableCell>{field('sector', 'Sector')}</TableCell>
          <TableCell>{field('industry', 'Industry')}</TableCell>
          <TableCell>
            {field('isin', 'ISIN', { maxLength: 12, placeholder: 'INE002A01018' })}
            {error && <p role="alert" className="mt-1 text-xs text-sell-muted-foreground">{error}</p>}
          </TableCell>
          <TableCell className="space-x-1 text-right">
            <Button size="icon" variant="ghost" aria-label={`Save ${stock.symbol}`} onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
            </Button>
            <Button size="icon" variant="ghost" aria-label={`Cancel editing ${stock.symbol}`} onClick={() => setEditing(false)} disabled={saving}><X className="h-4 w-4" aria-hidden="true" /></Button>
          </TableCell>
        </>
      ) : (
        <>
          <TableCell>{stock.sector || '—'}</TableCell>
          <TableCell>{stock.industry || '—'}</TableCell>
          <TableCell className="font-mono text-xs">{stock.isin || '—'}</TableCell>
          <TableCell className="text-right">
            <Button size="icon" variant="ghost" aria-label={`Edit ${stock.symbol}`} onClick={start}><Pencil className="h-4 w-4" aria-hidden="true" /></Button>
          </TableCell>
        </>
      )}
    </TableRow>
  );
}

StatusCard.propTypes = { status: PropTypes.object.isRequired, onSync: PropTypes.func.isRequired, syncing: PropTypes.bool };
EditableRow.propTypes = { stock: PropTypes.object.isRequired, onSaved: PropTypes.func.isRequired };

export default function ManageStockMaster() {
  const [status, setStatus] = useState(null);
  const [statusState, setStatusState] = useState('loading'); // loading | ready | error
  const [syncing, setSyncing] = useState(false);
  const [term, setTerm] = useState('');
  const [rows, setRows] = useState([]);
  const [searchState, setSearchState] = useState('idle'); // idle | loading | ready | error

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await stockMasterApi.status());
      setStatusState('ready');
    } catch {
      setStatusState('error');
    }
  }, []);
  useEffect(() => { loadStatus(); }, [loadStatus]);

  useEffect(() => {
    const q = term.trim();
    if (q.length < 2) { setRows([]); setSearchState('idle'); return undefined; }
    let cancelled = false;
    setSearchState('loading');
    const t = setTimeout(async () => {
      try {
        const data = await stockMasterApi.search({ q, limit: 20 });
        if (!cancelled) { setRows(Array.isArray(data?.items) ? data.items : []); setSearchState('ready'); }
      } catch {
        if (!cancelled) setSearchState('error');
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [term]);

  const sync = async () => {
    setSyncing(true);
    try {
      await stockMasterApi.sync();
      toast.success('Sync started. Status refreshes shortly.');
      setStatus((s) => ({ ...s, running: true }));
      setTimeout(loadStatus, 5000);
    } catch (e) {
      if (e?.response?.status === 409 || e?.response?.data?.code === 'SYNC_RUNNING') {
        toast.info('A sync is already running.');
        setStatus((s) => ({ ...s, running: true }));
      } else {
        toast.error(errorText(e, 'Could not start the sync.'));
      }
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      {statusState === 'loading' && <p className="flex items-center gap-2 text-subtle"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading stock master status…</p>}
      {statusState === 'error' && (
        <div role="alert" className="flex items-center gap-3 rounded-lg bg-sell-muted p-4 text-sell-muted-foreground">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" /> The stock master status could not be loaded.
          <Button size="sm" variant="outline" onClick={loadStatus}>Try again</Button>
        </div>
      )}
      {statusState === 'ready' && status && <StatusCard status={status} onSync={sync} syncing={syncing} />}

      <section aria-label="Search stock master" className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="stock-master-search">Find a stock to correct</Label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input id="stock-master-search" className="pl-10" placeholder="Symbol or company (2+ characters)" value={term} onChange={(e) => setTerm(e.target.value)} />
          </div>
        </div>
        {searchState === 'loading' && <p className="flex items-center gap-2 text-sm text-subtle"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Searching…</p>}
        {searchState === 'error' && <p role="alert" className="text-sm text-sell-muted-foreground">Search failed. Try again.</p>}
        {searchState === 'ready' && rows.length === 0 && <p className="text-sm text-muted-foreground">No stocks match “{term.trim()}”.</p>}
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Stock</TableHead><TableHead>Exchange</TableHead><TableHead>Sector</TableHead>
                  <TableHead>Industry</TableHead><TableHead>ISIN</TableHead><TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((s) => (
                  <EditableRow key={s.symbol} stock={s} onSaved={(next) => setRows((r) => r.map((x) => (x.symbol === next.symbol ? next : x)))} />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}
