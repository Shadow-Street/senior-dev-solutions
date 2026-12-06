# Social Forum — analysis and implementation plan

Status: approved, in progress (2026-11-21). Tracker items: FORUM-1 … FORUM-12.

**Decisions (user, 2026-11-21):** any registered member can create communities (creator = owner/moderator); posts get upvote/downvote (score), comments get likes; posts publish immediately, posts tripping spam/link/pump-and-dump filters or from new accounts go to an approval queue (admin setting can switch to approve-everything); migration 026 may be applied to the LOCAL database after a backup.

## 1. Reference analysis (protocall.in/SocialForum, signed in, 2026-11-21)

Explored read-only: every feed, tab, dropdown, menu and dialog was opened and
cancelled; nothing was posted, liked, followed or reported.

**Platform.** Built on Base44. Entities seen in its API: `SocialOpinion`,
`SocialComment`, `SocialLike`, `SocialBookmark`, `SocialFollow`,
`SocialProfile`, `SocialCategory`, `SocialDraft` (+ `News` for Market buzz,
`Notification`).

**Signed out.** The page shows only "Join the conversation — Sign in to publish
opinions, follow investors and discuss stocks" and a Sign in button. Nothing is
public, nothing is indexable, URLs are `?id=` query strings. (Our version adds
the public, SEO-friendly forum the brief asks for.)

**Feed page `/SocialForum`** — three columns inside the dashboard shell, dark
theme, lime accents.
- Left: *Your feed* — All Opinions, My Favourites (bookmarks), Following,
  My Opinions, My Discussions (posts I commented on). *Categories* (14, each with
  a "Favourite" star): Pre-Opening Commentary, Hidden Gems, Macro Views,
  Psychology of Money, US Market, Indian Market, International Market,
  Technical Analysis, Fundamental Analysis, Options & Derivatives,
  IPO Discussions, Commodities, Cryptocurrency, Miscellaneous. Disclaimer
  "Community opinions are user-generated and not personalised investment advice."
- Centre: "Opinions — Where India's investors think out loud.", Create Opinion,
  search ("Search opinions, stocks or hashtags"), sort dropdown + chips
  (Latest First, Trending, Most Liked, Most Discussed), opinion cards.
- Card: avatar, name, verified tick, role line ("SEBI Registered Research
  Analyst"), relative time, Follow, ⋯ menu (Share, Copy link, Report), headline,
  stock chip ("Company · TICKER"), category chip, opinion-type chip, body,
  like count, comment count, Share, Bookmark.
- Right: *More for you* (My Opinions, My Favourites, My Followers → dialog,
  Following, My Discussions), *Market buzz* (news headlines), *Trending
  opinions* (title + likes/comments), *Suggested members* (+ Follow),
  disclaimer.
- Empty states per feed ("Bookmark opinions you want to revisit…", "Follow a few
  investors and their opinions will show up here.", …).
- Mobile: columns collapse; "Categories" button opens the list; sort chips
  scroll horizontally.

**Create opinion dialog.** Headline; Category (14); Opinion type (General Market
Opinion, Stock Analysis, Bullish View, Bearish View, News & Updates, Educational
Content, Trading Idea); Stock / company; Ticker; Exchange (NSE, BSE, NASDAQ,
NYSE, Other); Your opinion; Hashtags; Attachments (images/documents ≤5 MB,
"stored privately"); Reference links (+ add); Visibility (Everyone on
Protocall / My followers only); Save draft; Publish Opinion.

**Opinion page `/SocialOpinion?id=`.** Back to opinions; author, @handle, role,
time, Follow; headline, chips, body; Like, Share (with count), Save, Report;
"Discussion · N" with comment box ("Be respectful. No tips, no pump-and-dump
calls."), comments with like, Reply, ⋯ (Pin comment [post owner], Report,
Delete [own]); disclaimer.

**Report dialog.** Reasons: Spam or promotion, Misleading information, Pump and
dump / manipulation, Abuse or harassment, Shares private information, Something
else; optional details. "Reports are reviewed by Protocall moderators."

**Profile `/SocialProfile?id=`.** Name, @handle, role, counts (opinions,
followers, following), Follow, joined; tabs Opinions / Comments / About (Bio,
Areas of interest, Verification e.g. "Verified advisor", Joined).

**Notifications.** Header bell ("No new notifications").

## 2. What the brief adds beyond the reference

Public read access with SEO URLs; communities (create/join/leave, rules,
moderators, member counts); upvote/downvote; nested replies; comment edit;
stock discovery ("most discussed stocks"); global search across posts, users,
stocks, communities; admin forum management, spam controls, bans, analytics;
sitemap, canonical, Open Graph, structured data.

## 3. Fit with our code (from the codebase map)

- No forum code exists. Closest patterns: poll voting (transaction + UNIQUE
  vote row + recount from rows), chat reactions, advisor posts, ContentReport
  moderation, UserSanctionService, WebSocket notifications.
- Every non-public route sits behind `ProtectedRoute` + `Layout`; `/forum/*`
  must be a top-level route. Plan: **one canonical URL per page** — signed-in
  members see it inside the dashboard shell (sidebar kept), visitors see a
  public shell with Login / Register. Same component, chosen by auth state.
- Login returns to `state.from.pathname` only (drops the query); Register always
  goes to /Dashboard → add a safe `?next=` (same-origin path only) to both, and
  to Google sign-in.
- `endSession()` hard-redirects any page to /login when a stale token fails to
  refresh → public forum pages must stay readable instead.
- The API does not serve the SPA and the repo has no deploy config. SEO needs
  the server to answer `/forum/...` with real `<title>`, description, canonical,
  Open Graph and JSON-LD → an Express route renders `index.html` with those
  tags injected (plus a crawlable HTML body of the post), `/sitemap.xml` and
  `/robots.txt`; the production web server must route those paths to Node
  (one nginx `location` block, documented).
- Uploads: reuse `/files/upload` (public images under `public/forum/`,
  documents private); add an image-only filter and a per-user upload limit.
- Moderation: add `forum_post` / `forum_comment` target types to
  ContentReport/ModerationService so reports land in the existing Content
  Moderation queue with warn / suspend / ban.

## 4. Data model (new tables, migration 026; models created by sync at boot)

| Table | Purpose / key columns |
|---|---|
| forum_communities | slug (unique), name, description, rules JSON, icon, banner, type public/restricted, is_official, created_by, member_count, post_count, status |
| forum_community_members | community_id, user_id, role member/moderator/owner, banned_until; UNIQUE (community_id, user_id) |
| forum_posts | slug (unique), community_id, author_id, title, body (plain text + safe markdown subset), post_type (opinion type), stock_symbol, stock_name, exchange, tags JSON, links JSON, attachments JSON, visibility everyone/followers, status draft/published/pending/removed/deleted, score, upvotes, downvotes, comment_count, view_count, hot_rank, is_pinned, is_locked, edited_at, published_at |
| forum_comments | post_id, parent_id, author_id, body, depth, like_count, status, is_pinned, edited_at |
| forum_votes | user_id, target_type post/comment, target_id, value ±1; UNIQUE (user_id, target_type, target_id) |
| forum_saved_posts | user_id, post_id; UNIQUE |
| forum_follows | follower_id, followee_id; UNIQUE |
| forum_profiles | user_id (unique), handle (unique), bio, interests JSON, favourite_communities JSON |
| forum_tags | tag (unique), use_count (for hashtag/trending stock discovery) |

Reports, moderation history and bans reuse `content_reports`,
`moderation_actions`, `user_sanctions`; notifications reuse `notifications`.

## 5. API (`/api/forum/...`, validated, whitelisted, rate-limited)

Public (optionalAuthenticate): feed (sort hot/new/top/most-discussed, filters
community, tag, stock, cursor pagination), post by slug, comments tree (paged),
communities list/detail, trending posts/stocks/communities, profile by handle,
search. Member: create/edit/delete post, drafts, vote (idempotent toggle),
save, comment/reply/edit/delete, like comment, follow, join/leave, create
community (per decision), report. Moderator: remove/approve/pin/lock in own
communities, community bans. Admin: everything + settings + analytics.

## 6. Phases

1. Backend: models, migration 026, services, routes, tests (FORUM-1..4)
2. Public + dashboard forum UI (FORUM-5..7)
3. Communities + profiles + notifications (FORUM-8)
4. Admin "Social Forum" section + moderation integration (FORUM-9..10)
5. SEO: server-rendered meta, sitemap, robots, login `next` (FORUM-11)
6. End-to-end browser testing, security + code review (FORUM-12)

## 7. API contract (shared by backend and frontend; all under `/api/forum`)

Conventions: JSON; errors `{ error, code? }`; ids are UUIDs; times ISO strings.
Lists use cursor pagination: request `?limit=` (default 20, max 50) and
`?cursor=` (opaque string), response `{ items: [...], next_cursor: string|null }`.
`viewer` fields are present only when signed in. Removed/deleted content is
never returned to non-staff (comments show as `{ id, status:'deleted', body:null,
author:null, children }` so threads keep their shape).

### Shapes
- **Author** `{ id, handle, display_name, avatar_url, role_label, verified }`
  (`role_label` e.g. "SEBI Registered Research Analyst" for approved advisors,
  "Admin", "Member"; never email).
- **Community** `{ id, slug, name, description, rules:[{title, body}], icon_url,
  banner_url, type:'public'|'restricted', is_official, member_count, post_count,
  created_at, moderators:[Author] (detail only), viewer?: { is_member,
  role:'member'|'moderator'|'owner'|null, is_banned } }`
- **PostSummary** `{ id, slug, url:'/forum/post/<slug>', title, excerpt (≤280
  chars), community:{id,slug,name,icon_url}, author:Author, post_type,
  stock:{symbol,name,exchange}|null, tags:[string], score, upvotes, downvotes,
  comment_count, view_count, has_attachments, is_pinned, is_locked, status,
  visibility, created_at, edited_at, viewer?:{ vote:-1|0|1, saved:bool,
  is_author:bool, can_moderate:bool } }`
- **Post** = PostSummary + `{ body, links:[url], attachments:[{key,url,name,
  mimetype,size,kind:'image'|'document'}], seo:{title,description,canonical} }`
  (private documents are returned only to signed-in viewers who may read the
  post; their `url` is a `/files/view/private/...` key read with the session).
- **Comment** `{ id, post_id, parent_id, author:Author, body, depth, like_count,
  status, is_pinned, created_at, edited_at, children:[Comment],
  more_children:number, viewer?:{ liked, is_author, can_moderate } }`
- **Profile** `{ author:Author, bio, interests:[string], joined_at, counts:{posts,
  comments, followers, following}, viewer?:{ is_self, is_following } }`

Enums: `post_type` = general_opinion | stock_analysis | bullish | bearish |
news_update | educational | trading_idea. `exchange` = NSE | BSE | NASDAQ | NYSE
| OTHER. `visibility` = everyone | followers. Post `status` = draft | published
| pending | removed | deleted. Sort `sort` = hot | new | top | discussed
(`top` takes `t=day|week|month|year|all`). Report reasons = spam |
misleading | manipulation | harassment | private_info | other.

### Public reads (optionalAuthenticate; followers-only posts only to followers/author/staff)
- `GET /feed?sort&t&community=<slug>&tag=&stock=&type=&cursor&limit` → PostSummary list
- `GET /feed/following` (auth) · `/feed/saved` (auth) · `/feed/mine?status=` (auth; includes drafts/pending) · `/feed/discussions` (auth; posts I commented on)
- `GET /posts/:slug` → Post (increments `view_count` at most once per viewer per hour)
- `GET /posts/:slug/comments?sort=best|new|old&cursor` → top-level Comment list, each with up to 3 levels of children; `GET /comments/:id/replies?cursor` for "load more"
- `GET /communities?q=&sort=popular|new|name&cursor` · `GET /communities/:slug` · `GET /communities/:slug/members?role=moderator`
- `GET /trending` → `{ posts:[PostSummary ×5], stocks:[{symbol,name,post_count}], communities:[Community ×5], tags:[{tag,count}] }`
- `GET /search?q=&type=all|posts|communities|users|stocks&cursor` → `{ posts, communities, users:[Author], stocks }`
- `GET /users/:handle` → Profile · `/users/:handle/posts` · `/users/:handle/comments` · `/users/:handle/followers` · `/users/:handle/following`
- `GET /meta/options` → `{ post_types, exchanges, report_reasons, limits:{title_max:300, body_max:20000, comment_max:5000, tags_max:5, links_max:5, attachments_max:5, attachment_bytes:5242880} }`

### Member actions (authenticate; account status enforced; per-user rate limits)
- `POST /posts` {community_id, title, body, post_type, stock?{symbol,name,exchange}, tags[], links[], attachments[keys], visibility, status:'draft'|'published'} → Post (status may come back `pending`)
- `PATCH /posts/:id` (author; sets edited_at) · `DELETE /posts/:id` (author → soft delete)
- `POST /posts/:id/vote` {value:-1|0|1} → `{score, upvotes, downvotes, vote}` (idempotent; 0 clears)
- `PUT|DELETE /posts/:id/save` → `{saved}`
- `POST /posts/:id/comments` {body, parent_id?} → Comment (locked posts refuse; max depth 6)
- `PATCH /comments/:id` (author) · `DELETE /comments/:id` (author/moderator → soft delete)
- `PUT|DELETE /comments/:id/like` → `{liked, like_count}`
- `POST /comments/:id/pin` (post author or moderator; one pinned per post)
- `PUT|DELETE /users/:handle/follow` → `{following, followers}`
- `PUT /me/profile` {handle?, bio?, interests?} · `GET /me` → own Profile + `favourite_communities`
- `POST /communities` {name, slug?, description, rules[], type, icon_key?, banner_key?} → Community (creator = owner) · `PATCH /communities/:slug` (owner/moderator/admin)
- `PUT|DELETE /communities/:slug/membership` → `{is_member, member_count}`
- `PUT|DELETE /communities/:slug/favourite`
- `POST /reports` {target_type:'forum_post'|'forum_comment', target_id, reason, note?} (reuses ContentReport/ModerationService)

### Community moderators (own community) and admins (any)
- `POST /mod/posts/:id` {action:'approve'|'remove'|'restore'|'pin'|'unpin'|'lock'|'unlock', reason?}
- `POST /mod/comments/:id` {action:'remove'|'restore', reason?}
- `GET /mod/queue?community=` → pending posts + open reports for the community
- `PUT|DELETE /communities/:slug/bans/:userId` {until?, reason} · `POST /communities/:slug/moderators` {user_id} / `DELETE .../:userId` (owner/admin)

### Admin (`/api/forum/admin`, admin + super_admin)
- `GET /admin/stats?range=7d|30d|90d` → totals, daily posts/comments/votes/new members, top communities/posts/stocks, pending counts
- `GET /admin/posts?status&community&q&cursor` · `GET /admin/comments?status&q&cursor` · `GET /admin/communities?status&q&cursor`
- `PATCH /admin/communities/:id` {status:'active'|'suspended', is_official, …} · `DELETE /admin/communities/:id` (soft)
- `GET|PUT /admin/settings` → `{ require_approval_all, new_account_review_days, link_filter, blocked_words[], max_posts_per_day, max_comments_per_hour, allow_community_creation, min_account_age_days_to_create_community }`
- Reports, warnings, suspensions and bans go through the existing Content Moderation section (`forum_post`/`forum_comment` target types).

### SEO (Express, outside /api)
- `GET /forum`, `/forum/trending`, `/forum/community/:slug`, `/forum/post/:slug`, `/forum/u/:handle` → index.html with injected title, description, canonical, Open Graph/Twitter, JSON-LD (`DiscussionForumPosting` / `CollectionPage` / `ProfilePage`), and a noscript-readable HTML body. Non-public content → 404 + `noindex`.
- `GET /sitemap.xml` (index) → `/sitemaps/forum-posts-<n>.xml`, `/sitemaps/forum-communities.xml`; `GET /robots.txt`.

## 8. Frontend notes and contract assumptions (FORUM-5..8, 2026-11-21)

Implemented in `src/pages/forum/**`, `src/components/forum/**`, `src/lib/forumApi.js`, `src/lib/safeNext.js`. Deviations and assumptions the backend should know about:

- **Follow state on post cards.** `PostSummary.viewer` has no "following the author" flag. The UI reads `viewer.following_author` if the API sends it (suggested addition), otherwise tracks follow changes made in the current session. Profiles use `viewer.is_following`.
- **Suggested members** are derived from the authors of `GET /trending` posts (no dedicated endpoint).
- **Favourite communities:** `GET /me` `favourite_communities` may be an array of slugs or of Community objects; both are accepted.
- **Profile comments tab:** `GET /users/:handle/comments` items should carry `post_slug` (or `post:{slug,title}`) so each comment can link to its post.
- **Search page** uses the single response of `GET /search` (`posts`, `communities`, `users`, `stocks`); `cursor` paging is not used yet.
- **Sorts:** Hot = `/forum`; Trending = `/forum/trending` (`sort=top&t=day`); New; Top (`t` selectable, default week); Most Discussed = `/forum?sort=discussed`. Edit post = `/forum/submit?edit=<slug>`; filters use `?stock=`, `?tag=`, `?type=`.
- **Reports** use a forum-specific dialog (`components/forum/ReportDialog.jsx`, reasons per section 7) rather than extending `ReportContentDialog`; `forum_post`/`forum_comment` labels were added to the Content Moderation `TARGET_LABELS`.
- **Load more replies:** the client passes the `cursor` it received back from `GET /comments/:id/replies` (first call has none) and treats `more_children > 0` as "more available".
- **Attachments:** uploaded through `UploadFile` (folder `forum`; PDFs with `is_private=true`); the returned storage `key` is what is sent in `attachments[]`.
- **Notifications:** items with an `action_url` that is a safe same-origin path navigate there on click.
- **Login/Register `?next=`:** same-origin relative paths only (`src/lib/safeNext.js`); `endSession()` no longer redirects on `/forum…` paths.

### 7.1 Contract notes recorded by the backend (2026-11-21)
- `PostSummary.viewer` also has `following_author: bool` (batch loaded).
- `GET /users/:handle/comments` items are Comments (no children) plus `post: { id, slug, title, url }`; comments on posts the viewer cannot read are omitted.
- `GET /me` -> `favourite_communities` is an array of community slugs; `PUT|DELETE /communities/:slug/favourite` return `{ favourite, favourite_communities:[ids] }`.
- Post create / edit returns Post plus `notice: 'Your post is awaiting review'` when the filter held it (`status: 'pending'`).
- `GET /search` returns `{ posts:[PostSummary], communities, users:[Author], stocks:[{symbol,name,post_count}], next_cursor }` (`next_cursor` only for `type=posts`).
- `GET /mod/queue?community=<slug>` -> `{ pending_posts:[PostSummary + review_reason], reports:[{id,target_type,target_id,reason,severity,note,snapshot,created_at,url,title,community}], next_cursor }` (cursor pages the pending posts; reporters are never exposed).
- `GET /comments/:id/replies` starts at the first child, so its first page repeats the children already shown inline (dedupe by id). Comment depth: top level 0, replies allowed up to depth 6.
- Admin `GET|PUT /admin/settings` use the names in section 7; stored as platform_settings keys `forum_<name>`; `link_filter` = `{ enabled, max_links, blocked_hosts[] }`. Errors: `{ error, code:'INVALID_SETTINGS', fields }`.
- Ban: `PUT /communities/:slug/bans/:userId` `{ reason (required), until? ISO }`; no `until` = permanent. Moderation lists: `GET /communities/:slug/members` items are Author + `role`, `joined_at`.
- Extra error codes: MEMBERS_ONLY, BANNED, LOCKED, POST_LIMIT, COMMENT_LIMIT, CONTENT_BLOCKED (422), MAX_DEPTH, EXISTS, CREATION_DISABLED, INVALID_STATE, PIN_LIMIT, MIGRATION_PENDING, BAD_CURSOR.

### 7.2 Attachments and SEO (backend, 2026-11-21)
- Private forum PDFs `private/<author>/forum/<file>`: `GET /files/view/*` and `POST /files/signed-url` also allow a SIGNED-IN member who may read a published post (author = key's uid segment) that references the key (followers-only posts: followers only). Guests, removed / pending / draft / deleted posts and unreferenced keys get 404. Delete stays owner / staff.
- SEO is served by `routes/seo.routes.js` + `services/ForumSeoService.js`, mounted in `app.js` after `/api`: `/forum`, `/forum/trending|new|top|communities`, `/forum/community/:slug`, `/forum/post/:slug`, `/forum/u/:handle`; every other `/forum/*` path returns the shell with `noindex` (200). Non-public posts and unknown communities / users: 404 + `noindex` + bare shell. Maintenance mode: shell, `noindex`, no content. Missing `index.html`: 503 text; missing forum tables: 503 shell with `Retry-After`.
- `/sitemap.xml` lists `/sitemaps/static.xml`, `forum-communities.xml`, `forum-users.xml`, `forum-posts-<n>.xml` (45,000 URLs per file). `/robots.txt` as specified. Env: `PUBLIC_APP_URL`, `SPA_INDEX_PATH`. Ops notes: `docs/deployment/forum-seo.md`. Default share image `public/og-forum.png` (plain placeholder, replace with branded art).
- Deviation: no app-level `/forum` fallback for the SPA itself; the production web server must route these paths to Node.

### 7.3 Security review changes (2026-11-22)
- New error codes: STAFF_REMOVED, OWN_CONTENT, NOT_A_MEMBER, HANDLE_RESERVED, RESERVED_NAME. `POST /communities/:slug/moderators` requires an existing member. `DELETE /comments/:id` by a moderator is a moderation removal (optional `reason`).
- Bans now also block votes, comment likes, saves and editing existing posts in that community. Ban notifications are generic and only sent to members.
- Public data of accounts that are not `active` is hidden (404 / placeholder); forum admins still see it. `/trending` tags come from public posts of the last 30 days.
- `forum_min_account_age_days_to_create_community` default is now 3. Upload limit: 30 requests per hour per account; forum folder accepts only images (public) or PDF (private).

### 7.4 Code review fixes, backend half (2026-11-22)
- Forum reads (`optionalAuthenticate` replacement `middleware/forumAuth.js`): a Bearer token that is EXPIRED gets `401 { error: 'Invalid or expired token' }` (same as strict auth) so the client refreshes and replays; a malformed / wrongly signed token is a guest. The global `optionalAuthenticate` is unchanged.
- `GET /search` is limited per account when signed in, per IP for guests. The SEO limiter (120/min per IP) now applies only to `/forum*`, `/sitemap.xml`, `/sitemaps/*`, `/robots.txt`.
- `PATCH /posts/:id`: `stock: null` clears the stock; a different `community_id` -> 400 `COMMUNITY_IMMUTABLE`; `status: 'draft'` on a published / pending post -> 400 `ALREADY_PUBLISHED`.
- `POST /mod/posts/:id` / `/mod/comments/:id`: a missing or too short reason on `remove` -> 400 `REASON_REQUIRED`. `restore` of a post removed while still pending returns it to `pending` (approve then publishes normally).
- `GET /feed/saved` and `/feed/discussions` page over distinct posts with a stable cursor and no early end; `next_cursor` is null only when the relation is exhausted. Comment threads inline up to 5 children per parent (window query), `GET /comments/:id/replies` honours `sort=best|new|old`.
- Pinned posts in a community feed obey `type`, `tag` and the `top` window. A reply that also @mentions the parent author sends one notification.
- SEO absolute URLs fall back to the request's protocol + host (with a one-time warning) when `PUBLIC_APP_URL` is unset; set it in production. Forum tables reported missing are re-checked every 30 s.

### 7.5 Security follow-ups (2026-11-22)
- New error codes: `REPORTED_CONTENT` (403, a moderator restoring content that has open platform reports) and `ADMIN_APPROVAL_REQUIRED` (403, approving a held post in a member-created community). Community moderators' removals no longer close Content Moderation reports.
- Forum public reads: an expired token sent only as the `accessToken` cookie is a guest (200); an expired Bearer header is still 401.
- `GET /feed/saved` and `/feed/discussions`: 60 requests a minute per account (429). Uploads: budgets in files (forum folder 30 an hour, all uploads 200 an hour), 429 when exhausted.
- Production requires `PUBLIC_APP_URL` (the API refuses to start without it).
- Lists of followers / following / community members and moderators omit accounts that are not active.

### 7.6 Community bans list (2026-11-22, coordinator)
- `GET /communities/:slug/bans?cursor` (authenticated; community moderators/owner and forum admins only; 401 guest, 403 others) → `{ items: [{ user: Author, banned_until, permanent, reason, banned_by: Author|null }], next_cursor }` — current (unexpired) bans only. Used by the Mod tools "Banned" section with Unban (`DELETE /communities/:slug/bans/:userId`). Tests: `backend/test/forum-bans-list.test.js`, `ForumReview.test.jsx` ("the Banned list…").
