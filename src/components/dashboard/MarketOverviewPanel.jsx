import { useCallback, useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Card, CardContent } from "@/components/ui/card";
import { Activity, AlertCircle, Info, Loader2, MoreHorizontal } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { stockAPI } from "@/components/stocks/LiveStockAPI";
import {
  Tooltip as HintTooltip,
  TooltipContent as HintContent,
  TooltipProvider as HintProvider,
  TooltipTrigger as HintTrigger,
} from "@/components/ui/tooltip";

const EXCHANGES = ["NSE", "BSE"];

// Finnhub resolutions: 1, 5, 15, 30, 60, D, W, M — paired with a lookback window.
const RANGES = [
  { key: "1D", resolution: "5", seconds: 24 * 60 * 60 },
  { key: "1W", resolution: "30", seconds: 7 * 24 * 60 * 60 },
  { key: "1M", resolution: "D", seconds: 30 * 24 * 60 * 60 },
  { key: "1Y", resolution: "D", seconds: 365 * 24 * 60 * 60 },
  { key: "5Y", resolution: "W", seconds: 5 * 365 * 24 * 60 * 60 },
];

const formatTime = (ms, rangeKey) => {
  const d = new Date(ms);
  if (rangeKey === "1D") {
    return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
  }
  if (rangeKey === "5Y" || rangeKey === "1Y") {
    return d.toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
  }
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
};

function Sparkline({ positive }) {
  const stroke = positive ? "hsl(var(--buy))" : "hsl(var(--sell))";
  const d = positive
    ? "M0 16 L10 12 L20 14 L30 7 L40 9 L50 3"
    : "M0 4 L10 8 L20 6 L30 13 L40 11 L50 17";
  return (
    <svg width="52" height="20" viewBox="0 0 52 20" fill="none" aria-hidden="true" className="shrink-0">
      {/* #56E11B is 1.72:1 on white, so the positive line sits on a thin
          dark-green (#276B10) keyline to stay visible. */}
      {positive && (
        <path d={d} stroke="hsl(var(--positive-foreground))" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      )}
      <path d={d} stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function MarketOverviewPanel({ indices = [], error = null, meta = null, mostActive = null }) {
  // End-of-day fallback (IndianAPI, meta.delayed): no index quotes or intraday candles, so the
  // panel shows the latest stored most-active stocks of the selected exchange instead.
  const endOfDay = Boolean(meta?.delayed) && indices.length === 0;
  const asOf = meta?.snapshot_at
    ? new Date(meta.snapshot_at).toLocaleString("en-IN", {
        day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata",
      })
    : null;
  const [exchange, setExchange] = useState("NSE");
  const [rangeKey, setRangeKey] = useState("1D");
  const [series, setSeries] = useState([]);
  const [status, setStatus] = useState("loading"); // loading | ready | empty | error
  const [chartError, setChartError] = useState(null);

  const range = useMemo(() => RANGES.find(r => r.key === rangeKey) || RANGES[0], [rangeKey]);

  const eodList = useMemo(
    () => (mostActive?.[exchange] || []).filter((q) => q && q.symbol && Number(q.current_price) > 0),
    [mostActive, exchange],
  );
  const eodTiles = useMemo(() => {
    if (!eodList.length) return [];
    const pct = (q) => Number(q.change_percent) || 0;
    const pick = (better) => eodList.reduce((a, b) => (better(b, a) ? b : a));
    return [
      { label: "Most traded", q: pick((b, a) => (Number(b.volume) || 0) > (Number(a.volume) || 0)) },
      { label: "Top gainer", q: pick((b, a) => pct(b) > pct(a)) },
      { label: "Top loser", q: pick((b, a) => pct(b) < pct(a)) },
    ];
  }, [eodList]);
  const eodBars = eodList.slice(0, 8).map((q) => ({
    name: String(q.symbol).replace(/\.(NS|BO)$/, ""),
    value: Number(q.change_percent) || 0,
    price: Number(q.current_price),
  }));

  // The chart tracks the first index tile; falls back to a broad-market proxy.
  const chartSymbol = indices[0]?.symbol || "SPY";
  const chartLabel = indices[0]?.label || indices[0]?.name || chartSymbol;

  const loadCandles = useCallback(async () => {
    setStatus("loading");
    setChartError(null);
    try {
      // 1D uses the server's default window (the latest trading session, so a
      // weekend still shows Friday); longer ranges send an explicit from/to.
      const data = await stockAPI.getCandles(
        chartSymbol,
        range.resolution,
        range.key === "1D" ? undefined : range.seconds
      );
      const points = (data || [])
        .filter(p => p.close != null)
        .map(p => ({ t: p.time, value: p.close }));
      setSeries(points);
      setStatus(points.length ? "ready" : "empty");
    } catch (e) {
      setChartError(
        e?.response?.data?.error || "Chart data is unavailable for this symbol."
      );
      setStatus("error");
    }
  }, [chartSymbol, range.resolution, range.key, range.seconds]);

  useEffect(() => { if (!endOfDay) loadCandles(); }, [loadCandles, endOfDay]);

  return (
    <Card className="h-full overflow-hidden border border-border bg-card shadow-sm">
      <CardContent className="p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-premium-muted">
              <Activity className="h-4 w-4 text-premium" />
            </span>
            Market Overview
            {endOfDay && (
              <HintProvider delayDuration={100}>
                <HintTooltip>
                  <HintTrigger asChild>
                    <button
                      type="button"
                      aria-label={`Prices as of ${asOf || "the last market close"}`}
                      className="rounded-full text-muted-foreground hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Info className="h-4 w-4" />
                    </button>
                  </HintTrigger>
                  <HintContent side="bottom" className="max-w-xs">
                    Prices as of {asOf || "the last market close"} IST (end of day). Live prices and index charts appear when the live market feed is connected.
                  </HintContent>
                </HintTooltip>
              </HintProvider>
            )}
            {!endOfDay && status === "loading" && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
            )}
          </h2>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-full border border-border bg-card p-0.5 shadow-sm">
              {EXCHANGES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setExchange(ex)}
                  aria-pressed={exchange === ex}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                    exchange === ex
                      ? "bg-premium text-premium-foreground shadow-sm"
                      : "text-subtle hover:bg-premium-muted hover:text-premium-muted-foreground"
                  }`}
                >
                  {ex}
                </button>
              ))}
            </div>

            {!endOfDay && <div className="flex items-center gap-1 rounded-full border border-border bg-card p-0.5 shadow-sm">
              {RANGES.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => setRangeKey(r.key)}
                  aria-pressed={rangeKey === r.key}
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${
                    rangeKey === r.key
                      ? "bg-premium text-premium-foreground shadow-sm"
                      : "text-subtle hover:bg-premium-muted hover:text-premium-muted-foreground"
                  }`}
                >
                  {r.key}
                </button>
              ))}
            </div>}

            <button
              type="button"
              aria-label="More options"
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-premium-muted hover:text-premium-muted-foreground"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[1fr_15rem]">
          {/* Chart */}
          <div className="h-[230px] min-w-0">
            {endOfDay && eodBars.length === 0 && (
              <div className="flex h-full items-center justify-center rounded-lg border border-divider bg-card px-4 text-center">
                <p className="text-sm text-muted-foreground">No {exchange} data yet.</p>
              </div>
            )}

            {endOfDay && eodBars.length > 0 && (
              <figure className="flex h-full flex-col" aria-label={`${exchange} most active stocks, change on the day`}>
                <figcaption className="mb-1 text-xs font-medium text-subtle">{exchange} most active · % change</figcaption>
                <div className="min-h-0 flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={eodBars} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }}>
                      <CartesianGrid stroke="hsl(var(--chart-grid))" strokeDasharray="3 3" horizontal={false} />
                      <XAxis
                        type="number"
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                        tickFormatter={(v) => `${v}%`}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={92}
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 11, fill: "hsl(var(--foreground))" }}
                      />
                      <Tooltip
                        cursor={{ fill: "hsl(var(--premium-muted))", opacity: 0.4 }}
                        contentStyle={{
                          background: "hsl(var(--popover))",
                          border: "1px solid hsl(var(--border))",
                          borderRadius: "0.6rem",
                          fontSize: "12px",
                          color: "hsl(var(--foreground))",
                        }}
                        formatter={(v, _n, item) => [
                          `${Number(v).toFixed(2)}% · ₹${Number(item?.payload?.price || 0).toLocaleString("en-IN")}`,
                          "Change",
                        ]}
                      />
                      <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={14}>
                        {eodBars.map((b) => (
                          <Cell key={b.name} fill={b.value >= 0 ? "hsl(var(--buy))" : "hsl(var(--sell))"} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </figure>
            )}

            {!endOfDay && status === "loading" && (
              <div className="flex h-full items-center justify-center rounded-lg border border-divider bg-card">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            )}

            {!endOfDay && status === "error" && (
              <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg border border-divider bg-card px-4 text-center">
                <AlertCircle className="h-5 w-5 text-sell-muted-foreground" />
                <p className="text-sm text-sell-muted-foreground">{chartError}</p>
                <button
                  type="button"
                  onClick={loadCandles}
                  className="mt-1 rounded-md bg-premium px-3 py-1 text-xs font-semibold text-premium-foreground"
                >
                  Retry
                </button>
              </div>
            )}

            {!endOfDay && status === "empty" && (
              <div className="flex h-full items-center justify-center rounded-lg border border-divider bg-card px-4 text-center">
                <p className="text-sm text-muted-foreground">
                  No chart data for {chartSymbol} over {rangeKey}.
                </p>
              </div>
            )}

            {!endOfDay && status === "ready" && (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                  <defs>
                    <linearGradient id="marketFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="hsl(var(--chart-1))" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="hsl(var(--chart-1))" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="hsl(var(--chart-grid))" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="t"
                    tickFormatter={(t) => formatTime(t, rangeKey)}
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    interval="preserveStartEnd"
                    minTickGap={28}
                  />
                  <YAxis
                    domain={["dataMin - 1", "dataMax + 1"]}
                    tickLine={false}
                    axisLine={false}
                    width={60}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickFormatter={(v) => Number(v).toLocaleString("en-IN")}
                  />
                  <Tooltip
                    cursor={{ stroke: "hsl(var(--chart-1))", strokeWidth: 1, strokeDasharray: "3 3" }}
                    contentStyle={{
                      background: "hsl(var(--popover))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: "0.6rem",
                      fontSize: "12px",
                      color: "hsl(var(--foreground))",
                    }}
                    labelFormatter={(t) => formatTime(t, rangeKey)}
                    formatter={(v) => [Number(v).toLocaleString("en-IN"), chartLabel]}
                  />
                  <Area
                    type="monotone"
                    dataKey="value"
                    stroke="hsl(var(--chart-1))"
                    strokeWidth={2}
                    fill="url(#marketFill)"
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 0 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Index tiles */}
          <div className="flex flex-col divide-y divide-divider overflow-hidden rounded-xl border border-divider bg-card">
            {error ? (
              <div className="flex items-start gap-2 p-3 text-xs text-sell-muted-foreground">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : endOfDay ? (
              eodTiles.length === 0 ? (
                <p className="p-3 text-xs text-muted-foreground">No {exchange} data yet.</p>
              ) : (
                eodTiles.map(({ label, q }) => {
                  const pct = Number(q.change_percent) || 0;
                  const positive = pct >= 0;
                  return (
                    <div key={label} className="flex flex-1 flex-col justify-center px-3.5 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-subtle">{label}</p>
                      <p className="truncate text-sm font-semibold text-foreground" title={q.name}>{q.symbol}</p>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-base font-bold tabular-nums text-foreground">
                          ₹{Number(q.current_price).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                        <span className={`text-xs font-semibold tabular-nums ${positive ? "text-positive" : "text-sell-muted-foreground"}`}>
                          {positive ? "▲ +" : "▼ "}{pct.toFixed(2)}%
                        </span>
                      </div>
                    </div>
                  );
                })
              )
            ) : indices.length === 0 ? (
              Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="flex-1 p-3">
                  <div className="h-3 w-20 animate-pulse rounded bg-border" />
                  <div className="mt-2 h-5 w-24 animate-pulse rounded bg-border" />
                </div>
              ))
            ) : (
              indices.map((idx) => {
                const positive = Number(idx.change_percent) >= 0;
                return (
                  <div
                    key={idx.symbol}
                    className="flex flex-1 flex-col justify-center px-3.5 py-3 transition-colors hover:bg-premium-muted/40"
                  >
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-subtle">
                      {idx.label || idx.symbol}
                    </p>
                    <div className="mt-0.5 flex items-end justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-lg font-bold leading-tight tabular-nums text-foreground">
                          {Number(idx.current_price || 0).toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </p>
                        <p
                          className={`text-xs font-semibold tabular-nums ${
                            positive ? "text-positive" : "text-sell-muted-foreground"
                          }`}
                        >
                          {positive ? "▲" : "▼"} {positive ? "+" : ""}
                          {Number(idx.change_percent || 0).toFixed(2)}%
                        </p>
                      </div>
                      <Sparkline positive={positive} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

MarketOverviewPanel.propTypes = {
  indices: PropTypes.arrayOf(PropTypes.object),
  error: PropTypes.string,
  meta: PropTypes.shape({ delayed: PropTypes.bool, snapshot_at: PropTypes.string }),
  mostActive: PropTypes.shape({ NSE: PropTypes.arrayOf(PropTypes.object), BSE: PropTypes.arrayOf(PropTypes.object) }),
};
