import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  TrendingUp,
  Users,
  MessageSquare,
  BarChart3,
  Loader2,
  ArrowRight,
  GraduationCap,
  HandCoins,
  Sprout,
  Zap,
} from "lucide-react";
import { useAuth } from "@/components/context/AuthContext";
import { usePlatformSettings } from "@/components/hooks/usePlatformSettings";
import apiClient, { ChatRoom, Poll, marketAPI } from "@/lib/apiClient";
import { createPageUrl } from "@/utils";
import StatTile from "@/components/common/StatTile";

import LiveStockTicker from "../components/stocks/LiveStockTicker";
import MarketSponsoredRow from "../components/dashboard/MarketSponsoredRow";
import TopMovers from "../components/dashboard/TopMovers";
import BreakoutStocks from "../components/dashboard/BreakoutStocks";
import AnnouncementBanner from "../components/dashboard/AnnouncementBanner";
import CommunityPollPanel from "../components/dashboard/CommunityPollPanel";
import QuickActions from "../components/dashboard/QuickActions";
import StockHeatmap from "../components/dashboard/StockHeatmap";
import TrendingStocks from "../components/dashboard/TrendingStocks";
import FinInfluencers from "../components/dashboard/FinInfluencers";
import LatestNews from "../components/dashboard/LatestNews";
import RecentActivity from "../components/dashboard/RecentActivity";
import AdvisorRecommendations from "../components/dashboard/AdvisorRecommendations";
import ActivePolls from "../components/dashboard/ActivePolls";
import ReviewScroller from "../components/dashboard/ReviewScroller";
import footerBanner from "@/assets/brand/dashboard-footer-banner.webp";
import footerBannerSmall from "@/assets/brand/dashboard-footer-banner-1000.webp";
import heroBull from "@/assets/dashboard/hero-bull.webp";

// Hero quick-actions, matching the reference banner.
const HERO_ACTIONS = [
  { label: "Learn", icon: GraduationCap, to: createPageUrl("News") },
  { label: "Discuss", icon: MessageSquare, to: createPageUrl("ChatRooms") },
  { label: "Pledge", icon: HandCoins, to: createPageUrl("PledgePool") },
  { label: "Grow", icon: Sprout, to: createPageUrl("MyPortfolio") },
];

// Shown under the footer banner: the Dashboard has no site footer, and these
// (Risk Disclosure especially) must stay one click away.
const LEGAL_LINKS = [
  { label: "Terms & Conditions", page: "Terms" },
  { label: "Privacy Policy", page: "Privacy" },
  { label: "Cookies Policy", page: "Cookies" },
  { label: "Risk Disclosure", page: "RiskDisclosure" },
  { label: "Contact Support", page: "ContactSupport" },
];

export default function Dashboard() {
  const { user, loading: authLoading } = useAuth();
  const { settings } = usePlatformSettings();

  const [stats, setStats] = useState({
    totalTraders: 0,
    tradersJoinedThisWeek: 0,
    activeRooms: 0,
    activePolls: 0,
    trendingStocksCount: 0,
    stocks: [],
    gainers: [],
    losers: [],
    indices: [],
    polls: [],
    heatmapPolls: [],
    recommendations: [],
  });
  const [isLoading, setIsLoading] = useState(true);
  // Market data fails independently of the rest of the dashboard.
  const [marketError, setMarketError] = useState(null);

  const loadDashboardData = useCallback(async () => {
    try {
      const [community, rooms, polls, heatmapPolls, recommendations, marketRes] = await Promise.all([
        // Members may only list themselves, so counting /users always gave 1.
        apiClient.get('/platform/community-stats').then((r) => r.data).catch(() => null),
        ChatRoom.list(null, 10, 0).catch(() => []),
        Poll.list(null, 10, 0).catch(() => []),
        // Heatmap: wider window so newer non-stock polls do not push stock polls out.
        Poll.list(null, 100, 0).catch(() => []),
        // Active calls from approved advisors only (the generic list also
        // returned pending advisors' and closed calls).
        apiClient.get('/advisors/recommendations/latest', { params: { limit: 5 } }).then((r) => r.data).catch(() => []),
        marketAPI.getMarketData().then(r => r?.data).catch((e) => {
          setMarketError(e?.response?.data?.error || 'Live market data is unavailable');
          return null;
        }),
      ]);

      if (marketRes) setMarketError(null);
      const market = marketRes || { stocks: [], gainers: [], losers: [], indices: [] };

      setStats({
        totalTraders: Number(community?.traders) || 0,
        tradersJoinedThisWeek: Number(community?.joined_this_week) || 0,
        activeRooms: Array.isArray(rooms) ? rooms.length : 0,
        activePolls: Array.isArray(polls) ? polls.length : 0,
        trendingStocksCount: market.stocks?.length || 0,
        stocks: market.stocks || [],
        gainers: market.gainers || [],
        losers: market.losers || [],
        indices: market.indices || [],
        marketMeta: market.meta || null,
        mostActive: { NSE: market.most_active || [], BSE: market.most_active_bse || [] },
        polls: Array.isArray(polls) ? polls : [],
        heatmapPolls: Array.isArray(heatmapPolls) ? heatmapPolls : [],
        recommendations: Array.isArray(recommendations) ? recommendations : [],
      });
    } catch (error) {
      console.error("Error loading dashboard data:", error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboardData();
    const interval = setInterval(loadDashboardData, 60000);
    return () => clearInterval(interval);
  }, [loadDashboardData]);

  if (authLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const firstName = (user?.display_name || user?.name || "Trader").split(" ")[0];

  return (
    <div className="w-full bg-background">
      <div className="mx-auto w-full max-w-[1680px] space-y-4 p-4 sm:space-y-5 sm:p-5 lg:p-6">
        {/* ---------- Hero banner ---------- */}
        <section className="relative isolate overflow-hidden rounded-2xl bg-[linear-gradient(90deg,#3506B2_0%,#3A04C5_55%,#343DA1_100%)] text-white shadow-sm">
          {/* Blue bull banner. The section background is sampled from the
              artwork's own edges, so wherever the image ends the colour
              carries on. From lg up the art is sized to the banner height and
              parked just left of the tagline column, fading out at both ends;
              below lg it fills the banner behind a scrim so the copy stays
              readable over the bull. */}
          <img
            src={heroBull}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 -z-10 h-full w-full select-none object-cover object-[78%_45%]
                       lg:inset-auto lg:inset-y-0 lg:right-[190px] lg:w-auto lg:max-w-none lg:object-contain
                       lg:[mask-image:linear-gradient(to_right,transparent,#000_28%,#000_86%,transparent)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-r from-protocall-ink/75 via-protocall-ink/40 to-protocall-ink/10 lg:from-protocall-ink/35 lg:via-transparent lg:to-transparent"
          />

          <div className="grid gap-5 p-5 sm:px-7 sm:py-6 lg:min-h-[210px] lg:grid-cols-[1fr_auto] lg:items-center">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight sm:text-[28px] sm:leading-9">
                Welcome back, {firstName}!
              </h1>
              <p className="mt-1.5 max-w-xl text-sm text-white/85">
                Stay updated with market trends, discussions, and community opportunities
              </p>

              <div className="mt-5 flex flex-wrap gap-2.5">
                {HERO_ACTIONS.map(({ label, icon: Icon, to }, i) => (
                  <Link
                    key={label}
                    to={to}
                    className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold backdrop-blur-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${
                      i === 0
                        ? "bg-protocall-blue text-white ring-1 ring-inset ring-protocall-light/60 hover:bg-protocall-deep"
                        : "bg-white/10 text-white ring-1 ring-inset ring-white/25 hover:bg-white/20"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </Link>
                ))}
              </div>
            </div>

            <div className="shrink-0 lg:text-right">
              <p className="text-sm font-semibold leading-snug [text-shadow:0_1px_8px_rgba(16,16,24,0.55)]">
                Better Insights.
                <br />
                Stronger Community.
                <br />
                Smarter Investing.
              </p>
              <Link
                to={createPageUrl("MyPortfolio")}
                className="group mt-4 inline-flex items-center gap-2 rounded-lg bg-buy px-5 py-2.5 text-sm font-bold text-buy-foreground shadow-[0_6px_20px_-6px_rgba(86,225,27,0.55)] transition-colors hover:bg-buy-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              >
                Explore Now
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transform-none" />
              </Link>
            </div>
          </div>
        </section>

        {/* ---------- Live market ticker ---------- */}
        <LiveStockTicker />

        {/* ---------- Stat row ---------- */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 sm:gap-5">
          <StatTile
            to={createPageUrl("Profile")}
            title="Traders Joined"
            value={isLoading ? null : stats.totalTraders.toLocaleString("en-IN")}
            sub={stats.tradersJoinedThisWeek > 0 ? `+${stats.tradersJoinedThisWeek.toLocaleString("en-IN")} joined this week` : "Traders on Protocall"}
            icon={Users}
            variant="card"
            highlight
            isLoading={isLoading}
          />
          <StatTile
            to={createPageUrl("ChatRooms")}
            title="Live Chat Rooms"
            value={isLoading ? null : stats.activeRooms}
            sub="Active discussions"
            icon={MessageSquare}
            variant="card"
            isLoading={isLoading}
          />
          <StatTile
            to={createPageUrl("Polls")}
            title="Active Polls"
            value={isLoading ? null : stats.activePolls}
            sub="Community voting"
            icon={BarChart3}
            variant="card"
            isLoading={isLoading}
          />
          <StatTile
            to={createPageUrl("MyPortfolio")}
            title="Trending Stocks"
            value={isLoading ? null : stats.trendingStocksCount}
            sub="Market movers"
            icon={TrendingUp}
            variant="card"
            isLoading={isLoading}
          />
        </div>

        {/* ---------- Market overview + sponsored ---------- */}
        <MarketSponsoredRow indices={stats.indices} meta={stats.marketMeta} mostActive={stats.mostActive} error={marketError} />

        {/* ---------- Movers + community poll ---------- */}
        <div className="grid gap-4 sm:gap-5 xl:grid-cols-3">
          <div className="min-w-0 xl:col-span-2">
            <AnnouncementBanner />

            <TopMovers gainers={stats.gainers} losers={stats.losers} isLoading={isLoading} error={marketError} />

            <BreakoutStocks />
          </div>
          <div className="min-w-0">
            <CommunityPollPanel polls={isLoading ? null : stats.polls} />
          </div>
        </div>

        {/* ----------
            Trending, actions and heatmap in the main column; Advisor Picks
            and Active Polls in the side column (Base44 reference layout).
            Both columns end level: Active Polls stretches to take up any
            height the main column has over the side column.
           ---------- */}
        <div className="grid gap-4 sm:gap-5 xl:grid-cols-3">
          <div className="min-w-0 space-y-4 sm:space-y-5 xl:col-span-2">
            <section className="scroll-mt-6">
              <TrendingStocks stocks={stats.stocks} />
            </section>
            <QuickActions user={user} />
            <StockHeatmap polls={isLoading ? null : stats.heatmapPolls} />
          </div>
          <aside className="flex min-w-0 flex-col gap-4 sm:gap-5">
            <AdvisorRecommendations recommendations={stats.recommendations} />
            <div className="flex-1">
              <ActivePolls polls={isLoading ? null : stats.polls} />
            </div>
          </aside>
        </div>

        {/* ---------- Market news + activity ---------- */}
        <div className="grid gap-4 sm:gap-5 xl:grid-cols-3">
          <div className="min-w-0 xl:col-span-2">
            <LatestNews />
          </div>
          <div className="min-w-0">
            <RecentActivity />
          </div>
        </div>

        {/* ---------- FinInfluencers ---------- */}
        <FinInfluencers />

        {/* ---------- Reviews ---------- */}
        <ReviewScroller />

        {/* ---------- Footer strip ----------
            Plain text on the page background, as in the reference: no band
            of colour between the reviews and the footer. */}
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2 text-center text-xs font-medium text-subtle">
          <Zap className="h-3.5 w-3.5 fill-buy text-positive" />
          <span>Join the conversation</span>
          <span aria-hidden="true" className="text-muted-foreground">·</span>
          <span>Share your insights</span>
          <span aria-hidden="true" className="text-muted-foreground">·</span>
          <span>Be a part of PROTOCALL</span>
        </div>

        {/* ---------- Footer banner ----------
            The Dashboard ends on the brand banner instead of the site footer,
            with the legal links (incl. Risk Disclosure) kept in a slim row. */}
        <footer className="space-y-3">
          <div className="overflow-hidden rounded-2xl border border-border shadow-sm">
            <img
              src={footerBanner}
              srcSet={`${footerBannerSmall} 1000w, ${footerBanner} 2000w`}
              sizes="(min-width: 768px) min(calc(100vw - 19rem), 1632px), calc(100vw - 2rem)"
              width="2000"
              height="672"
              loading="lazy"
              decoding="async"
              alt="Protocall — Trade, Learn, Connect, Grow. Live stock tracking, community chat, courses and learning, events and webinars, advisors and finfluencers, polls and pledge pools."
              className="block h-auto w-full select-none"
              draggable="false"
            />
          </div>
          <div className="flex flex-col items-center justify-between gap-2 px-1 pb-1 text-xs text-subtle lg:flex-row">
            <p className="shrink-0">
              © {new Date().getFullYear()} {settings.site_name || "Protocall"}. All rights reserved.
            </p>
            <nav aria-label="Legal" className="flex flex-wrap items-center justify-center gap-x-4">
              {LEGAL_LINKS.map(({ label, page }) => (
                <Link
                  key={page}
                  to={createPageUrl(page)}
                  className="rounded py-1.5 font-medium transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {label}
                </Link>
              ))}
            </nav>
          </div>
        </footer>
      </div>
    </div>
  );
}
