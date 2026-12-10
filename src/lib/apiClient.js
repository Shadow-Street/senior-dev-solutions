import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

// Create axios instance
const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add auth token to requests
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('accessToken');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// ---------------------------------------------------------------------------
// Token refresh
// ---------------------------------------------------------------------------
/**
 * Access tokens are short-lived now, so an expired one is a normal event rather
 * than a session ending. On the first 401 that says the token expired, the
 * client exchanges its refresh token for a new pair and replays the original
 * request once.
 *
 * Single-flight: a page typically fires several requests at once, and all of
 * them will 401 together. Without a shared promise each would start its own
 * refresh, and because refreshing *rotates* the token, the first to land would
 * invalidate the others — which the server correctly reads as token reuse and
 * punishes by revoking every session. So one refresh runs and the rest await it.
 */
const TOKEN_FAILURE = /invalid or expired token|user not found|no authentication token|jwt expired/i;
const REUSE_DETECTED = /reuse detected/i;

let refreshPromise = null;

const isPublicForumPath = (path) => /^\/forum(\/|$)/i.test(String(path || ''));

const endSession = () => {
  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
  localStorage.removeItem('user');
  const path = window.location.pathname;
  // The Social Forum is public: a reader whose stale token cannot be
  // refreshed keeps the page (as a guest) instead of being thrown to /login.
  if (isPublicForumPath(path)) {
    // Let the auth context drop its in-memory user so the forum switches to
    // the public shell instead of looking signed in while every call 401s.
    try { window.dispatchEvent(new window.CustomEvent('protocall:session-ended')); } catch { /* old browsers */ }
    return;
  }
  if (path !== '/login' && path !== '/register') {
    window.location.href = '/login';
  }
};

// The API answers 403 with one of these when the account itself has been
// deactivated, suspended or blocked (backend utils/accountStatus.js).
const ACCOUNT_BLOCK_CODES = ['ACCOUNT_DEACTIVATED', 'ACCOUNT_SUSPENDED', 'ACCOUNT_BLOCKED', 'ACCOUNT_INACTIVE'];
export const ACCOUNT_NOTICE_KEY = 'protocall.accountNotice';

/** Ends the session and leaves the reason for the login page to show. */
const endRestrictedSession = (body) => {
  try {
    const until = body.until ? ` Access returns on ${new Date(body.until).toLocaleString('en-IN')}.` : '';
    sessionStorage.setItem(ACCOUNT_NOTICE_KEY, `${body.error || 'This account is not active.'}${until}`);
  } catch {
    // Storage unavailable: the login page simply shows no notice.
  }
  endSession();
};

const refreshAccessToken = () => {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const refreshToken = localStorage.getItem('refreshToken');
    // A bare axios call, not apiClient: going through this instance would
    // attach the dead access token and recurse through this interceptor.
    const { data } = await axios.post(
      `${API_BASE_URL}/auth/refresh`,
      refreshToken ? { refreshToken } : {},
      { withCredentials: true, headers: { 'Content-Type': 'application/json' } }
    );
    if (data?.accessToken) localStorage.setItem('accessToken', data.accessToken);
    if (data?.refreshToken) localStorage.setItem('refreshToken', data.refreshToken);
    if (data?.user) localStorage.setItem('user', JSON.stringify(data.user));
    return data.accessToken;
  })().finally(() => {
    // Cleared regardless of outcome so a later 401 can try again.
    refreshPromise = null;
  });

  return refreshPromise;
};

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error.response?.status;
    const original = error.config || {};
    const body = error.response?.data || {};
    const message = String(body.error || body.message || '');
    const path = window.location.pathname;
    const onAuthPage = path === '/login' || path === '/register';
    const isRefreshCall = String(original.url || '').includes('/auth/refresh');

    // Maintenance switched on while this tab was open: let the app shell show
    // its maintenance screen now instead of at its next 2-minute poll.
    if (status === 503 && body.code === 'MAINTENANCE') {
      try { window.dispatchEvent(new CustomEvent('protocall:maintenance')); } catch { /* old browsers */ }
      return Promise.reject(error);
    }

    if (status === 403 && ACCOUNT_BLOCK_CODES.includes(body.code)) {
      // A signed-in user whose account was restricted mid-session. On the
      // login page the form shows the server's message itself.
      if (!onAuthPage && localStorage.getItem('accessToken')) endRestrictedSession(body);
      return Promise.reject(error);
    }

    if (status !== 401 || onAuthPage || isRefreshCall) {
      if (status === 401 && !onAuthPage && !isRefreshCall) {
        console.warn(`401 from ${original.url || 'request'}: ${message || 'no message'}`);
      }
      return Promise.reject(error);
    }

    // Signed out: no token was stored, so there is no session to refresh or
    // end. Without this, any anonymous User.me() (SubscriptionProvider runs one
    // on every page) bounced visitors off public pages such as /home to /login.
    if (!localStorage.getItem('accessToken')) {
      return Promise.reject(error);
    }

    // A resource-level refusal is not a session problem: the caller handles it.
    if (!TOKEN_FAILURE.test(message)) {
      console.warn(`401 from ${original.url || 'request'}: ${message || 'no message'}`);
      return Promise.reject(error);
    }

    // The token expired. Refresh once, then replay this request.
    if (original.__retried) {
      endSession();
      return Promise.reject(error);
    }

    try {
      const token = await refreshAccessToken();
      original.__retried = true;
      original.headers = { ...(original.headers || {}), Authorization: `Bearer ${token}` };
      return apiClient(original);
    } catch (refreshError) {
      const refreshMessage = String(refreshError?.response?.data?.error || '');
      if (REUSE_DETECTED.test(refreshMessage)) {
        console.error('Refresh token reuse detected — all sessions revoked.');
      }
      const refreshBody = refreshError?.response?.data || {};
      if (refreshError?.response?.status === 403 && ACCOUNT_BLOCK_CODES.includes(refreshBody.code)) {
        endRestrictedSession(refreshBody);
      } else {
        endSession();
        // Public forum reads: the session is gone but the page is public, so
        // replay a GET once as a guest instead of surfacing the 401.
        if (isPublicForumPath(window.location.pathname) && String(original.method || 'get').toLowerCase() === 'get' && !original.__guest) {
          original.__guest = true;
          original.headers = { ...(original.headers || {}) };
          delete original.headers.Authorization;
          return apiClient(original);
        }
      }
      return Promise.reject(error);
    }
  }
);
// Auth API
export const authAPI = {
  async login(email, password, role = 'user') {
    const response = await apiClient.post('/auth/login', { email, password, role });
    if (response.data.accessToken) {
      localStorage.setItem('accessToken', response.data.accessToken);
      // Without this the refresh token was issued and then thrown away, so the
      // session simply died when the access token expired.
      if (response.data.refreshToken) {
        localStorage.setItem('refreshToken', response.data.refreshToken);
      }
      localStorage.setItem('user', JSON.stringify(response.data.user));
    }
    return response.data;
  },

  // `token` is the Google ID token (GIS credential). No role is sent: the
  // server creates Google accounts as plain users.
  async googleLogin(token) {
    const response = await apiClient.post('/auth/google', { token });
    if (response.data.accessToken) {
      localStorage.setItem('accessToken', response.data.accessToken);
      // Without this the refresh token was issued and then thrown away, so the
      // session simply died when the access token expired.
      if (response.data.refreshToken) {
        localStorage.setItem('refreshToken', response.data.refreshToken);
      }
      localStorage.setItem('user', JSON.stringify(response.data.user));
    }
    return response.data;
  },

  async register(email, password, name, role = 'user') {
    const response = await apiClient.post('/auth/register', { email, password, name, role });
    if (response.data.accessToken) {
      localStorage.setItem('accessToken', response.data.accessToken);
      // Without this the refresh token was issued and then thrown away, so the
      // session simply died when the access token expired.
      if (response.data.refreshToken) {
        localStorage.setItem('refreshToken', response.data.refreshToken);
      }
      localStorage.setItem('user', JSON.stringify(response.data.user));
    }
    return response.data;
  },

  async me() {
    const response = await apiClient.get('/auth/me'); // Updated to /auth/me per backend routes
    return response.data;
  },

  /**
   * Ends the session on the server as well as locally.
   *
   * Clearing localStorage alone left the refresh token valid for 30 days, so
   * anyone who had captured it could keep minting access tokens after the user
   * believed they had logged out. Local state is cleared regardless of whether
   * the revoke call succeeds.
   */
  async logout() {
    const refreshToken = localStorage.getItem('refreshToken');
    try {
      await apiClient.post('/auth/logout', refreshToken ? { refreshToken } : {});
    } catch {
      // Offline or already-invalid token: the local clear below still applies.
    } finally {
      localStorage.removeItem('accessToken');
      localStorage.removeItem('refreshToken');
      localStorage.removeItem('user');
    }
  },
};

// Market Data API
// Market Data API
export const marketAPI = {
  async getStocks(params) {
    return apiClient.get('/stocks/search', { params });
  },
  async getMarketData() {
    return apiClient.get('/stocks/market-data');
  },
  async getStockPrice(symbol) {
    return apiClient.get(`/stocks/${symbol}/price`);
  },
  async getTrending() {
    return apiClient.get('/stocks/trending');
  },
};

// Stock master (canonical symbol list: RELIANCE.NS, ^NSEI, ...). See docs/engineering/lifetime-and-stock-master-plan.md.
export const stockMasterApi = {
  search: (params) => apiClient.get('/stocks/master/search', { params }).then((r) => r.data),
  lookup: (symbols) => apiClient.get('/stocks/master/lookup', { params: { symbols: symbols.join(',') } }).then((r) => r.data),
  get: (symbol) => apiClient.get(`/stocks/master/${encodeURIComponent(symbol)}`).then((r) => r.data),
  update: (symbol, patch) => apiClient.patch(`/stocks/master/${encodeURIComponent(symbol)}`, patch).then((r) => r.data),
  status: () => apiClient.get('/admin/stock-master/status').then((r) => r.data),
  sync: () => apiClient.post('/admin/stock-master/sync').then((r) => r.data),
};

// Generic Entity API creator
export const createEntityAPI = (endpoint) => {
  return {
    async list(orderBy = 'created_at', limit = 100, offset = 0) {
      const response = await apiClient.get(endpoint, {
        params: { limit, offset }
      });
      return response.data;
    },

    async filter(filters = {}, orderBy = 'created_at', limit = 100) {
      const response = await apiClient.get(endpoint, {
        params: { ...filters, limit }
      });
      return response.data;
    },

    async get(id) {
      const response = await apiClient.get(`${endpoint}/${id}`);
      return response.data;
    },

    async create(data) {
      const response = await apiClient.post(endpoint, data);
      return response.data;
    },

    async update(id, data) {
      const response = await apiClient.put(`${endpoint}/${id}`, data);
      return response.data;
    },

    async delete(id) {
      const response = await apiClient.delete(`${endpoint}/${id}`);
      return response.data;
    },
  };
}

// Entity APIs - Comprehensive list
// Pledge & Session Management
export const Pledge = createEntityAPI('/pledges/pledges');
export const PledgeSession = createEntityAPI('/pledges/sessions');
export const PledgeExecutionRecord = createEntityAPI('/pledges/executions');
export const PledgeAccessRequest = createEntityAPI('/pledges/access-requests');
export const PledgeAuditLog = createEntityAPI('/pledges/audit-logs');
export const AdvisorPledgeAccessRequest = createEntityAPI('/pledges/advisor-access-requests');

// Fund Management
export const FundTransaction = createEntityAPI('/funds/transactions');
export const FundAllocation = createEntityAPI('/funds/allocations');
export const FundPlan = createEntityAPI('/funds/plans');
export const FundWallet = createEntityAPI('/funds/wallets');
export const FundNotification = createEntityAPI('/funds/notifications');
export const FundWithdrawalRequest = createEntityAPI('/funds/withdrawals');
export const FundPayoutRequest = createEntityAPI('/funds/payouts');
export const FundInvoice = createEntityAPI('/funds/invoices');

// User & Profile Management
export const User = {
  ...createEntityAPI('/users'),
  async me() {
    return authAPI.me();
  },
  async updateMyUserData(updates) {
    const response = await apiClient.put('/users/me', updates);
    return response.data;
  },
  // Awaited: authAPI.logout clears the stored tokens only once the revoke call
  // settles, so a caller that redirects straight after must wait for it, or
  // the reload can race the clear and land the user back in a live session.
  async logout() {
    return authAPI.logout();
  }
};
export const TrustScoreLog = createEntityAPI('/users/trust-score-logs');
export const Advisor = createEntityAPI('/users/advisors');
export const UserInvestment = createEntityAPI('/users/investments');
export const PortfolioManager = createEntityAPI('/portfolio-managers');
export const PMClient = createEntityAPI('/portfolio-managers/clients');
export const PMHolding = createEntityAPI('/portfolio-managers/holdings');
export const PMInvoice = createEntityAPI('/portfolio-managers/invoices');
export const PMStrategy = createEntityAPI('/portfolio-managers/strategies');
export const PMTradeOrder = createEntityAPI('/portfolio-managers/trade-orders');

// Investment & Investor Management
export const Investor = createEntityAPI('/investments/investors');
export const InvestmentRequest = createEntityAPI('/investments/requests');
export const InvestorRequest = createEntityAPI('/investments/investor-requests');

// Stock Management
export const Stock = createEntityAPI('/stocks');

// Events Management
export const Event = createEntityAPI('/events');
export const EventTicket = createEntityAPI('/events/tickets');
export const EventAttendee = createEntityAPI('/events/attendees');
export const EventReview = createEntityAPI('/events/reviews');
export const EventCommissionTracking = createEntityAPI('/events/commissions');
export const RefundRequest = createEntityAPI('/events/refunds');
export const EventCheckIn = createEntityAPI('/events/check-ins');
export const EventPromoCode = createEntityAPI('/events/promo-codes');
export const EventReminder = createEntityAPI('/events/reminders');
export const EventFeedback = createEntityAPI('/events/feedback');

// FinInfluencer & Courses
export const FinInfluencer = createEntityAPI('/finfluencers');
export const Course = createEntityAPI('/courses');
export const CourseEnrollment = createEntityAPI('/courses/enrollments');

// Revenue & Payouts
export const RevenueTransaction = createEntityAPI('/revenue/transactions');
export const PayoutRequest = createEntityAPI('/revenue/payouts');

// Moderation & Compliance
export const ModerationLog = createEntityAPI('/moderation/logs');
export const ContactInquiry = createEntityAPI('/moderation/inquiries');
export const Feedback = createEntityAPI('/moderation/feedback');

// Subscriptions & Payments
export const PromoCode = createEntityAPI('/subscriptions/promo-codes');
export const SubscriptionTransaction = createEntityAPI('/subscriptions/transactions');
export const Subscription = createEntityAPI('/subscriptions');

// Polls & Community
export const Poll = createEntityAPI('/polls');
export const PollVote = createEntityAPI('/polls/votes');

// Referrals
export const Referral = createEntityAPI('/referrals');
export const ReferralBadge = createEntityAPI('/referrals/badges');

// Chat & Messaging
export const Message = createEntityAPI('/messages');
export const MessageReaction = createEntityAPI('/messages/reactions');
export const ChatRoom = createEntityAPI('/chatrooms');
export const ChatRoomParticipant = createEntityAPI('/chatrooms/participants');
export const Meeting = createEntityAPI('/meetings');
export const TypingIndicator = createEntityAPI('/typing-indicators');

// Platform Settings
export const PlatformSetting = createEntityAPI('/platform/settings');

// Global advertisement switch. GET is public (works signed out); PUT is
// admin / super_admin only and takes { enabled: boolean }.
export const AdsSetting = {
  async get() {
    const response = await apiClient.get('/platform/settings/ads-status');
    return response.data;
  },
  async set(enabled) {
    const response = await apiClient.put('/platform/settings/ads-status', { enabled });
    return response.data;
  },
};

// News & Content
export const News = {
  ...createEntityAPI('/news'),
  async getLatest(limit = 20, category) {
    const params = { limit };
    if (category) params.category = category;
    const response = await apiClient.get('/news/latest', { params });
    return response.data;
  },
  /**
   * Indian market news (Marketaux, via the backend).
   * params: { q, symbols, industries, sentiment, range, page, limit }
   * Resolves to { configured, articles, meta }; `configured: false` means the
   * server has no news API key.
   */
  async getFeed(params = {}, signal) {
    const response = await apiClient.get('/news/feed', { params, signal });
    return response.data;
  }
};
export const PledgePayment = createEntityAPI('/pledges/payments');

// Notifications
export const Notification = createEntityAPI('/notifications');
export const NotificationSetting = createEntityAPI('/notifications/settings');

// Additional Entities
export const InfluencerPost = createEntityAPI('/influencers/posts');
export const EventOrganizer = createEntityAPI('/events/organizers');
export const SubscriptionPlan = createEntityAPI('/subscriptions/plans');
export const AuditLog = createEntityAPI('/audit/logs');
export const AdTransaction = createEntityAPI('/ads/transactions');
export const ModuleApprovalRequest = createEntityAPI('/modules/approvals');
export const Review = createEntityAPI('/reviews');

// Advisor & Recommendations
export const AdvisorRecommendation = createEntityAPI('/advisors/recommendations');
export const AdvisorPledgeCommission = createEntityAPI('/advisors/pledge-commissions');
export const AdvisorSubscription = createEntityAPI('/advisors/subscriptions');
export const AdvisorPost = createEntityAPI('/advisors/posts');
export const AdvisorPlan = createEntityAPI('/advisors/plans');

// Ads & Campaigns
export const AdCampaign = createEntityAPI('/ads/campaigns');
export const Vendor = createEntityAPI('/vendors');
export const CampaignBilling = createEntityAPI('/ads/billing');

// Alerts & Configuration
export const AlertConfiguration = createEntityAPI('/alerts/configurations');
export const AlertSetting = createEntityAPI('/alerts/settings');
export const EntityConfig = createEntityAPI('/entity-configs');

// Commission Tracking (for superadmin dashboard)
export const CommissionTracking = createEntityAPI('/commissions/tracking');
export const CommissionSettings = createEntityAPI('/commissions/settings');

// Read Receipts
export const MessageReadReceipt = createEntityAPI('/messages/read-receipts');

// User Roles
export const Role = createEntityAPI('/roles');
export const RoleTemplate = createEntityAPI('/roles/templates');
export const RoleTemplatePermission = createEntityAPI('/roles/template-permissions');
export const RolePermission = createEntityAPI('/roles/permissions');
export const Permission = createEntityAPI('/permissions');

// Watchlist & Portfolios
export const Watchlist = createEntityAPI('/watchlists');

// Portfolio API with specialized methods
export const portfolioAPI = {
  async getPortfolio() {
    const response = await apiClient.get('/portfolios');
    return response.data;
  },
  async addStock(symbol, quantity, price) {
    const response = await apiClient.post('/portfolios', { symbol, quantity, price });
    return response.data;
  },
  async removeStock(symbol) {
    const response = await apiClient.delete(`/portfolios/${symbol}`);
    return response.data;
  }
};

export const Portfolio = createEntityAPI('/portfolios');
export const PortfolioHolding = createEntityAPI('/portfolios/holdings');

// Chat Bots
export const ChatBot = createEntityAPI('/chatbots');
export const BotConversation = createEntityAPI('/chatbots/conversations');

// Reports & Analytics
export const Report = createEntityAPI('/reports');
export const AnalyticsEvent = createEntityAPI('/analytics/events');

// Expenses & Financials
export const Expense = createEntityAPI('/expenses');
export const Income = createEntityAPI('/income');
export const FinancialAuditLog = createEntityAPI('/financials/audit-logs');

// Announcements
export const Announcement = createEntityAPI('/announcements');

// Tickets
export const Ticket = createEntityAPI('/tickets');

// Alerts
export const AlertLog = createEntityAPI('/alerts/logs');

// Room Management
export const RoomSubscription = createEntityAPI('/chatrooms/subscriptions');
export const ChatRoomInvite = createEntityAPI('/chatrooms/invites');
export const ChatRoomSchedule = createEntityAPI('/chatrooms/schedules');
export const VIPCustomization = createEntityAPI('/vip/customizations');

// Investment Allocation
export const InvestmentAllocation = createEntityAPI('/investments/allocations');

// Educators
export const Educator = createEntityAPI('/educators');

// Feature Configuration
export const FeatureConfig = {
  async list() {
    const response = await apiClient.get('/features');
    return response.data;
  },
  async get(key) {
    const response = await apiClient.get(`/features/${key}`);
    return response.data;
  },
  async create(data) {
    const response = await apiClient.post('/features', data);
    return response.data;
  },
  async update(id, data) {
    const response = await apiClient.put(`/features/${id}`, data);
    return response.data;
  },
  async delete(id) {
    const response = await apiClient.delete(`/features/${id}`);
    return response.data;
  },
  async filter(filters) {
    const response = await apiClient.get('/features', { params: filters });
    return response.data;
  }
};

// Advanced Chat Management
export const RoomAutomation = createEntityAPI('/chat-management/automations');
export const ModerationRule = createEntityAPI('/chat-management/rules');
export const ChatInvite = createEntityAPI('/chat-management/invites');
export const VIPFeature = createEntityAPI('/chat-management/vip-features');

// Legacy aliases for backward compatibility
export const PledgeAPI = Pledge;
export const PledgeSessionAPI = PledgeSession;
export const PledgeExecutionRecordAPI = PledgeExecutionRecord;
export const PledgeAccessRequestAPI = PledgeAccessRequest;
export const FundTransactionAPI = FundTransaction;
export const FeatureConfigAPI = FeatureConfig;

export default apiClient;
