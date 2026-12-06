import { useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ClipboardCheck, FileText, Flag, MessageSquare, ThumbsUp, UserCheck, Users } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { compact } from '@/components/forum/forumFormat';
import { useAdminStats } from './forumAdminData';
import { AdminError, SELECT_CLASS, TableSkeleton } from './AdminBits';

const RANGES = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
];

const SERIES = [
  { key: 'posts', label: 'Posts', color: 'hsl(var(--chart-1))', dash: undefined },
  { key: 'comments', label: 'Comments', color: 'hsl(var(--chart-2))', dash: '6 3' },
  { key: 'votes', label: 'Votes', color: 'hsl(var(--chart-5))', dash: '2 3' },
  { key: 'new_members', label: 'New members', color: 'hsl(var(--chart-4))', dash: '10 3 2 3' },
];

/** Merges the four per-day series into one row per date. */
function mergeDaily(daily = {}) {
  const rows = new Map();
  for (const s of SERIES) {
    for (const d of daily[s.key] || []) {
      const row = rows.get(d.date) || { date: d.date, posts: 0, comments: 0, votes: 0, new_members: 0 };
      row[s.key] = d.count || 0;
      rows.set(d.date, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function Tile({ label, value, icon: Icon, to, onOpen, tone }) {
  const body = (
    <>
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{label}</span><Icon className="h-4 w-4" aria-hidden="true" />
      </div>
      <p className={`mt-2 text-2xl font-bold ${tone === 'caution' ? 'text-hold-muted-foreground' : 'text-foreground'}`}>{compact(value)}</p>
    </>
  );
  const cls = 'block rounded-xl border border-border bg-card p-4 text-left shadow-sm';
  if (onOpen) {
    return <button type="button" onClick={onOpen} className={`${cls} w-full hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`} aria-label={`${label}: ${value}. Open`}>{body}</button>;
  }
  return to ? <Link to={to} className={cls}>{body}</Link> : <div className={cls}>{body}</div>;
}
Tile.propTypes = { label: PropTypes.string.isRequired, value: PropTypes.number, icon: PropTypes.elementType.isRequired, to: PropTypes.string, onOpen: PropTypes.func, tone: PropTypes.string };

function TopTable({ caption, head, rows }) {
  return (
    <Card className="shadow-sm">
      <CardHeader className="pb-2"><CardTitle className="text-base">{caption}</CardTitle></CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing to show for this period.</p>
        ) : (
          <Table>
            <TableHeader><TableRow>{head.map((h, i) => <TableHead key={h} className={i > 0 ? 'text-right' : ''}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.key}>
                  <TableCell className="max-w-[14rem] truncate">{r.title}</TableCell>
                  {r.values.map((v, i) => <TableCell key={head[i + 1]} className="text-right">{compact(v)}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
TopTable.propTypes = { caption: PropTypes.string.isRequired, head: PropTypes.array.isRequired, rows: PropTypes.array.isRequired };

export default function ForumOverview({ onNavigate }) {
  const [range, setRange] = useState('30d');
  const query = useAdminStats(range);
  const data = query.data;
  const chartData = useMemo(() => mergeDaily(data?.daily), [data]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Forum activity</h2>
        <select aria-label="Date range" className={SELECT_CLASS} value={range} onChange={(e) => setRange(e.target.value)}>
          {RANGES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </div>

      {query.isPending && <TableSkeleton rows={4} label="Loading forum statistics" />}
      {query.isError && <AdminError error={query.error} onRetry={() => query.refetch()} />}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" role="list" aria-label="Forum totals">
            <div role="listitem"><Tile label="Posts" value={data.totals?.posts} icon={FileText} /></div>
            <div role="listitem"><Tile label="Comments" value={data.totals?.comments} icon={MessageSquare} /></div>
            <div role="listitem"><Tile label="Votes" value={data.totals?.votes} icon={ThumbsUp} /></div>
            <div role="listitem"><Tile label="Members" value={data.totals?.members} icon={UserCheck} /></div>
            <div role="listitem"><Tile label="Communities" value={data.totals?.communities} icon={Users} /></div>
            <div role="listitem"><Tile label="Pending approvals" value={data.pending?.posts} icon={ClipboardCheck} tone={data.pending?.posts ? 'caution' : undefined} onOpen={() => onNavigate?.('approvals')} /></div>
            <div role="listitem"><Tile label="Open reports" value={data.pending?.reports} icon={Flag} tone={data.pending?.reports ? 'caution' : undefined} onOpen={() => onNavigate?.('reports')} /></div>
          </div>

          <Card className="shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">Daily activity</CardTitle>
              <CardDescription>New posts, comments, votes and members per day.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {chartData.length === 0 ? (
                <p className="text-sm text-muted-foreground">No activity recorded for this period.</p>
              ) : (
                <>
                  <div role="img" aria-label={`Daily forum activity over ${chartData.length} days: ${SERIES.map((s) => `${chartData.reduce((n, r) => n + r[s.key], 0)} ${s.label.toLowerCase()}`).join(', ')}`} className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={chartData} margin={{ left: 0, right: 16, top: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--chart-grid))" />
                        <XAxis dataKey="date" tickFormatter={(d) => d.slice(5)} minTickGap={24} />
                        <YAxis allowDecimals={false} width={40} />
                        <Tooltip />
                        <Legend />
                        {SERIES.map((s) => (
                          <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeDasharray={s.dash} strokeWidth={2} dot={false} />
                        ))}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                  <details className="text-sm">
                    <summary className="cursor-pointer text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">View the data as a table</summary>
                    <div className="mt-2 max-h-64 overflow-auto">
                      <Table>
                        <TableHeader><TableRow><TableHead>Date</TableHead>{SERIES.map((s) => <TableHead key={s.key} className="text-right">{s.label}</TableHead>)}</TableRow></TableHeader>
                        <TableBody>
                          {chartData.map((r) => (
                            <TableRow key={r.date}><TableCell>{r.date}</TableCell>{SERIES.map((s) => <TableCell key={s.key} className="text-right">{r[s.key]}</TableCell>)}</TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </details>
                </>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-3">
            <TopTable caption="Top communities" head={['Community', 'Posts', 'Members']}
              rows={(data.top?.communities || []).map((c) => ({ key: c.id || c.slug, title: c.name, values: [c.post_count, c.member_count] }))} />
            <TopTable caption="Top posts" head={['Post', 'Score', 'Comments']}
              rows={(data.top?.posts || []).map((p) => ({ key: p.id || p.slug, title: p.title, values: [p.score, p.comment_count] }))} />
            <TopTable caption="Top stocks" head={['Stock', 'Posts']}
              rows={(data.top?.stocks || []).map((s) => ({ key: s.symbol, title: s.name ? `${s.symbol} - ${s.name}` : s.symbol, values: [s.post_count] }))} />
          </div>
        </>
      )}
    </div>
  );
}
ForumOverview.propTypes = { onNavigate: PropTypes.func };
