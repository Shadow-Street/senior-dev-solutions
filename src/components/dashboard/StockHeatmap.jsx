
import PropTypes from "prop-types";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Activity } from "lucide-react";
import { getPollTally } from "@/lib/pollVotes";

/** Buy share per stock from stock polls with a "Buy" option and votes, most-voted first. */
function heatmapFromPolls(polls) {
  const bySymbol = new Map();
  for (const p of polls) {
    if (!p || !p.stock_symbol) continue;
    const { options, total } = getPollTally(p);
    const buyOption = options.find((o) => String(o.label).trim().toLowerCase() === 'buy');
    if (!buyOption || !total) continue;
    const symbol = String(p.stock_symbol).toUpperCase();
    const s = bySymbol.get(symbol) || { symbol, buy: 0, total_votes: 0 };
    s.buy += buyOption.count;
    s.total_votes += total;
    bySymbol.set(symbol, s);
  }
  return [...bySymbol.values()]
    .sort((a, b) => b.total_votes - a.total_votes)
    .slice(0, 20)
    .map(({ symbol, buy, total_votes }) => ({ symbol, total_votes, buy_percentage: Math.round((buy / total_votes) * 100) }));
}

export default function StockHeatmap({ polls }) {
  if (!Array.isArray(polls)) return null; // still loading
  const heatmapData = heatmapFromPolls(polls).map(stock => ({
    ...stock,
    color: stock.buy_percentage >= 80 ? 'bg-buy' :
           stock.buy_percentage >= 60 ? 'bg-buy/70' :
           stock.buy_percentage >= 40 ? 'bg-hold' :
           stock.buy_percentage >= 20 ? 'bg-sell/70' : 'bg-protocall-sell-text',
    textColor: stock.buy_percentage >= 20 ? 'text-protocall-ink' : 'text-white'
  }));

  return (
    // overflow-x-clip: the hover tooltips sit below the grid (y stays
    // visible) but must not widen the page sideways on phones.
    <Card className="shadow-sm border border-border bg-card overflow-x-clip">
      <CardHeader className="border-b border-divider bg-card pb-4">
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Activity className="w-5 h-5 text-positive" />
          Community Buy Recommendations Heatmap
        </CardTitle>
        <p className="text-sm text-subtle">Share of Buy votes in community stock polls • Darker = stronger buy signal</p>
      </CardHeader>
      <CardContent className="p-0 overflow-visible">
        {heatmapData.length === 0 && (
          <p className="px-6 py-8 text-center text-sm text-subtle">
            No votes yet. The heatmap fills in as members vote in Buy / Sell / Hold stock polls.
          </p>
        )}
        {/* Compact Heatmap Grid - No gaps */}
        <div className="grid grid-cols-5 md:grid-cols-10 relative">
          {heatmapData.map(stock => (
            <div
              key={stock.symbol}
              className={`${stock.color} ${stock.textColor} relative group cursor-pointer transition-all duration-300 hover:z-[100] hover:scale-110 hover:shadow-2xl`}
              style={{ aspectRatio: '1/1' }}
              title={`${stock.symbol} - ${stock.buy_percentage}% buy votes`}
            >
              {/* Compact Content */}
              <div className="absolute inset-0 p-1.5 flex flex-col items-center justify-center">
                <div className="text-[9px] font-bold tracking-tight leading-tight text-center opacity-90 group-hover:opacity-100">
                  {stock.symbol}
                </div>
                <div className="text-[10px] font-extrabold mt-0.5 group-hover:text-shadow">
                  {stock.buy_percentage}%
                </div>
              </div>

              {/* Hover Tooltip - Now positioned below */}
              <div className="absolute left-1/2 -translate-x-1/2 top-full mt-2 opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-[150]">
                <div className="bg-protocall-ink text-white px-3 py-2 rounded-lg shadow-xl text-xs whitespace-nowrap">
                  <div className="font-bold mb-1">{stock.symbol}</div>
                  <div className="flex items-center justify-between gap-3 text-[10px]">
                    <span className="text-protocall-sidebar-muted">Buy Signal:</span>
                    <span className="font-semibold">{stock.buy_percentage}%</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-[10px]">
                    <span className="text-protocall-sidebar-muted">Votes:</span>
                    <span className="font-semibold">{stock.total_votes}</span>
                  </div>
                  {/* Arrow pointing up */}
                  <div className="absolute left-1/2 -translate-x-1/2 bottom-full w-0 h-0 border-l-4 border-r-4 border-b-4 border-l-transparent border-r-transparent border-b-protocall-ink"></div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Professional Legend */}
        <div className="px-6 py-4 bg-card border-t border-divider">
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 bg-buy rounded-sm shadow-sm"></div>
              <span className="text-xs font-medium text-subtle">Strong Buy (80%+)</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 bg-buy/70 rounded-sm shadow-sm"></div>
              <span className="text-xs font-medium text-subtle">Buy (60-80%)</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 bg-hold rounded-sm shadow-sm"></div>
              <span className="text-xs font-medium text-subtle">Hold (40-60%)</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 bg-sell/70 rounded-sm shadow-sm"></div>
              <span className="text-xs font-medium text-subtle">Weak (20-40%)</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 bg-protocall-sell-text rounded-sm shadow-sm"></div>
              <span className="text-xs font-medium text-subtle">Sell (0-20%)</span>
            </div>
          </div>
          
          {/* Additional Info */}
          <div className="mt-3 text-center">
            <p className="text-xs text-muted-foreground italic">
              Hover over any stock to see its vote count
            </p>
          </div>
        </div>
      </CardContent>

      {/* Custom CSS for text shadow on hover */}
      <style>
        {`
          .text-shadow {
            text-shadow: 0 2px 4px rgba(0,0,0,0.3);
          }
        `}
      </style>
    </Card>
  );
}

StockHeatmap.propTypes = {
  polls: PropTypes.arrayOf(PropTypes.object), // null while loading
};
