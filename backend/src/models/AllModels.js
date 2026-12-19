// This file exports model factory functions for all entities
const { DataTypes } = require("sequelize");

const createModel = (tableName, fields) => (sequelize) => {
  return sequelize.define(tableName, {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    ...fields,
    created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },

    // The frontend was migrated from Base44 and reads `created_date` /
    // `updated_date` in ~357 places. Expose them as virtuals so responses
    // carry both spellings; no extra columns, no query cost.
    created_date: {
      type: DataTypes.VIRTUAL,
      get() { return this.getDataValue('created_at'); },
    },
    updated_date: {
      type: DataTypes.VIRTUAL,
      get() { return this.getDataValue('updated_at'); },
    },
  }, { tableName, timestamps: false });
};

// Export all model factories
module.exports = {
  // Roles & Permissions
  Role: createModel('roles', {
    name: DataTypes.STRING,
    description: DataTypes.TEXT,
    permissions: DataTypes.JSON
  }),

  // Pledge Related
  PledgeAuditLog: createModel('pledge_audit_logs', {
    pledge_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    action: DataTypes.STRING,
    details: DataTypes.JSON
  }),
  PledgePayment: createModel('pledge_payments', {
    pledge_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(10, 2),
    status: { type: DataTypes.STRING, defaultValue: 'pending' },
    payment_method: DataTypes.STRING,
    transaction_id: DataTypes.STRING
  }),
  AdvisorPledgeAccessRequest: createModel('advisor_pledge_access_requests', {
    advisor_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    pledge_id: DataTypes.UUID,
    status: { type: DataTypes.STRING, defaultValue: 'pending' },
    requested_at: DataTypes.DATE,
    responded_at: DataTypes.DATE
  }),

  // Fund Management
  FundAllocation: createModel('fund_allocations', {
    fund_id: DataTypes.UUID,
    stock_symbol: DataTypes.STRING,
    percentage: DataTypes.DECIMAL(5, 2),
    allocation_type: DataTypes.STRING
  }),
  // One investor's capital placed into one fund plan. Distinct from
  // FundAllocation above, which splits a fund across stocks by percentage —
  // the UI's ExecuteAllocationModal writes this shape and there was no model
  // or table behind it, so every allocation it executed returned 404.
  InvestmentAllocation: createModel('investment_allocations', {
    investor_id: DataTypes.UUID,
    fund_plan_id: DataTypes.UUID,
    investment_request_id: DataTypes.UUID,
    allocation_amount: DataTypes.DECIMAL(15, 2),
    allocation_date: DataTypes.DATE,
    nav_at_allocation: DataTypes.DECIMAL(15, 4),
    units_allocated: DataTypes.DECIMAL(15, 4),
    current_value: DataTypes.DECIMAL(15, 2),
    profit_earned: { type: DataTypes.DECIMAL(15, 2), defaultValue: 0 },
    days_held: { type: DataTypes.INTEGER, defaultValue: 0 },
    status: { type: DataTypes.STRING, defaultValue: 'active' }
  }),
  FundPlan: createModel('fund_plans', {
    name: DataTypes.STRING,
    description: DataTypes.TEXT,
    target_return: DataTypes.DECIMAL(5, 2),
    risk_level: DataTypes.STRING,
    min_investment: DataTypes.DECIMAL(15, 2),
    status: DataTypes.STRING
  }),
  FundWallet: createModel('fund_wallets', {
    user_id: DataTypes.UUID,
    balance: DataTypes.DECIMAL(15, 2),
    currency: DataTypes.STRING,
    status: DataTypes.STRING
  }),
  FundNotification: createModel('fund_notifications', {
    user_id: DataTypes.UUID,
    fund_id: DataTypes.UUID,
    message: DataTypes.TEXT,
    type: DataTypes.STRING,
    is_read: DataTypes.BOOLEAN
  }),
  FundWithdrawalRequest: createModel('fund_withdrawal_requests', {
    user_id: DataTypes.UUID,
    wallet_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(15, 2),
    status: { type: DataTypes.STRING, defaultValue: 'pending' },
    bank_details: DataTypes.JSON,
    processed_at: DataTypes.DATE
  }),
  FundPayoutRequest: createModel('fund_payout_requests', {
    user_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(15, 2),
    status: { type: DataTypes.STRING, defaultValue: 'pending' },
    payout_method: DataTypes.STRING,
    processed_at: DataTypes.DATE
  }),
  FundInvoice: createModel('fund_invoices', {
    user_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(15, 2),
    status: { type: DataTypes.STRING, defaultValue: 'pending' },
    invoice_number: DataTypes.STRING,
    due_date: DataTypes.DATE,
    paid_at: DataTypes.DATE
  }),

  // User Profile & Trust
  TrustScoreLog: createModel('trust_score_logs', {
    user_id: DataTypes.UUID,
    score: DataTypes.INTEGER,
    previous_score: DataTypes.INTEGER,
    reason: DataTypes.TEXT,
    action_type: DataTypes.STRING
  }),
  Advisor: createModel('advisors', {
    user_id: DataTypes.UUID,
    // The UI reads `display_name` in 28 places and `name` in none; `name` is
    // retained so existing rows keep their value.
    name: DataTypes.STRING,
    display_name: DataTypes.STRING,
    avatar_url: DataTypes.STRING,
    profile_image_url: DataTypes.STRING,
    bio: DataTypes.TEXT,
    rating: DataTypes.DECIMAL(3, 2),
    total_clients: DataTypes.INTEGER,
    total_earnings: DataTypes.DECIMAL(15, 2),
    specialization: DataTypes.JSON,
    status: { type: DataTypes.STRING, defaultValue: 'pending_approval' }, // pending_approval | approved | rejected | suspended
    verified: DataTypes.BOOLEAN,
    // SEBI registration is a regulatory requirement for Indian advisors and
    // drives the admin approval queue.
    sebi_registration_number: DataTypes.STRING,
    sebi_document_url: DataTypes.STRING,
    rejection_reason: DataTypes.TEXT,
    follower_count: { type: DataTypes.INTEGER, defaultValue: 0 },
    success_rate: DataTypes.DECIMAL(5, 2)
  }),
  PortfolioManager: createModel('portfolio_managers', {
    user_id: DataTypes.UUID,
    display_name: DataTypes.STRING,
    sebi_registration_number: DataTypes.STRING,
    bio: DataTypes.TEXT,
    status: { type: DataTypes.STRING, defaultValue: 'pending_approval' },
    profile_image_url: DataTypes.STRING,
    total_aum: DataTypes.DECIMAL(15, 2),
    active_clients: DataTypes.INTEGER,
    years_experience: DataTypes.INTEGER,
    is_featured: DataTypes.BOOLEAN
  }),
  UserInvestment: createModel('user_investments', {
    user_id: DataTypes.UUID,
    stock_symbol: DataTypes.STRING,
    quantity: DataTypes.DECIMAL(15, 4),
    avg_price: DataTypes.DECIMAL(15, 4),
    current_value: DataTypes.DECIMAL(15, 2),
    profit_loss: DataTypes.DECIMAL(15, 2)
  }),
  PMClient: createModel('pm_clients', {
    user_id: DataTypes.UUID,
    pm_id: DataTypes.UUID,
    status: DataTypes.STRING,
    invested_amount: DataTypes.DECIMAL(15, 2),
    current_value: DataTypes.DECIMAL(15, 2),
    unrealized_pnl: DataTypes.DECIMAL(15, 2),
    account_number: DataTypes.STRING,
    risk_profile: DataTypes.STRING,
    joined_at: DataTypes.DATE
  }),
  PMHolding: createModel('pm_holdings', {
    client_id: DataTypes.UUID,
    stock_symbol: DataTypes.STRING,
    stock_name: DataTypes.STRING,
    quantity: DataTypes.DECIMAL(15, 4),
    avg_buy_price: DataTypes.DECIMAL(15, 4),
    current_price: DataTypes.DECIMAL(15, 4),
    current_value: DataTypes.DECIMAL(15, 2),
    unrealized_pnl: DataTypes.DECIMAL(15, 2),
    allocation_percent: DataTypes.DECIMAL(5, 2)
  }),
  PMInvoice: createModel('pm_invoices', {
    client_id: DataTypes.UUID,
    invoice_number: DataTypes.STRING,
    period_start: DataTypes.DATE,
    period_end: DataTypes.DATE,
    total_amount: DataTypes.DECIMAL(15, 2),
    status: DataTypes.STRING,
    generated_at: DataTypes.DATE,
    due_date: DataTypes.DATE,
    paid_at: DataTypes.DATE
  }),
  PMStrategy: createModel('pm_strategies', {
    pm_id: DataTypes.UUID,
    strategy_name: DataTypes.STRING,
    description: DataTypes.TEXT,
    risk_level: DataTypes.STRING,
    min_investment: DataTypes.DECIMAL(15, 2),
    total_aum: DataTypes.DECIMAL(15, 2),
    is_active: DataTypes.BOOLEAN
  }),
  PMTradeOrder: createModel('pm_trade_orders', {
    pm_id: DataTypes.UUID,
    strategy_id: DataTypes.UUID,
    stock_symbol: DataTypes.STRING,
    order_type: DataTypes.STRING,
    quantity: DataTypes.DECIMAL(15, 4),
    price: DataTypes.DECIMAL(15, 4),
    status: DataTypes.STRING,
    executed_at: DataTypes.DATE
  }),

  // Investors
  Investor: createModel('investors', {
    user_id: DataTypes.UUID,
    name: DataTypes.STRING,
    type: DataTypes.STRING,
    status: DataTypes.STRING,
    investment_amount: DataTypes.DECIMAL(15, 2),
    risk_profile: DataTypes.STRING
  }),
  InvestmentRequest: createModel('investment_requests', {
    user_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(15, 2),
    status: DataTypes.STRING,
    investment_type: DataTypes.STRING,
    notes: DataTypes.TEXT
  }),
  InvestorRequest: createModel('investor_requests', {
    user_id: DataTypes.UUID,
    investor_type: DataTypes.STRING,
    status: DataTypes.STRING,
    documents: DataTypes.JSON
  }),

  // Events
  Event: createModel('events', {
    title: DataTypes.STRING,
    description: DataTypes.TEXT,
    start_date: DataTypes.DATE,
    end_date: DataTypes.DATE,
    location: DataTypes.STRING,
    venue: DataTypes.STRING,
    image_url: DataTypes.STRING,
    status: DataTypes.STRING,
    organizer_id: DataTypes.UUID,
    max_attendees: DataTypes.INTEGER,
    ticket_price: DataTypes.DECIMAL(10, 2),
    category: DataTypes.STRING,
    is_featured: DataTypes.BOOLEAN,
    is_online: DataTypes.BOOLEAN,
    meeting_link: DataTypes.STRING
  }),
  EventTicket: createModel('event_tickets', {
    event_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    ticket_type: DataTypes.STRING,
    price: DataTypes.DECIMAL(10, 2),
    status: DataTypes.STRING,
    qr_code: DataTypes.STRING,
    seat_number: DataTypes.STRING
  }),
  EventAttendee: createModel('event_attendees', {
    event_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    status: DataTypes.STRING,
    checked_in: DataTypes.BOOLEAN,
    checked_in_at: DataTypes.DATE,
    ticket_id: DataTypes.UUID
  }),
  EventReview: createModel('event_reviews', {
    event_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    rating: DataTypes.INTEGER,
    comment: DataTypes.TEXT,
    is_verified: DataTypes.BOOLEAN
  }),
  EventCommissionTracking: createModel('event_commission_tracking', {
    event_id: DataTypes.UUID,
    referrer_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(10, 2),
    status: DataTypes.STRING,
    paid_at: DataTypes.DATE
  }),
  RefundRequest: createModel('refund_requests', {
    ticket_id: DataTypes.UUID, // Can be null if subscription refund
    user_id: DataTypes.UUID,
    event_id: DataTypes.UUID, // Can be null
    subscription_id: DataTypes.UUID, // Added for subscription refunds
    payment_id: DataTypes.UUID, // Legacy column, retained for existing rows
    transaction_id: DataTypes.STRING, // Original Payment ID
    transaction_type: { type: DataTypes.STRING, defaultValue: 'subscription' }, // event_ticket | subscription
    razorpay_refund_id: DataTypes.STRING, // Razorpay Refund ID
    reason: DataTypes.TEXT,
    status: { type: DataTypes.STRING, defaultValue: 'pending' }, // pending, approved, rejected, completed
    refund_amount: DataTypes.DECIMAL(10, 2),
    amount: DataTypes.DECIMAL(15, 2), // Legacy column, retained for existing rows
    admin_notes: DataTypes.TEXT,
    processed_at: DataTypes.DATE,
    processed_by: DataTypes.UUID
  }),
  EventCheckIn: createModel('event_check_ins', {
    event_id: DataTypes.UUID,
    attendee_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    checked_in_at: DataTypes.DATE,
    checked_in_by: DataTypes.UUID
  }),
  EventPromoCode: createModel('event_promo_codes', {
    event_id: DataTypes.UUID,
    code: DataTypes.STRING,
    discount_percent: DataTypes.INTEGER,
    discount_amount: DataTypes.DECIMAL(10, 2),
    max_uses: DataTypes.INTEGER,
    uses_count: DataTypes.INTEGER,
    expires_at: DataTypes.DATE,
    is_active: DataTypes.BOOLEAN
  }),
  EventReminder: createModel('event_reminders', {
    event_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    remind_at: DataTypes.DATE,
    reminder_type: DataTypes.STRING,
    is_sent: DataTypes.BOOLEAN
  }),
  EventFeedback: createModel('event_feedback', {
    event_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    feedback: DataTypes.TEXT,
    rating: DataTypes.INTEGER,
    category: DataTypes.STRING
  }),
  EventOrganizer: createModel('event_organizers', {
    user_id: DataTypes.UUID,
    name: DataTypes.STRING,
    company_name: DataTypes.STRING,
    status: DataTypes.STRING,
    verified: DataTypes.BOOLEAN,
    total_events: DataTypes.INTEGER
  }),

  // FinInfluencers & Courses
  FinInfluencer: createModel('finfluencers', {
    user_id: DataTypes.UUID,
    name: DataTypes.STRING,
    avatar_url: DataTypes.STRING,
    bio: DataTypes.TEXT,
    follower_count: DataTypes.INTEGER,
    status: { type: DataTypes.STRING, defaultValue: 'pending_approval' },
    is_featured: DataTypes.BOOLEAN,
    social_links: DataTypes.JSON,
    specialization: DataTypes.JSON,
    rating: DataTypes.DECIMAL(3, 2),
    total_subscribers: DataTypes.INTEGER
  }),
  // Educators. The /Educators page reads this entity and had no model or route
  // behind it, so Educator.filter() always came back empty and the page fell
  // back to three fabricated instructors. Field names follow what the UI reads.
  Educator: createModel('educators', {
    user_id: DataTypes.UUID,
    display_name: DataTypes.STRING,
    bio: DataTypes.TEXT,
    profile_image_url: DataTypes.STRING,
    specialization: DataTypes.JSON,
    certification: DataTypes.JSON,
    social_links: DataTypes.JSON,
    course_price_range: DataTypes.JSON,
    teaching_style: DataTypes.STRING,
    experience_years: DataTypes.INTEGER,
    // Credibility signals shown to learners: derived or admin-set, never
    // writable by the educator themselves (see protectedFields on the route).
    student_count: { type: DataTypes.INTEGER, defaultValue: 0 },
    success_rate: DataTypes.DECIMAL(5, 2),
    rating: DataTypes.DECIMAL(3, 2),
    verified: { type: DataTypes.BOOLEAN, defaultValue: false },
    status: DataTypes.STRING,          // pending | approved | rejected | suspended
    rejection_reason: DataTypes.TEXT
  }),
  Course: createModel('courses', {
    title: DataTypes.STRING,
    description: DataTypes.TEXT,
    instructor_id: DataTypes.UUID,
    price: DataTypes.DECIMAL(10, 2),
    status: DataTypes.STRING,
    category: DataTypes.STRING,
    is_featured: DataTypes.BOOLEAN,
    enrollment_count: DataTypes.INTEGER,
    thumbnail_url: DataTypes.STRING,
    duration_hours: DataTypes.INTEGER,
    level: DataTypes.STRING,
    syllabus: DataTypes.JSON,
    rating: DataTypes.DECIMAL(3, 2)
  }),
  CourseEnrollment: createModel('course_enrollments', {
    course_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    status: DataTypes.STRING,
    progress: DataTypes.INTEGER,
    enrolled_at: DataTypes.DATE,
    completed_at: DataTypes.DATE,
    certificate_url: DataTypes.STRING
  }),
  InfluencerPost: createModel('influencer_posts', {
    influencer_id: DataTypes.UUID,
    content: DataTypes.TEXT,
    media_urls: DataTypes.JSON,
    status: DataTypes.STRING,
    likes_count: DataTypes.INTEGER,
    comments_count: DataTypes.INTEGER,
    shares_count: DataTypes.INTEGER,
    is_pinned: DataTypes.BOOLEAN
  }),

  // Revenue & Payouts
  RevenueTransaction: createModel('revenue_transactions', {
    user_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(15, 2),
    type: DataTypes.STRING,
    status: DataTypes.STRING,
    source: DataTypes.STRING,
    reference_id: DataTypes.UUID,
    description: DataTypes.TEXT
  }),
  PayoutRequest: createModel('payout_requests', {
    user_id: DataTypes.UUID,
    entity_id: DataTypes.UUID,  // Missing field causing error
    entity_type: DataTypes.STRING,  // Missing field causing error
    amount: DataTypes.DECIMAL(15, 2),
    payment_method: DataTypes.STRING,
    payment_details: DataTypes.JSON,
    // pending | approved | paid | rejected | cancelled (see WithdrawalService)
    status: DataTypes.STRING,
    processed_at: DataTypes.DATE,
    processed_by: DataTypes.UUID,
    reference_number: DataTypes.STRING, // bank transfer reference, set at mark-paid
    // Advisor withdrawal workflow (migration 012)
    bank_account_id: DataTypes.UUID,
    bank_snapshot: DataTypes.JSON, // bank name / last4 / holder at request time; never the full number
    admin_notes: DataTypes.TEXT,
    rejection_reason: DataTypes.TEXT,
    approved_at: DataTypes.DATE,
    rejected_at: DataTypes.DATE,
    paid_at: DataTypes.DATE,
    cancelled_at: DataTypes.DATE
  }),
  // Advisor payout destinations. The full account number is stored only as
  // AES-256-GCM ciphertext (utils/bankCrypto.js) and is never serialised.
  AdvisorBankAccount: createModel('advisor_bank_accounts', {
    user_id: DataTypes.UUID,
    account_holder_name: DataTypes.STRING,
    bank_name: DataTypes.STRING,
    account_number_encrypted: DataTypes.TEXT,
    account_last4: DataTypes.STRING(4),
    ifsc: DataTypes.STRING(11),
    account_type: { type: DataTypes.STRING, defaultValue: 'savings' }, // savings | current
    is_primary: { type: DataTypes.BOOLEAN, defaultValue: false },
    status: { type: DataTypes.STRING, defaultValue: 'active' }, // active | disabled | removed
    verified_at: DataTypes.DATE,
    // When number / IFSC / holder last changed; withdrawals wait 24h after this.
    destination_changed_at: DataTypes.DATE
  }),

  // Moderation & Compliance
  FundTransaction: createModel('fund_transactions', {
    user_id: DataTypes.UUID,
    fund_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(15, 2),
    transaction_type: DataTypes.STRING,
    status: DataTypes.STRING,
    payment_intent_id: DataTypes.STRING,
    transaction_id: DataTypes.STRING,
    metadata: DataTypes.JSON,
    description: DataTypes.TEXT,
    currency: DataTypes.STRING,
    source: DataTypes.STRING,
    completed_at: DataTypes.DATE  // Added for order by clause
  }),
  ModerationLog: createModel('moderation_logs', {
    moderator_id: DataTypes.UUID,
    user_id: DataTypes.UUID, // Offending user
    action: DataTypes.STRING,
    target_type: DataTypes.STRING,
    target_id: DataTypes.UUID,
    violation_type: DataTypes.STRING,
    message_content: DataTypes.TEXT,
    reason: DataTypes.TEXT,
    severity: DataTypes.STRING,
    status: DataTypes.STRING,
    admin_reviewed: { type: DataTypes.BOOLEAN, defaultValue: false }
  }),
  ContactInquiry: createModel('contact_inquiries', {
    name: DataTypes.STRING,
    email: DataTypes.STRING,
    phone: DataTypes.STRING,
    subject: DataTypes.STRING,
    message: DataTypes.TEXT,
    status: DataTypes.STRING,
    assigned_to: DataTypes.UUID,
    resolved_at: DataTypes.DATE
  }),
  Feedback: createModel('feedback', {
    user_id: DataTypes.UUID,
    type: DataTypes.STRING,
    category: DataTypes.STRING,
    content: DataTypes.TEXT,
    status: DataTypes.STRING,
    rating: DataTypes.INTEGER
  }),

  // Subscriptions & Payments
  // Subscriptions & Payments
  PromoCode: createModel('promo_codes', {
    code: { type: DataTypes.STRING, unique: 'promo_codes_code_uk', allowNull: false },
    discount_percent: DataTypes.INTEGER, // If percentage-based
    discount_amount: DataTypes.DECIMAL(10, 2), // If fixed amount
    max_uses: DataTypes.INTEGER, // Global limit
    uses_count: { type: DataTypes.INTEGER, defaultValue: 0 },
    expires_at: DataTypes.DATE,
    is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
    applicable_to: DataTypes.JSON, // Array of plan IDs or 'all'
    min_order_amount: DataTypes.DECIMAL(10, 2),
    one_time_per_user: { type: DataTypes.BOOLEAN, defaultValue: false }, // If true, user can use only once
    applies_to_renewal: { type: DataTypes.BOOLEAN, defaultValue: true }, // If true, discount applies to renewals too
    // Migration 027. A 100% code that grants a lifetime plan; optional user / role restriction (NULL or [] = everyone).
    grants_lifetime: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    allowed_user_ids: DataTypes.JSON,
    allowed_roles: DataTypes.JSON,
    created_by: DataTypes.UUID // Admin ID who created
  }),
  SubscriptionTransaction: createModel('subscription_transactions', {
    subscription_id: DataTypes.UUID,
    user_id: DataTypes.UUID, // Link to user for easier querying
    invoice_id: DataTypes.UUID, // Link to invoice
    amount: DataTypes.DECIMAL(10, 2),
    status: DataTypes.STRING, // success, failed, pending, refunded, partially_refunded
    payment_method: DataTypes.STRING,
    // Razorpay payment id (refunds: refund id). Unique so a payment is recorded once,
    // whatever the race; migration 013 adds this same index (same name, so sync({alter}) will not add a second one) to existing databases
    // (sync() does not alter an existing table). NULLs may repeat.
    transaction_id: { type: DataTypes.STRING, unique: 'uq_subscription_txn_payment' },
    razorpay_order_id: DataTypes.STRING,
    coupon_used: DataTypes.STRING, // Code of coupon used
    discount_applied: DataTypes.DECIMAL(10, 2),
    transaction_type: { type: DataTypes.STRING, defaultValue: 'charge' }, // charge, refund
    date: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    metadata: DataTypes.JSON // Store extra razorpay validation info
  }),
  Subscription: createModel('subscriptions', {
    user_id: DataTypes.UUID,
    plan_id: DataTypes.UUID,
    status: DataTypes.STRING, // active, cancelled, expired, past_due
    finfluencer_id: DataTypes.UUID,
    advisor_id: DataTypes.UUID,
    type: DataTypes.STRING,
    plan_type: DataTypes.STRING,
    start_date: DataTypes.DATE,
    end_date: DataTypes.DATE,
    auto_renew: { type: DataTypes.BOOLEAN, defaultValue: true },
    // Autopay and cancellation tracking
    cancelAtPeriodEnd: { type: DataTypes.BOOLEAN, defaultValue: false },
    cancellation_reason: DataTypes.TEXT,
    cancellation_date: DataTypes.DATE,
    // Billing tracking
    last_payment_date: DataTypes.DATE,
    next_billing_date: DataTypes.DATE,
    billing_cycle: DataTypes.STRING, // 'monthly' or 'annually'
    // Payment method storage
    payment_method_id: DataTypes.STRING,
    razorpay_subscription_id: DataTypes.STRING,
    // Redirect flow
    redirect_url: DataTypes.STRING,
    // Lifetime plans (migration 027): end_date is the 9999-12-31 sentinel, auto_renew false.
    is_lifetime: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    granted_by: DataTypes.UUID, // admin user id; NULL for coupon grants
    grant_source: DataTypes.STRING(20) // 'admin' | 'coupon'
  }),
  SubscriptionPlan: createModel('subscription_plans', {
    name: DataTypes.STRING,
    price: DataTypes.DECIMAL(10, 2),  // Keep for backward compatibility
    price_monthly: DataTypes.DECIMAL(10, 2),  // NEW
    price_annually: DataTypes.DECIMAL(10, 2),  // NEW
    interval: DataTypes.STRING,
    features: DataTypes.JSON,
    description: DataTypes.TEXT,
    is_active: DataTypes.BOOLEAN,
    is_system_plan: DataTypes.BOOLEAN,  // NEW - prevents deletion of core plans
    trial_days: DataTypes.INTEGER,
    advisor_id: DataTypes.UUID,
    finfluencer_id: DataTypes.UUID,
    // The advisor UI speaks "monthly"/"yearly"; the column stores month/year.
    // Derived, not a column, so there is no schema change.
    billing_interval: {
      type: DataTypes.VIRTUAL,
      get() {
        const i = String(this.getDataValue('interval') || 'month').toLowerCase();
        return /^year/.test(i) ? 'yearly' : /^quarter/.test(i) ? 'quarterly' : 'monthly';
      },
    },
  }),
  Invoice: createModel('invoices', {
    invoice_number: DataTypes.STRING, // INV-YYYYMM-0001
    user_id: DataTypes.UUID,
    subscription_id: DataTypes.UUID, // Can be null if one-off
    plan_name: DataTypes.STRING,
    amount: DataTypes.DECIMAL(10, 2), // Subtotal
    discount: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0.00 },
    tax: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0.00 },
    total_amount: DataTypes.DECIMAL(10, 2), // Grand Total
    currency: { type: DataTypes.STRING, defaultValue: 'INR' },
    status: { type: DataTypes.STRING, defaultValue: 'pending' }, // paid, pending, void, refunded
    payment_method: DataTypes.STRING,
    transaction_id: DataTypes.STRING,
    billing_period_start: DataTypes.DATE,
    billing_period_end: DataTypes.DATE,
    issued_date: DataTypes.DATE,
    due_date: DataTypes.DATE,
    paid_date: DataTypes.DATE,
    pdf_url: DataTypes.STRING,
    email_sent: { type: DataTypes.BOOLEAN, defaultValue: false },
    notes: DataTypes.TEXT
  }),
  AdvisorPost: createModel('advisor_posts', {
    advisor_id: DataTypes.UUID,
    // Columns below the first block arrive with migration 014; before that the
    // API silently dropped title/symbol/targets and could not gate content.
    title: DataTypes.STRING(200),
    content: DataTypes.TEXT,
    stock_symbol: DataTypes.STRING(32),
    post_type: DataTypes.STRING(32),
    recommendation_type: DataTypes.STRING(16), // buy | sell | hold
    target_price: DataTypes.DECIMAL(15, 4),
    stop_loss: DataTypes.DECIMAL(15, 4),
    time_horizon: DataTypes.STRING(64),
    // 'public' = everyone; 'subscribers' = active subscribers of this advisor,
    // optionally narrowed to required_plan_id and dearer plans.
    visibility: { type: DataTypes.STRING(16), defaultValue: 'subscribers' },
    required_plan_id: DataTypes.UUID,
    notified_at: DataTypes.DATE, // set when subscribers were told about the post (once)
    media_urls: DataTypes.JSON,
    status: DataTypes.STRING, // draft | published
    likes_count: DataTypes.INTEGER,
    comments_count: DataTypes.INTEGER,
    is_pinned: DataTypes.BOOLEAN
  }),

  // Polls & Community
  Poll: createModel('polls', {
    chat_room_id: DataTypes.UUID,
    created_by: DataTypes.UUID, // Standardized field for poll creator
    created_by_role: DataTypes.STRING, // User role who created poll
    question: DataTypes.STRING, // Legacy field
    title: DataTypes.STRING, // New field - poll title
    description: DataTypes.TEXT, // Poll description
    stock_symbol: DataTypes.STRING, // Stock ticker symbol
    poll_type: DataTypes.STRING, // Type: buy_sell_hold, price_prediction, etc.
    target_price: DataTypes.DECIMAL(10, 2), // Target price for predictions
    options: { type: DataTypes.JSON, defaultValue: [] }, // Poll options array
    votes: { type: DataTypes.JSON, defaultValue: {} }, // Vote counts object
    total_votes: { type: DataTypes.INTEGER, defaultValue: 0 },
    // Legacy vote count fields for backward compatibility
    bullish_votes: { type: DataTypes.INTEGER, defaultValue: 0 },
    bearish_votes: { type: DataTypes.INTEGER, defaultValue: 0 },
    neutral_votes: { type: DataTypes.INTEGER, defaultValue: 0 },
    buy_votes: { type: DataTypes.INTEGER, defaultValue: 0 },
    sell_votes: { type: DataTypes.INTEGER, defaultValue: 0 },
    hold_votes: { type: DataTypes.INTEGER, defaultValue: 0 },
    yes_votes: { type: DataTypes.INTEGER, defaultValue: 0 },
    no_votes: { type: DataTypes.INTEGER, defaultValue: 0 },
    status: { type: DataTypes.STRING, defaultValue: 'active' },
    expires_at: DataTypes.DATE,
    is_anonymous: { type: DataTypes.BOOLEAN, defaultValue: false },
    allow_multiple: { type: DataTypes.BOOLEAN, defaultValue: false },
    is_premium: { type: DataTypes.BOOLEAN, defaultValue: false }, // Premium poll flag
    is_active: { type: DataTypes.BOOLEAN, defaultValue: true }, // Active status
    image_url: DataTypes.STRING, // Poll image
    confidence_score: DataTypes.INTEGER, // Confidence level
    creation_source: DataTypes.STRING, // Source: admin_panel, chat, etc.
    created_by_admin: { type: DataTypes.BOOLEAN, defaultValue: false }, // Created by admin flag
    is_boosted: { type: DataTypes.BOOLEAN, defaultValue: false }, // Boosted poll flag
    boost_expires_at: DataTypes.DATE, // When boost expires
    boosted_by: DataTypes.UUID // User who boosted the poll
  }),
  PollVote: createModel('poll_votes', {
    poll_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    option_index: DataTypes.INTEGER,
    voted_at: DataTypes.DATE
  }),

  // Referrals
  Referral: createModel('referrals', {
    referrer_id: DataTypes.UUID,
    referred_id: DataTypes.UUID,
    code: DataTypes.STRING,
    status: DataTypes.STRING,
    reward_amount: DataTypes.DECIMAL(10, 2),
    reward_paid: DataTypes.BOOLEAN,
    converted_at: DataTypes.DATE
  }),
  ReferralBadge: createModel('referral_badges', {
    name: DataTypes.STRING,
    description: DataTypes.TEXT,
    required_referrals: DataTypes.INTEGER,
    image_url: DataTypes.STRING,
    reward_amount: DataTypes.DECIMAL(10, 2)
  }),

  // Chat & Messaging
  Message: createModel('messages', {
    chat_room_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    content: DataTypes.TEXT,
    is_pinned: DataTypes.BOOLEAN,
    reply_to_id: DataTypes.UUID,
    message_type: DataTypes.STRING,
    media_urls: DataTypes.JSON,
    is_edited: DataTypes.BOOLEAN,
    edited_at: DataTypes.DATE,
    is_deleted: DataTypes.BOOLEAN
  }),
  MessageReaction: createModel('message_reactions', {
    message_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    emoji: DataTypes.STRING
  }),
  MessageReadReceipt: createModel('message_read_receipts', {
    message_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    read_at: DataTypes.DATE
  }),
  ChatRoom: createModel('chat_rooms', {
    name: DataTypes.STRING,
    description: DataTypes.TEXT,
    stock_symbol: DataTypes.STRING,
    room_type: DataTypes.ENUM('general', 'stock_specific', 'sector', 'admin', 'premium', 'premium_admin'),
    is_public: DataTypes.BOOLEAN,
    is_premium: DataTypes.BOOLEAN,
    required_plan: DataTypes.STRING,
    admin_only_post: DataTypes.BOOLEAN,
    status: DataTypes.STRING,
    participant_count: DataTypes.INTEGER,
    owner_id: DataTypes.UUID,
    avatar_url: DataTypes.STRING,
    last_message_at: DataTypes.DATE,
    settings: DataTypes.JSON,
    vip_features_enabled: DataTypes.BOOLEAN
  }),
  ChatRoomParticipant: createModel('chat_room_participants', {
    chat_room_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    role: DataTypes.STRING,
    joined_at: DataTypes.DATE,
    muted: DataTypes.BOOLEAN,
    last_read_at: DataTypes.DATE
  }),
  Meeting: createModel('meetings', {
    chat_room_id: DataTypes.UUID,
    stock_symbol: DataTypes.STRING,
    meeting_url: DataTypes.STRING,
    status: DataTypes.STRING,
    start_time: DataTypes.DATE,
    end_time: DataTypes.DATE,
    participant_count: DataTypes.INTEGER,
    max_participants: DataTypes.INTEGER,
    host_id: DataTypes.UUID,
    recording_url: DataTypes.STRING,
    title: DataTypes.STRING,
    description: DataTypes.TEXT
  }),
  TypingIndicator: createModel('typing_indicators', {
    chat_room_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    is_typing: DataTypes.BOOLEAN,
    last_typed_at: DataTypes.DATE
  }),

  // News & Content
  News: createModel('news', {
    title: DataTypes.STRING,
    content: DataTypes.TEXT,
    summary: DataTypes.TEXT,
    category: DataTypes.STRING,
    stock_symbols: DataTypes.STRING,
    tags: DataTypes.STRING,
    status: DataTypes.STRING,
    published_at: DataTypes.DATE,
    author_id: DataTypes.UUID,
    image_url: DataTypes.STRING,
    source: DataTypes.STRING,
    url: DataTypes.STRING, // canonical article link from the provider
    views_count: DataTypes.INTEGER
  }),

  // Notifications
  Notification: createModel('notifications', {
    user_id: DataTypes.UUID,
    type: DataTypes.STRING,
    title: DataTypes.STRING,
    message: DataTypes.TEXT,
    is_read: DataTypes.BOOLEAN,
    data: DataTypes.JSON,
    action_url: DataTypes.STRING,
    priority: DataTypes.STRING
  }),
  NotificationSetting: createModel('notification_settings', {
    user_id: DataTypes.UUID,
    email_enabled: DataTypes.BOOLEAN,
    push_enabled: DataTypes.BOOLEAN,
    sms_enabled: DataTypes.BOOLEAN,
    preferences: DataTypes.JSON
  }),

  // Platform Settings
  PlatformSetting: createModel('platform_settings', {
    key: DataTypes.STRING,
    value: DataTypes.TEXT,
    type: DataTypes.STRING,
    description: DataTypes.TEXT
  }),
  EntityConfig: createModel('entity_configs', {
    entity_type: DataTypes.STRING,
    config: DataTypes.JSON,
    updated_by: DataTypes.UUID,
    is_active: DataTypes.BOOLEAN
  }),

  // Audit & Modules
  AuditLog: createModel('audit_logs', {
    user_id: DataTypes.UUID,
    action: DataTypes.STRING,
    entity_type: DataTypes.STRING,
    entity_id: DataTypes.UUID,
    old_data: DataTypes.JSON,
    new_data: DataTypes.JSON,
    description: DataTypes.TEXT,
    ip_address: DataTypes.STRING,
    user_agent: DataTypes.STRING
  }),
  ModuleApprovalRequest: createModel('module_approval_requests', {
    module_name: DataTypes.STRING,
    requested_by: DataTypes.UUID,
    status: DataTypes.STRING,
    approved_by: DataTypes.UUID,
    approved_at: DataTypes.DATE,
    rejection_reason: DataTypes.TEXT
  }),

  // Reviews
  Review: createModel('reviews', {
    user_id: DataTypes.UUID,
    entity_type: DataTypes.STRING,
    entity_id: DataTypes.UUID,
    rating: DataTypes.INTEGER,
    title: DataTypes.STRING,
    content: DataTypes.TEXT,
    status: DataTypes.STRING,
    is_verified: DataTypes.BOOLEAN,
    helpful_count: DataTypes.INTEGER
  }),

  // Advisor Related
  AdvisorRecommendation: createModel('advisor_recommendations', {
    advisor_id: DataTypes.UUID,
    stock_symbol: DataTypes.STRING,
    action: DataTypes.STRING,
    target_price: DataTypes.DECIMAL(15, 4),
    stop_loss: DataTypes.DECIMAL(15, 4),
    reason: DataTypes.TEXT,
    status: DataTypes.STRING,
    confidence: DataTypes.INTEGER,
    timeframe: DataTypes.STRING
  }),
  AdvisorPledgeCommission: createModel('advisor_pledge_commissions', {
    advisor_id: DataTypes.UUID,
    pledge_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(10, 2),
    status: DataTypes.STRING,
    paid_at: DataTypes.DATE
  }),

  // Ads & Campaigns
  AdCampaign: createModel('ad_campaigns', {
    advertiser_id: DataTypes.UUID,
    name: DataTypes.STRING,
    title: DataTypes.STRING,
    description: DataTypes.TEXT,
    creative_url: DataTypes.STRING(500),
    cta_link: DataTypes.STRING(500),
    billing_model: { type: DataTypes.STRING(30), defaultValue: 'cpc' },
    cpc_rate: DataTypes.DECIMAL(10, 2),
    weekly_fee: DataTypes.DECIMAL(15, 2),
    monthly_fee: DataTypes.DECIMAL(15, 2),
    total_budget: DataTypes.DECIMAL(15, 2),
    daily_budget: DataTypes.DECIMAL(15, 2),
    budget: DataTypes.DECIMAL(15, 2),
    spent: { type: DataTypes.DECIMAL(15, 2), defaultValue: 0 },
    revenue_generated: { type: DataTypes.DECIMAL(15, 2), defaultValue: 0 },
    status: { type: DataTypes.STRING(30), defaultValue: 'pending' },
    start_date: DataTypes.DATE,
    end_date: DataTypes.DATE,
    priority: { type: DataTypes.INTEGER, defaultValue: 0 },
    target_audience: DataTypes.JSON,
    target_sectors: DataTypes.JSON,
    target_stocks: DataTypes.JSON,
    placement_locations: DataTypes.JSON,
    display_frequency: { type: DataTypes.INTEGER, defaultValue: 1 },
    visibility_rules: DataTypes.JSON,
    creative_urls: DataTypes.JSON,
    rejection_reason: DataTypes.TEXT,
    impressions: { type: DataTypes.INTEGER, defaultValue: 0 },
    clicks: { type: DataTypes.INTEGER, defaultValue: 0 }
  }),
  AdTransaction: createModel('ad_transactions', {
    campaign_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(10, 2),
    type: DataTypes.STRING,
    description: DataTypes.TEXT
  }),
  CampaignBilling: createModel('campaign_billing', {
    campaign_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(15, 2),
    status: DataTypes.STRING,
    invoice_number: DataTypes.STRING,
    due_date: DataTypes.DATE,
    paid_at: DataTypes.DATE,
    timestamp: DataTypes.DATE
  }),
  Vendor: createModel('vendors', {
    name: DataTypes.STRING,
    category: DataTypes.STRING,
    status: DataTypes.STRING,
    contact_email: DataTypes.STRING,
    contact_phone: DataTypes.STRING,
    address: DataTypes.TEXT,
    logo_url: DataTypes.STRING,
    verified: DataTypes.BOOLEAN
  }),

  // Alerts
  AlertConfiguration: createModel('alert_configurations', {
    user_id: DataTypes.UUID,
    alert_type: DataTypes.STRING,
    conditions: DataTypes.JSON,
    is_active: DataTypes.BOOLEAN,
    notification_channels: DataTypes.JSON
  }),
  AlertSetting: createModel('alert_settings', {
    user_id: DataTypes.UUID,
    stock_symbol: DataTypes.STRING,
    alert_type: DataTypes.STRING,
    price_above: DataTypes.DECIMAL(15, 4),
    price_below: DataTypes.DECIMAL(15, 4),
    percent_change: DataTypes.DECIMAL(5, 2),
    volume_threshold: DataTypes.BIGINT,
    is_active: DataTypes.BOOLEAN,
    notification_email: DataTypes.BOOLEAN,
    notification_push: DataTypes.BOOLEAN,
    notification_sms: DataTypes.BOOLEAN,
    last_triggered_at: DataTypes.DATE
  }),

  // Watchlist & Portfolio
  Watchlist: createModel('watchlists', {
    user_id: DataTypes.UUID,
    name: DataTypes.STRING,
    stocks: DataTypes.JSON,
    is_default: DataTypes.BOOLEAN
  }),
  Portfolio: createModel('portfolios', {
    user_id: DataTypes.UUID,
    name: DataTypes.STRING,
    description: DataTypes.TEXT,
    total_value: DataTypes.DECIMAL(15, 2),
    total_profit_loss: DataTypes.DECIMAL(15, 2),
    is_public: DataTypes.BOOLEAN
  }),
  PortfolioHolding: createModel('portfolio_holdings', {
    portfolio_id: DataTypes.UUID,
    stock_symbol: DataTypes.STRING,
    quantity: DataTypes.DECIMAL(15, 4),
    cost_basis: DataTypes.DECIMAL(15, 2),
    current_value: DataTypes.DECIMAL(15, 2),
    avg_buy_price: DataTypes.DECIMAL(15, 4),
    profit_loss: DataTypes.DECIMAL(15, 2)
  }),

  // Chatbots
  ChatBot: createModel('chat_bots', {
    name: DataTypes.STRING,
    type: DataTypes.STRING,
    description: DataTypes.TEXT,
    status: DataTypes.STRING,
    config: DataTypes.JSON,
    avatar_url: DataTypes.STRING,
    welcome_message: DataTypes.TEXT
  }),
  BotConversation: createModel('bot_conversations', {
    bot_id: DataTypes.UUID,
    user_id: DataTypes.UUID,
    session_id: DataTypes.STRING,
    role: DataTypes.STRING,
    message: DataTypes.TEXT,
    context: DataTypes.JSON
  }),

  // Reports & Analytics
  Report: createModel('reports', {
    user_id: DataTypes.UUID,
    type: DataTypes.STRING,
    name: DataTypes.STRING,
    params: DataTypes.JSON,
    status: DataTypes.STRING,
    result_url: DataTypes.STRING,
    completed_at: DataTypes.DATE,
    file_size: DataTypes.INTEGER,
    format: DataTypes.STRING
  }),
  AnalyticsEvent: createModel('analytics_events', {
    event_type: DataTypes.STRING,
    event_data: DataTypes.JSON,
    user_id: DataTypes.UUID,
    session_id: DataTypes.STRING,
    page_url: DataTypes.STRING,
    referrer: DataTypes.STRING,
    device_info: DataTypes.JSON
  }),

  // File Storage
  File: createModel('files', {
    user_id: DataTypes.UUID,
    filename: DataTypes.STRING,
    original_name: DataTypes.STRING,
    mime_type: DataTypes.STRING,
    size: DataTypes.INTEGER,
    path: DataTypes.STRING,
    url: DataTypes.STRING,
    entity_type: DataTypes.STRING,
    entity_id: DataTypes.UUID,
    is_public: DataTypes.BOOLEAN
  }),

  // Email Templates
  EmailTemplate: createModel('email_templates', {
    name: DataTypes.STRING,
    subject: DataTypes.STRING,
    body: DataTypes.TEXT,
    type: DataTypes.STRING,
    variables: DataTypes.JSON,
    is_active: DataTypes.BOOLEAN
  }),
  EmailLog: createModel('email_logs', {
    user_id: DataTypes.UUID,
    template_id: DataTypes.UUID,
    template_key: DataTypes.STRING(100),
    dedupe_key: DataTypes.STRING(255),
    to_email: DataTypes.STRING,
    subject: DataTypes.STRING,
    body: DataTypes.TEXT,
    status: DataTypes.STRING,
    sent_at: DataTypes.DATE,
    error_message: DataTypes.TEXT
  }),

  // Static Pages
  StaticPage: createModel('static_pages', {
    slug: DataTypes.STRING,
    title: DataTypes.STRING,
    content: DataTypes.TEXT,
    meta_title: DataTypes.STRING,
    meta_description: DataTypes.TEXT,
    status: DataTypes.STRING,
    published_at: DataTypes.DATE
  }),

  // Localization
  Localization: createModel('localizations', {
    key: DataTypes.STRING,
    language: DataTypes.STRING,
    value: DataTypes.TEXT,
    category: DataTypes.STRING
  }),

  // Session & Security
  UserSession: createModel('user_sessions', {
    user_id: DataTypes.UUID,
    token: DataTypes.STRING,
    device_info: DataTypes.JSON,
    ip_address: DataTypes.STRING,
    expires_at: DataTypes.DATE,
    is_active: DataTypes.BOOLEAN
  }),

  // Permissions
  Permission: createModel('permissions', {
    name: DataTypes.STRING,
    description: DataTypes.TEXT,
    module: DataTypes.STRING,
    action: DataTypes.STRING
  }),
  RolePermission: createModel('role_permissions', {
    role_id: DataTypes.UUID,
    permission_id: DataTypes.UUID
  }),

  // Commission Tracking
  CommissionTracking: createModel('commission_tracking', {
    user_id: DataTypes.UUID,
    advisor_id: DataTypes.UUID,
    pledge_id: DataTypes.UUID,
    event_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(15, 2),
    commission_type: DataTypes.STRING,
    status: { type: DataTypes.STRING, defaultValue: 'pending' },
    payout_method: DataTypes.STRING,
    processed_at: DataTypes.DATE,
    paid_at: DataTypes.DATE,
    metadata: DataTypes.JSON,
    // Payment id for server-created advisor commissions (unique; idempotency key).
    reference_id: DataTypes.STRING
  }),

  // Refund Request
  // Chat Room Management & Automation
  // Paid access to a single premium chat room, distinct from the platform-wide
  // Subscription. RoomAccessControl already checks for one of these before
  // granting entry to a paid room, and two superadmin panels list them, but no
  // model or table existed — so /api/chatrooms/subscriptions 404'd and the
  // Premium and Access panels in Chat Room Management came up empty.
  RoomSubscription: createModel('room_subscriptions', {
    user_id: DataTypes.UUID,
    room_id: DataTypes.UUID,
    status: { type: DataTypes.STRING, defaultValue: 'active' },
    start_date: DataTypes.DATE,
    expires_at: DataTypes.DATE,
    amount_paid: DataTypes.DECIMAL(15, 2),
    payment_reference: DataTypes.STRING
  }),
  RoomAutomation: createModel('room_automations', {
    chat_room_id: DataTypes.UUID,
    trigger_type: DataTypes.STRING, // e.g., 'user_join', 'time_schedule', 'keyword'
    action_type: DataTypes.STRING, // e.g., 'send_message', 'lock_room', 'ban_user'
    config: DataTypes.JSON, // Stores triggers/actions details
    is_active: DataTypes.BOOLEAN,
    created_by: DataTypes.UUID,
    last_triggered_at: DataTypes.DATE
  }),
  ModerationRule: createModel('moderation_rules', {
    chat_room_id: DataTypes.UUID, // Null for global rules
    name: DataTypes.STRING,
    rule_type: DataTypes.STRING, // 'keyword', 'sentiment', 'rate_limit'
    conditions: DataTypes.JSON, // e.g., { keywords: ['bad', 'worse'] }
    action: DataTypes.STRING, // 'block', 'flag', 'mute'
    sensitivity: DataTypes.INTEGER,
    is_active: DataTypes.BOOLEAN,
    created_by: DataTypes.UUID
  }),
  ChatInvite: createModel('chat_invites', {
    chat_room_id: DataTypes.UUID,
    code: DataTypes.STRING,
    created_by: DataTypes.UUID,
    max_uses: DataTypes.INTEGER,
    uses_count: { type: DataTypes.INTEGER, defaultValue: 0 },
    expires_at: DataTypes.DATE,
    is_active: DataTypes.BOOLEAN,
    role_to_assign: DataTypes.STRING // Role given to user joining via this invite
  }),
  VIPFeature: createModel('vip_features', {
    chat_room_id: DataTypes.UUID,
    feature_key: DataTypes.STRING, // 'exclusive_polls', 'live_stream', 'priority_support'
    is_enabled: DataTypes.BOOLEAN,
    config: DataTypes.JSON,
    min_trust_score: DataTypes.INTEGER,
    required_plan_tier: DataTypes.STRING
  }),

  // --- Commission settings ---------------------------------------------
  CommissionSettings: createModel('commission_settings', {
    entity_type: DataTypes.STRING,            // advisor | finfluencer | organizer
    commission_percent: DataTypes.DECIMAL(5, 2),
    flat_fee: DataTypes.DECIMAL(15, 2),
    currency: { type: DataTypes.STRING, defaultValue: 'INR' },
    is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
    updated_by: DataTypes.UUID
  }),

  // --- Role templates -------------------------------------------------
  RoleTemplate: createModel('role_templates', {
    name: DataTypes.STRING,
    description: DataTypes.TEXT,
    is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
    user_count: { type: DataTypes.INTEGER, defaultValue: 0 },
    created_by: DataTypes.UUID,
    created_by_name: DataTypes.STRING
  }),
  RoleTemplatePermission: createModel('role_template_permissions', {
    template_id: DataTypes.UUID,
    permission_id: DataTypes.UUID
  }),

  // --- Alert log ------------------------------------------------------
  AlertLog: createModel('alert_logs', {
    alert_type: DataTypes.STRING,
    severity: { type: DataTypes.STRING, defaultValue: 'info' }, // info | warning | critical
    message: DataTypes.TEXT,
    status: { type: DataTypes.STRING, defaultValue: 'open' },   // open | acknowledged | resolved
    entity_type: DataTypes.STRING,
    entity_id: DataTypes.UUID,
    triggered_at: DataTypes.DATE,
    resolved_at: DataTypes.DATE,
    resolved_by: DataTypes.UUID,
    metadata: DataTypes.JSON
  }),

  // --- Announcements --------------------------------------------------
  Announcement: createModel('announcements', {
    title: DataTypes.STRING,
    message: DataTypes.TEXT,
    type: { type: DataTypes.STRING, defaultValue: 'info' },     // info | warning | success
    priority: { type: DataTypes.STRING, defaultValue: 'normal' },
    target: { type: DataTypes.STRING, defaultValue: 'all' },    // all | premium | advisors
    target_audience: DataTypes.STRING(50),
    is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
    starts_at: DataTypes.DATE,
    ends_at: DataTypes.DATE,
    gradient: DataTypes.STRING(100),
    icon: DataTypes.STRING(50),
    animation: DataTypes.STRING(50),
    action_url: DataTypes.STRING(500),
    action_label: DataTypes.STRING(100),
    created_by: DataTypes.UUID,
    created_by_name: DataTypes.STRING
  }),
  AnnouncementDismissal: createModel('announcement_dismissals', {
    announcement_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: false },
    dismissed_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW }
  }),
  LifetimeCampaign: createModel('lifetime_campaigns', {
    name: { type: DataTypes.STRING(150), defaultValue: 'Early Member Lifetime Free Access' },
    is_enabled: { type: DataTypes.BOOLEAN, defaultValue: false },
    max_eligible_users: { type: DataTypes.INTEGER, defaultValue: 100 },
    eligible_count: { type: DataTypes.INTEGER, defaultValue: 0 },
    plan_id: DataTypes.UUID,
    start_date: DataTypes.DATE,
    end_date: DataTypes.DATE,
    updated_by: DataTypes.UUID
  }),

  // --- Financials -----------------------------------------------------
  Expense: createModel('expenses', {
    category: DataTypes.STRING,
    description: DataTypes.TEXT,
    amount: DataTypes.DECIMAL(15, 2),
    currency: { type: DataTypes.STRING, defaultValue: 'INR' },
    vendor: DataTypes.STRING,
    status: { type: DataTypes.STRING, defaultValue: 'recorded' },
    expense_date: DataTypes.DATE,
    recorded_by: DataTypes.UUID
  }),
  Income: createModel('income', {
    source: DataTypes.STRING,
    description: DataTypes.TEXT,
    amount: DataTypes.DECIMAL(15, 2),
    currency: { type: DataTypes.STRING, defaultValue: 'INR' },
    status: { type: DataTypes.STRING, defaultValue: 'recorded' },
    income_date: DataTypes.DATE,
    recorded_by: DataTypes.UUID
  }),
  // IndianAPI end-of-day snapshots (migration 029): one row per feed, normalised payload.
  MarketFeedSnapshot: createModel('market_feed_snapshots', {
    feed: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    payload: DataTypes.JSON,
    fetched_at: DataTypes.DATE,
    attempted_at: DataTypes.DATE,
    last_error: DataTypes.STRING(64),
  }),
  // Monthly external API request counter (migration 029), e.g. usage_key 'indianapi:2026-12'.
  ApiRequestUsage: createModel('api_request_usage', {
    usage_key: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  }),
  FinancialAuditLog: createModel('financial_audit_logs', {
    admin_id: DataTypes.UUID,
    admin_name: DataTypes.STRING,
    action: DataTypes.STRING,
    entity_type: DataTypes.STRING,
    entity_id: DataTypes.UUID,
    amount: DataTypes.DECIMAL(15, 2),
    details: DataTypes.JSON
  }),
};
