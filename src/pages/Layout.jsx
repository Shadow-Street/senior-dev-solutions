
import { Link, useLocation, useNavigate } from "react-router-dom";
import { createPageUrl } from "@/utils";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  SidebarHeader,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { Badge } from "@/components/ui/badge";
import { LayoutDashboard, BarChart3, Briefcase, MessageSquare, MessagesSquare, Shield, Star, Sparkles, ChevronDown, LogOut, UserRound } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { useAuth } from "@/components/context/AuthContext";
import NotificationPanel from "@/components/notifications/NotificationPanel";
import { useSubscription } from "@/components/hooks/useSubscription";
import DashboardSearch from "@/components/dashboard/DashboardSearch";
import MarketStatusBadge from "@/components/stocks/MarketStatusBadge";
import { renderBrandLogo } from "@/components/common/BrandLogo";
import LifetimeCongratsModal from "@/components/subscription/LifetimeCongratsModal";
import { usePublicConfig } from "@/lib/platformSettingsApi";
import { applyNavConfig } from "@/lib/navigationConfig";

// Single source of truth for the primary navigation.
// `comingSoon` items render a badge and do not navigate.
const NAV_ITEMS = [
  { key: "dashboard", title: "Dashboard", url: createPageUrl("Dashboard"), icon: LayoutDashboard },
  { key: "my_portfolio", title: "My Portfolio", url: createPageUrl("MyPortfolio"), icon: Briefcase },
  { key: "chat_rooms", title: "Stock Chat Rooms", url: createPageUrl("ChatRooms"), icon: MessageSquare },
  { key: "community_poll", title: "Community Poll", url: createPageUrl("Polls"), icon: BarChart3 },
  { key: "social_forum", title: "Social Forum", url: "/forum", icon: MessagesSquare },
  { key: "advisors", title: "Advisors", url: createPageUrl("Advisors"), icon: Shield },
  { key: "influencers", title: "Influencers", url: createPageUrl("Finfluencers"), icon: Star, comingSoon: true },
  { key: "subscription", title: "Subscription Plans", url: createPageUrl("Subscription"), icon: Sparkles },
];

const COMING_SOON_BADGE =
  "ml-auto shrink-0 border-transparent bg-buy px-1.5 text-[10px] font-bold uppercase tracking-tight text-buy-foreground hover:bg-buy";

// Render helper (not a component) so it follows the codebase's no-propTypes style.
const renderComingSoonItem = (item) => {
  const Icon = item.icon;
  return (
    <SidebarMenuItem key={item.key}>
      <div
        aria-disabled="true"
        title={`${item.title} — coming soon`}
        className="flex w-full cursor-not-allowed items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-sidebar-foreground/60"
      >
        <Icon className="h-4 w-4 shrink-0" />
        <span className="truncate">{item.title}</span>
        <Badge variant="outline" className={COMING_SOON_BADGE}>
          Soon
        </Badge>
      </div>
    </SidebarMenuItem>
  );
};

function InnerLayout({ children, currentPageName }) {
  const location = useLocation();
  const { user, logout } = useAuth();
  const publicConfig = usePublicConfig();
  const isAdvisor = user?.app_role === "advisor" || user?.roles?.includes("advisor");
  const navigate = useNavigate();
  const { subscription } = useSubscription();
  // Platform Settings > Sidebar & Navigation: labels, order, visibility.
  // No saved configuration = NAV_ITEMS exactly as coded.
  const { nav_config_user: navConfig } = usePublicConfig();
  const navItems = applyNavConfig(NAV_ITEMS, navConfig, { withLabel: (entry, title) => ({ ...entry, title }) });

  // Shown under the name in the sidebar footer, e.g. "Premium Member". Staff
  // accounts have full access whatever their plan, so they show their role
  // (a super admin used to read "Free Member").
  const planName = subscription?.plan_type || subscription?.plan || "";
  const staffRole = { super_admin: "Super Admin", admin: "Administrator", sub_admin: "Sub-Admin" }[user?.app_role || user?.role];
  const planLabel = staffRole
    || (planName ? `${planName.charAt(0).toUpperCase()}${planName.slice(1)} Member` : "Free Member");

  const displayUser = user || {
    id: "guest",
    display_name: "Guest",
    email: "",
    app_role: "guest",
    roles: [],
    profile_image_url: null,
  };

  // Pages that render their own full-page chrome and must not get the app shell.
  const isLandingPage =
    location.pathname === createPageUrl("Landing") ||
    ["/landing", "/home"].includes(location.pathname.toLowerCase()) ||
    currentPageName === "Landing";

  const PUBLIC_CONTENT_PAGES = [
    "Blogs",
    "BlogArticle",
    "News",
    "Contact",
    "ContactSupport",
    "Privacy",
    "Terms",
    "Cookies",
    "RiskDisclosure",
  ];
  const isPublicContentPage = PUBLIC_CONTENT_PAGES.some(
    (page) => location.pathname === createPageUrl(page) || currentPageName === page
  );

  const isSuperAdminPage =
    location.pathname === createPageUrl("SuperAdmin") || currentPageName === "SuperAdmin";

  // Portal pages ship their own navigation shell. Wrapping them in the app
  // sidebar would render two sidebars and two headers on the same screen.
  const PORTAL_PAGES = ["AdvisorDashboard", "AdvisorPledgeManagement"];
  const isPortalPage = PORTAL_PAGES.some(
    (page) => location.pathname === createPageUrl(page) || currentPageName === page
  );

  if (isLandingPage || isPublicContentPage || isSuperAdminPage || isPortalPage) {
    return <>{children}</>;
  }

  return (
    <>
      {/* Toaster is mounted once at the app root (App.jsx) so that pages
          outside this shell — login, register, password reset — can raise
          toasts too. A second one here would render every toast twice. */}

      <SidebarProvider defaultOpen={true}>
        {/*
          Layout contract (fixes the zoom / resize drift):
          - The shell is the ONLY element that owns viewport height (h-dvh).
          - Exactly one scroll container: <main>. Nothing inside may use
            h-screen/min-h-screen, which previously produced nested scrollers.
          - The content column is min-w-0 so a wide child (table, ticker) shrinks
            instead of pushing the sidebar off-screen.
        */}
        <div className="flex h-dvh w-full overflow-hidden bg-background">
          <LifetimeCongratsModal />
          <Sidebar className="border-r border-sidebar-border">
            <SidebarHeader className="p-0">
              {/* Logo only, per the client: the mark stands on its own. */}
              <Link
                to={createPageUrl("Dashboard")}
                className="flex min-h-[112px] items-center justify-center bg-sidebar-dark p-4 transition-opacity hover:opacity-90"
              >
                {renderBrandLogo("h-16 w-16 drop-shadow-[0_0_12px_rgba(109,40,217,0.55)]", publicConfig?.site_name || "Protocall", "light", publicConfig?.logo_url)}
              </Link>
            </SidebarHeader>

            <SidebarContent className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
              <SidebarGroup>
                <SidebarGroupLabel className="px-2 py-2 text-xs font-semibold uppercase tracking-wider text-sidebar-muted-foreground">
                  Trading Hub
                </SidebarGroupLabel>
                <SidebarMenu>
                  {navItems.map((navItem) => {
                    if (navItem.comingSoon) return renderComingSoonItem(navItem);
                    // Approved advisors go straight to their own dashboard;
                    // everyone else browses the Advisors directory.
                    const item =
                      navItem.key === "advisors" && isAdvisor
                        ? { ...navItem, url: createPageUrl("AdvisorDashboard") }
                        : navItem;
                    // The forum has many pages under /forum; the item stays lit on all of them.
                    const isActive = item.key === "social_forum"
                      ? /^\/forum(\/|$)/.test(location.pathname)
                      : location.pathname === item.url;
                    return (
                      <SidebarMenuItem key={item.key}>
                        <SidebarMenuButton
                          asChild
                          className={`group/nav mb-1 rounded-xl text-sidebar-foreground transition-all duration-200 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground ${
                            isActive
                              ? "bg-sidebar-primary font-semibold text-sidebar-primary-foreground shadow-md"
                              : ""
                          }`}
                        >
                          <Link to={item.url} className="flex items-center gap-3 px-3 py-2.5">
                            {/* Icons follow the label colour: lime is reserved
                                for BUY / growth / live, not navigation. */}
                            <item.icon className="h-4 w-4 shrink-0" />
                            <span className="truncate">{item.title}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroup>
            </SidebarContent>

            <SidebarFooter className="border-t border-sidebar-border p-3">
              <Link
                to={createPageUrl("Profile")}
                className="flex items-center gap-3 rounded-lg bg-sidebar-dark px-3 py-2 transition-colors hover:bg-sidebar-accent"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sidebar-primary text-xs font-semibold text-sidebar-primary-foreground">
                  {displayUser.display_name?.charAt(0)?.toUpperCase() || "U"}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-sidebar-foreground">
                    {displayUser.display_name || "User"}
                  </p>
                  <p className="truncate text-xs text-sidebar-muted-foreground">
                    {planLabel}
                  </p>
                </div>
                <ChevronDown className="h-4 w-4 shrink-0 text-sidebar-muted-foreground" />
              </Link>
            </SidebarFooter>
          </Sidebar>

          <div className="flex min-w-0 flex-1 flex-col">
            <header className="shrink-0 border-b border-border bg-background">
              <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap sm:px-6">
                <SidebarTrigger className="shrink-0 text-foreground md:hidden" />

                <DashboardSearch className="order-last w-full min-w-0 sm:order-none sm:max-w-md" />

                <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
                  {/* The real notification centre.
                      What stood here was a button with no click handler and a
                      hardcoded "3" badge — it could not be opened and the
                      count never changed, whatever the account's actual
                      notifications were. NotificationPanel already existed,
                      complete with its own popover, unread count and
                      mark-all-read, and was simply never mounted anywhere. */}
                  <NotificationPanel />

                  <span className="hidden items-center gap-2 rounded-full border border-border bg-card py-1 pl-3 pr-1 text-xs font-medium text-foreground shadow-sm lg:inline-flex">
                    Live Market
                    <MarketStatusBadge openLabel="Open" closedLabel="Closed" />
                  </span>

                  <DropdownMenu>
                    <DropdownMenuTrigger
                      className="flex items-center gap-2 rounded-full p-0.5 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label="Open account menu"
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
                        {displayUser.display_name?.charAt(0)?.toUpperCase() || "U"}
                      </span>
                      <ChevronDown className="hidden h-4 w-4 text-muted-foreground sm:block" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                      <DropdownMenuLabel className="font-normal">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {displayUser.display_name || "User"}
                        </p>
                        {displayUser.email && (
                          <p className="truncate text-xs text-muted-foreground">{displayUser.email}</p>
                        )}
                      </DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate(createPageUrl("Profile"))}>
                        <UserRound className="mr-2 h-4 w-4" />
                        Profile
                      </DropdownMenuItem>
                      {/* AuthContext.logout revokes the token, clears the
                          session and navigates to /login. */}
                      <DropdownMenuItem
                        className="cursor-pointer text-sell focus:text-sell"
                        onSelect={() => logout()}
                      >
                        <LogOut className="mr-2 h-4 w-4" />
                        Logout
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            </header>

            <main className="min-h-0 flex-1 overflow-y-auto bg-background">{children}</main>
          </div>
        </div>
      </SidebarProvider>
    </>
  );
}

export default function Layout({ children, currentPageName }) {
  return <InnerLayout currentPageName={currentPageName}>{children}</InnerLayout>;
}
