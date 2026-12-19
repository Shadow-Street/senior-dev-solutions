import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  TrendingUp,
  Zap,
  Volume2,
  ArrowUpDown,
  Clock,
  RefreshCw,
  Search,
  CheckCircle2,
} from "lucide-react";
import apiClient from "@/lib/apiClient";

function formatVolume(vol) {
  const n = Number(vol || 0);
  if (n >= 1e7) return `${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `${(n / 1e5).toFixed(2)} L`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

function formatTimestamp(ts) {
  if (!ts) return "No timestamp";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "No timestamp";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function BreakoutStocks() {
  const [items, setItems] = useState([]);
  const [meta, setMeta] = useState({ source: "", is_live: false, data_timestamp: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [exchange, setExchange] = useState("all");
  const [signal, setSignal] = useState("all");
  const [volumeOnly, setVolumeOnly] = useState(false);
  const [sortBy, setSortBy] = useState("change_percent");
  const [sortOrder, setSortOrder] = useState("desc");
  const [search, setSearch] = useState("");

  const fetchBreakouts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await apiClient.get("/stocks/breakouts", {
        params: {
          exchange,
          signal,
          volumeConfirmed: volumeOnly ? "true" : undefined,
          search: search.trim() || undefined,
          sortBy,
          sortOrder,
          limit: 12,
        },
      });
      setItems(Array.isArray(data?.items) ? data.items : []);
      setMeta({
        source: data?.source || "database",
        is_live: Boolean(data?.is_live),
        data_timestamp: data?.data_timestamp || null,
      });
    } catch (err) {
      setError(err?.response?.data?.error || "Unable to load breakout signals");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [exchange, signal, volumeOnly, sortBy, sortOrder, search]);

  useEffect(() => {
    const timer = setTimeout(fetchBreakouts, search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [fetchBreakouts, search]);

  const toggleSortOrder = () => {
    setSortOrder((prev) => (prev === "desc" ? "asc" : "desc"));
  };

  return (
    <Card className="bg-surface-1 border border-border rounded-xl shadow-sm">
      <CardHeader className="pb-3 border-b border-border/60">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-[#6D28D9]/15 text-[#6D28D9]">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-lg font-bold text-ink flex items-center gap-2">
                Breakout Stocks
                {meta.is_live ? (
                  <Badge className="bg-emerald-500/15 text-emerald-500 border-emerald-500/30 text-[11px]">
                    LIVE
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-[11px]">
                    SNAPSHOT
                  </Badge>
                )}
              </CardTitle>
              <p className="text-xs text-subtle flex items-center gap-1.5 mt-0.5">
                <Clock className="w-3.5 h-3.5" />
                <span>
                  Updated: {formatTimestamp(meta.data_timestamp)}
                  {meta.source ? ` · Source: ${meta.source.replace("_", " ")}` : ""}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-44">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter symbol..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <Select value={exchange} onValueChange={setExchange}>
              <SelectTrigger className="h-8 w-24 text-xs">
                <SelectValue placeholder="Exchange" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Exch</SelectItem>
                <SelectItem value="NSE">NSE</SelectItem>
                <SelectItem value="BSE">BSE</SelectItem>
              </SelectContent>
            </Select>

            <Select value={signal} onValueChange={setSignal}>
              <SelectTrigger className="h-8 w-36 text-xs">
                <SelectValue placeholder="Signal" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Signals</SelectItem>
                <SelectItem value="52w_high">52W High</SelectItem>
                <SelectItem value="resistance">Resistance</SelectItem>
                <SelectItem value="momentum_breakout">Momentum</SelectItem>
              </SelectContent>
            </Select>

            <Button
              type="button"
              variant={volumeOnly ? "default" : "outline"}
              size="sm"
              className={volumeOnly ? "h-8 text-xs bg-[#6D28D9] hover:bg-[#5B21B6] text-white" : "h-8 text-xs"}
              onClick={() => setVolumeOnly((v) => !v)}
            >
              <Volume2 className="w-3.5 h-3.5 mr-1" />
              Vol Confirmed
            </Button>

            <Select value={sortBy} onValueChange={setSortBy}>
              <SelectTrigger className="h-8 w-32 text-xs">
                <SelectValue placeholder="Sort by" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="change_percent">% Change</SelectItem>
                <SelectItem value="volume">Volume</SelectItem>
                <SelectItem value="current_price">Price</SelectItem>
                <SelectItem value="volume_ratio">Vol Ratio</SelectItem>
              </SelectContent>
            </Select>

            <Button type="button" variant="outline" size="icon" className="h-8 w-8" onClick={toggleSortOrder} title="Toggle sort order">
              <ArrowUpDown className="w-3.5 h-3.5" />
            </Button>

            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={fetchBreakouts} title="Refresh breakouts">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-4">
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {[1, 2, 3].map((k) => (
              <div key={k} className="h-28 rounded-lg bg-surface-2 animate-pulse" />
            ))}
          </div>
        ) : error ? (
          <div className="text-center py-8 text-sm text-destructive">{error}</div>
        ) : items.length === 0 ? (
          <div className="text-center py-8 text-sm text-subtle">
            No active breakout signals match the current market snapshot and filters.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {items.map((stock) => (
              <div
                key={stock.symbol}
                className="p-3.5 rounded-lg border border-border/70 bg-surface-2/50 hover:border-[#6D28D9]/50 transition-colors flex flex-col justify-between gap-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-sm text-ink truncate">{stock.symbol}</span>
                      <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                        {stock.exchange}
                      </Badge>
                    </div>
                    <p className="text-xs text-subtle truncate mt-0.5">{stock.name}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-bold text-sm text-ink">
                      ₹{Number(stock.current_price).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </p>
                    <p className="text-xs font-semibold text-emerald-500 flex items-center justify-end gap-0.5">
                      <TrendingUp className="w-3 h-3" />
                      +{Number(stock.change_percent).toFixed(2)}%
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-subtle pt-1 border-t border-border/40">
                  <div className="flex items-center gap-1.5">
                    <Badge
                      className={
                        stock.volume_confirmed
                          ? "bg-[#6D28D9]/15 text-[#6D28D9] border-[#6D28D9]/30 text-[10px]"
                          : "bg-amber-500/15 text-amber-500 border-amber-500/30 text-[10px]"
                      }
                    >
                      {stock.breakout_status}
                    </Badge>
                    {stock.volume_confirmed && (
                      <span className="inline-flex items-center gap-0.5 text-emerald-500 font-medium" title="Volume confirmed">
                        <CheckCircle2 className="w-3 h-3" />
                        Vol
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {stock.resistance_level && (
                      <span>Res: ₹{Number(stock.resistance_level).toLocaleString("en-IN")}</span>
                    )}
                    <span>Vol: {formatVolume(stock.volume)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
