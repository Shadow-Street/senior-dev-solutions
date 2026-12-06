/** Shared constants for the Social Forum (API contract: docs/engineering/social-forum-plan.md section 7). */

const POST_TYPES = ['general_opinion', 'stock_analysis', 'bullish', 'bearish', 'news_update', 'educational', 'trading_idea'];
const EXCHANGES = ['NSE', 'BSE', 'NASDAQ', 'NYSE', 'OTHER'];
const VISIBILITIES = ['everyone', 'followers'];
const SORTS = ['hot', 'new', 'top', 'discussed'];
const TOP_WINDOWS = { day: 1, week: 7, month: 30, year: 365, all: null };
const COMMUNITY_TYPES = ['public', 'restricted'];

/** Reasons a member can pick, and the ModerationService reason each one is filed under. */
const REPORT_REASONS = ['spam', 'misleading', 'manipulation', 'harassment', 'private_info', 'other'];
const REPORT_REASON_MAP = {
  spam: 'spam',
  misleading: 'misinformation',
  manipulation: 'manipulation',
  harassment: 'harassment',
  private_info: 'personal_info',
  other: 'other',
};

const LIMITS = {
  title_max: 300,
  title_min: 3,
  body_max: 20000,
  comment_max: 5000,
  tags_max: 5,
  links_max: 5,
  attachments_max: 5,
  attachment_bytes: 5242880,
  community_name_max: 50,
  community_description_max: 500,
  community_rules_max: 10,
  bio_max: 500,
  interests_max: 10,
};

const MAX_COMMENT_DEPTH = 6; // top-level comments are depth 0
const INLINE_LEVELS = 3; // nested levels returned inline with a thread page
const INLINE_CHILDREN = 5; // children kept per parent before `more_children`
const MAX_PINNED_POSTS = 3;
const MAX_MODERATORS = 10;
const MAX_FAVOURITES = 30;
const MAX_COMMUNITIES_PER_USER = 10;

const HANDLE_RE = /^[a-z0-9_]{3,30}$/;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])$/;
const TAG_RE = /^[a-z0-9_]{1,30}$/;
const SYMBOL_RE = /^[A-Z0-9&.-]{1,20}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ADVISOR_LABEL = 'SEBI Registered Research Analyst';

const IMAGE_EXTS = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };
const DOCUMENT_EXTS = { '.pdf': 'application/pdf' };

const PERMANENT_BAN = new Date('9999-12-31T23:59:59.000Z');

/** The 14 official communities (seeded by migration 026 and ensured at first use). */
const OFFICIAL_COMMUNITIES = [
  ['pre-opening-commentary', 'Pre-Opening Commentary', 'Pre-market views, global cues and what to watch before the opening bell.'],
  ['hidden-gems', 'Hidden Gems', 'Under-the-radar companies and the research behind them. Share the reasoning, not tips.'],
  ['macro-views', 'Macro Views', 'Interest rates, inflation, currencies, policy and what they mean for markets.'],
  ['psychology-of-money', 'Psychology of Money', 'Behaviour, discipline and the mindset of investing.'],
  ['us-market', 'US Market', 'NYSE and NASDAQ stocks, ETFs and US market events.'],
  ['indian-market', 'Indian Market', 'NSE and BSE stocks, sectors, results and market moves.'],
  ['international-market', 'International Market', 'Markets beyond India and the US: Europe, Asia and emerging markets.'],
  ['technical-analysis', 'Technical Analysis', 'Charts, patterns, indicators and trading set-ups.'],
  ['fundamental-analysis', 'Fundamental Analysis', 'Financial statements, valuations and business quality.'],
  ['options-derivatives', 'Options & Derivatives', 'Futures, options strategies, hedging and risk management.'],
  ['ipo-discussions', 'IPO Discussions', 'Upcoming and listed IPOs, subscription data and listing views.'],
  ['commodities', 'Commodities', 'Gold, silver, crude oil, agri and metals.'],
  ['cryptocurrency', 'Cryptocurrency', 'Digital assets, blockchain and the regulation around them.'],
  ['miscellaneous', 'Miscellaneous', 'Everything else about investing that fits nowhere else.'],
].map(([slug, name, description]) => ({ slug, name, description }));

const DEFAULT_RULES = [
  { title: 'Be respectful', body: 'No abuse, harassment or personal attacks.' },
  { title: 'No tips or pump-and-dump calls', body: 'Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed.' },
  { title: 'Opinions are not advice', body: 'Community posts are user-generated and not personalised investment advice.' },
];

module.exports = {
  POST_TYPES, EXCHANGES, VISIBILITIES, SORTS, TOP_WINDOWS, COMMUNITY_TYPES,
  REPORT_REASONS, REPORT_REASON_MAP, LIMITS,
  MAX_COMMENT_DEPTH, INLINE_LEVELS, INLINE_CHILDREN, MAX_PINNED_POSTS, MAX_MODERATORS, MAX_FAVOURITES, MAX_COMMUNITIES_PER_USER,
  HANDLE_RE, SLUG_RE, TAG_RE, SYMBOL_RE, UUID_RE, ADVISOR_LABEL,
  IMAGE_EXTS, DOCUMENT_EXTS, PERMANENT_BAN, OFFICIAL_COMMUNITIES, DEFAULT_RULES,
};
