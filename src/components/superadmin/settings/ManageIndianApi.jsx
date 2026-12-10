import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Database, Loader2, RefreshCw } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { indianApiAdminApi, marketDataErrorMessage } from '@/lib/marketDataAdminApi';

const FEED_LABELS = {
  nse_most_active: 'NSE most active',
  bse_most_active: 'BSE most active',
  trending: 'Top gainers / losers',
  price_shockers: 'Price shockers',
  week52: '52-week highs / lows',
  ipo: 'IPOs',
  news: 'Market news',
};
const SCHEDULE = { close: 'Trading days 15:45 IST', daily: 'Daily 08:00 IST' };

const when = (iso) => (iso
  ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  : 'Never');

/** Super Admin view of the IndianAPI end-of-day fallback (used while Dhan is not active). */
export default function ManageIndianApi() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await indianApiAdminApi.status());
      setError(null);
    } catch (e) {
      setError(marketDataErrorMessage(e, 'Could not load the IndianAPI status.'));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const refresh = async () => {
    setBusy(true);
    try {
      const { results, status: next } = await indianApiAdminApi.refresh();
      setStatus(next);
      const failed = Object.entries(results || {}).filter(([, code]) => code !== 'ok');
      if (failed.length) toast.error(`Not refreshed: ${failed.map(([f, c]) => `${FEED_LABELS[f] || f} (${c.replace(/_/g, ' ')})`).join(', ')}`);
      else toast.success('All feeds refreshed.');
    } catch (e) {
      toast.error(marketDataErrorMessage(e, 'Refresh failed.'));
    } finally {
      setBusy(false);
    }
  };

  if (!status && !error) {
    return <div className="space-y-3" aria-busy="true" aria-label="Loading IndianAPI status"><Skeleton className="h-8 w-48" /><Skeleton className="h-40 w-full" /></div>;
  }
  if (!status) {
    return (
      <Alert variant="destructive" className="flex items-center justify-between gap-3">
        <span className="text-sm">{error}</span>
        <Button size="sm" variant="outline" onClick={load}>Retry</Button>
      </Alert>
    );
  }

  const left = Math.max(0, status.cap - status.used);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
          <Database className="h-5 w-5 text-premium" aria-hidden="true" /> IndianAPI end-of-day data
        </h3>
        {status.configured
          ? <Badge variant="outline" className="border-buy/30 bg-buy-muted text-buy-muted-foreground">Configured</Badge>
          : <Badge variant="outline" className="border-divider bg-surface-2 text-subtle">Not configured</Badge>}
      </div>

      <p className="text-sm text-subtle">
        Used for NSE/BSE dashboard lists while Dhan live data is not active. Prices are end-of-day snapshots, fetched on a
        schedule and never per visitor. Set <code>INDIANAPI_KEY</code> in the API environment to enable it.
      </p>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-surface-2 p-3">
          <dt className="text-xs font-medium uppercase tracking-wide text-subtle">Requests this month ({status.period})</dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">{status.used} / {status.cap}</dd>
          <dd className="text-xs text-subtle">{left} left · provider limit {status.provider_limit}</dd>
        </div>
      </dl>

      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-surface-2 text-left text-xs uppercase tracking-wide text-subtle">
            <tr><th className="p-3">Feed</th><th className="p-3">Schedule</th><th className="p-3">Last fetched</th><th className="p-3">Last error</th></tr>
          </thead>
          <tbody>
            {status.feeds.map((f) => (
              <tr key={f.feed} className="border-t border-border">
                <td className="p-3 font-medium text-foreground">{FEED_LABELS[f.feed] || f.feed}</td>
                <td className="p-3 text-subtle">{SCHEDULE[f.group] || f.group}</td>
                <td className="p-3">{when(f.fetched_at)}{f.fetched_at && f.stale ? <span className="ml-2 text-xs text-hold-muted-foreground">stale</span> : null}</td>
                <td className="p-3 text-subtle">{f.last_error ? f.last_error.replace(/_/g, ' ') : 'None'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" onClick={refresh} disabled={!status.configured || busy || left === 0}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />}
          Refresh all feeds now
        </Button>
        <span className="text-xs text-subtle">Uses up to {status.feeds.length} requests. Feeds fetched in the last 10 minutes are skipped.</span>
      </div>
    </div>
  );
}
