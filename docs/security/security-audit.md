# Security Audit

- **Date:** 2026-10-25
- **Method:** static, read-only review of `backend/src`, the loose scripts and `src/`, plus `npm audit` and a pattern-based secret scan. Nothing was sent to the running app, any database or any external service.
- **Standard:** OWASP Top 10 (2021) and OWASP API Security Top 10 (2023).
- **No secret values appear in this document.**

**Status legend:** ✅ fixed in the working tree (with a regression test in `backend/test/`) · 🟡 partially mitigated · ⛔ open.

> A clean build and passing tests do not prove the application is secure. This audit is static and covered the code paths listed below. There was no dynamic testing (DAST) and no penetration test.

## Summary

| Severity | Total | Fixed | Open |
|---|---|---|---|
| Critical | 7 | 3 | 4 |
| High | 13 | 4 (2 partial) | 9 |
| Medium | 10 | 3 | 7 |
| Low/Info | 9 | 0 | 9 |

**Root cause of most backend findings:** the generic CRUD factory (`backend/src/utils/crudController.js`) is mounted on many resources with authentication but without `ownership`, `protectedFields` or a field allow-list. Roles are read from the DB on every request, which is correct, but several endpoints let users write those DB columns.

## Critical

| ID | Finding | Status | Evidence | Fix / test |
|---|---|---|---|---|
| SEC-1 | **Full production DB dump committed and pushed**: `backup23102026_stock_trading_db.sql` (commit `b3e346a`, on `origin/main`). It contains `users` (emails, bcrypt hashes), `oauth_tokens`, `verification_codes`, `platform_settings`, payments and subscriptions. | ⛔ **needs owner** | `git ls-files` | `.gitignore` now blocks dumps. Still needed from the owner: untrack the file, purge it from history (`git filter-repo`, which requires a force-push), rotate credentials, and assess breach notification. |
| SEC-2 | **Hard-coded admin and super-admin credentials** in seed scripts, committed. Running a script reset existing admin passwords to those values. | 🟡 | `backend/seed_superadmin.js`, `backend/seed_admin.cjs` | The scripts now read `SEED_*` env vars and refuse to run in production (`backend/scripts/lib/guard.js`, `script-guard.test.js`). **The old values are still in git history: rotate them now.** |
| SEC-3 (C-1) | **Any user can make themselves super_admin and premium** via `PUT /api/users/<own-id>` with `{"app_role":"super_admin"}`. | ✅ | `UserController.updateById`, `AdminController.updateUserStatus` | Self-edits strip `PRIVILEGE_FIELDS`. Only a super_admin can grant super_admin, edit or ban a super_admin, or change another user's email, judged on `app_role \|\| role` (`utils/roles.js`). Blank role values are rejected. 10 tests. |
| SEC-4 (C-2) | **Any user can export any table**, including password hashes and gateway secrets: `POST /api/exports {"entity":"User"}`. | ✅ | `export.routes.js` | Admin-only. Credential-bearing models are blocked, secret-looking columns are never selected, filters are limited to plain values on real columns, and CSV formula injection is neutralised. 4 tests. |
| SEC-5 (C-5) | **`POST /<resource>/bulk` bypasses ownership and protected fields** on every CRUD router. Lets a user create wallets with arbitrary balances, send notifications to anyone, post messages as others. | ✅ | `crudController.js` bulk handlers | Bulk create/update/delete are staff-only, and bulk routes are registered before `/:id`. Before, `PUT/DELETE /bulk` hit `/:id`. 3 tests. |
| SEC-6 (C-3) | **Paid plans activated without payment**: `POST /subscriptions/upgrade` → `activateSubscription` never checks payment. Also, the Subscription CRUD accepts `status:"active"` and `end_date:"2099-…"` from the owner. | ⛔ | `subscription.routes.js:87-110, 8-16`, `SubscriptionService.js:153-215, 380-391` | Activate only from a verified payment (create-order → verify / webhook). Add `protectedFields` to the Subscription CRUD. Needs a payment-flow change plus a frontend check (tracked). |
| SEC-7 (C-4) | **Refunds of other customers' Razorpay payments**. Chain: unscoped `GET /funds/transactions` leaks payment ids → forged SubscriptionTransaction → `/subscriptions/cancel` refunds the victim's payment. | ⛔ | `FundController.js:14-34`, `subscription.routes.js:215-217`, `SubscriptionService.js:506-543` | Refund only against server-recorded, verified payments owned by the caller. Scope or staff-gate fund transactions. The investor `PaymentModal` and the fund-manager pages currently create ledger rows from the browser, so a server-side flow is needed first. |

## High

| ID | Finding | Status | Fix / test |
|---|---|---|---|
| SEC-40 (BE-16) | **Advisor applications and profiles were world-readable and self-writable**: `GET /api/advisors` and `GET /api/users/advisors[/:id]` returned every applicant (pending, rejected, suspended) with the private SEBI certificate URL, rejection reason and earnings to anonymous callers; `/users/advisors` let any signed-in user create or rewrite advisor rows; approval was two browser calls (advisor row, then `PUT /users/:id` role) so a failure left an approved advisor without access. | ✅ (needs migration 014 unique index for race-proofing) | Directory is approved-only and field-whitelisted for the public; the owner reads their own row; staff read all. No generic write routes remain. `POST /advisors/apply` (validated, own private upload only, one application per account, locked user row), `PUT /advisors/me` (SEBI number locked after approval), `POST /advisors/:id/review` (admin only; status + verified + role + notification + audit in one transaction; staff roles never changed), `DELETE /advisors/:id` (admin; refuses with financial history). `backend/test/advisor-journey.test.js`, 74 tests, mutation-checked. |
| SEC-41 (BE-16) | **Advisor-only APIs trusted a role or a row, not both**: plans/posts/recommendations writes used the generic CRUD (any user with an advisors row, any status; client-supplied price/flags), `AdvisorPledgeCommission` rows (money) were creatable and editable by the advisor, subscriber-only posts had no server-side gate (the list was owner-scoped, so subscribers saw nothing and the premium filter ran in the browser), and `advisorFinance.requireAdvisor` let a suspended advisor whose role was not yet demoted change bank accounts. | ✅ | `requireApprovedAdvisor` (role advisor + own row + status approved) on every advisor write and on subscribers/earnings/refunds; validated whitelists for plans (price 1 to 1,000,000, max 3, no delete with active subscribers), posts and recommendations; pledge commission writes staff-only; `GET /advisors/posts/by-advisor/:id` withholds content of locked posts on the server (public / any subscriber / plan tier); `requireAdvisor` now also requires status approved. |
| SEC-8 (H-1) | **Unauthenticated request crashes the API**: the webhook ran `createHmac(undefined)` outside try. HMAC was over re-serialised JSON, the compare wasn't constant-time, and there was no replay protection. | ✅ (replay ⛔) | Returns 503 when the secret is missing, HMAC is over the raw body (fails closed without it), a strict hex signature with byte-wise `timingSafeEqual`, and `unhandledRejection` is now logged rather than crashing the process. 5 tests. **Open:** dedupe by event id / payment id. |
| SEC-9 (H-2) | Users can write money, status and approval fields: RevenueTransaction, PayoutRequest, RefundRequest, Referral, CommissionTracking, Review, CourseEnrollment, advisor SubscriptionPlan `is_active`, FinInfluencer `is_featured`. | ⛔ | `protectedFields` / allow-lists per entity, with status and amount derived on the server. |
| SEC-10 (H-3) | Admin functions open to any user: platform settings upsert, entity-config, investor/module approvals, financial audit logs, expenses/income, announcements, ads/vendors, portfolio-manager data, events, meetings. | 🟡 | ✅ `PUT /platform/settings/key/:key` is admin-only (test). The rest of the route table below is still ⛔. |
| SEC-11 (H-4) | Chat: anyone can join private or premium rooms (REST and WebSocket), post as another `user_id`, edit or delete others' messages, set participant roles. WS broadcasts leak sender emails. WS `maxPayload` is 100 MiB. | ⛔ | Membership/paywall checks, `user_id` stamped by the server, author/moderator-only edits, no emails in broadcasts, a `maxPayload` limit. |
| SEC-12 (H-5) | Any user can list the user directory (`GET /api/users`, uncapped `limit`, `?role=super_admin`). The `User` include on Subscription returns `password` hashes. | ⛔ | Admin-only minimal listing. A `defaultScope` on `User` that excludes `password`. |
| SEC-13 (H-6) | **Unauthenticated config writes**: `/api/features` POST/PUT/DELETE and `/api/localization/bulk`. | ✅ | Both admin-only. 3 tests. |
| SEC-14 (H-7) | **Password-reset link poisoning**: the link base came from `Origin`/`Host` when `PUBLIC_APP_URL` was unset (it is unset in the local env). | ✅ | Base comes only from `PUBLIC_APP_URL`, with a localhost fallback outside production. 2 tests. **Set `PUBLIC_APP_URL` in every deployed env.** |
| SEC-15 (H-8) | Pledge data readable without login; `PUT /pledges/:id` and `/sessions/:id` update any row with the raw body. | ⛔ | Authenticate, scope to owner or participants, allow-list fields. |
| SEC-16 (FE) | **Payouts run in the browser with gateway secret keys** (`PayoutDetailsModal.jsx`). Staff clients fetch `razorpay_key_secret` / `stripe_secret_key`. | ⛔ | Backend payout endpoint. Secrets only in server env, never in `platform_settings` reads. |
| SEC-17 (FE) | **Client-trusted purchases**: course enrollment (`EnrollmentModal.jsx`) and event tickets (`TicketPurchaseModal.jsx`) are fulfilled from the browser. `UniversalPaymentModal` defaults `enableMockPayment = true`, and `PaymentService.jsx` "simulates" success. | ⛔ | Same create-order → verify → server-side fulfilment flow as subscriptions. Mock off by default and env-gated. |
| SEC-18 (FE) | HTML injection into a same-origin `window.open('')` print window (`ExportManager.jsx`, `FinancialStatement.jsx`). It can read localStorage tokens. | ⛔ | Escape values, or render a React print view. |
| SEC-19 (DB) | No idempotency or transactions on payment verify, webhooks, refunds or subscription activation. Concurrent or replayed requests duplicate ledger rows, invoices and refunds (see database assessment §5). | ⛔ | Managed transactions, unique `razorpay_payment_id`, processed-events table, row locks. |
| SEC-20 | Dependency vulnerabilities. Frontend: 1 critical, 18 high (axios, vite, rollup, react-router, postcss, zod, shell-quote…). Backend: 2 critical (fast-xml-parser, proxy-addr), 15 high (axios, multer, mysql2, sequelize, ws, socket.io-parser, path-to-regexp…). | ⛔ | Non-breaking `npm audit fix` batch, then a reviewed semver-major batch (nodemailer). See remediation plan. |

## Medium

| ID | Finding | Status |
|---|---|---|
| SEC-21 (M-1) | Banned users keep access (login, `authenticate` and WS never check `status`). | ⛔ |
| SEC-22 (M-2) | Login told unknown email apart from wrong password. | ✅ generic message, test |
| SEC-23 (M-3) | `role` set by the client at signup; some checks fall back from `app_role` to `role`. | ✅ register/Google ignore client role, test. Fallbacks to `role` remain (standardise on `app_role`). |
| SEC-24 (M-4) | Payment verify replay: no `order.notes.userId === req.user.id` check, no unique payment id, non-constant-time compare. | ✅ 2026-11-05 (BE-13): `timingSafeEqual`, order owner checked, activation idempotent per payment id (app check + migration 013 unique index, not yet run). Event tickets: SEC-38 |
| SEC-25 (M-5) | Settings redaction pattern misses `*_api_key` names served to anonymous `GET /platform/settings`. | ⛔ use a positive allow-list |
| SEC-26 (M-6) | No global rate limit, 50 MB JSON bodies, AI chat cost abuse, OTP resend email-bombing, coupon oracle. | 🟡 coupon validate needs login, prices a plan, answers one generic message for unknown/off/expired codes and counts failed attempts per account (20/15 min) and per IP (100/15 min). No global limiter yet |
| SEC-27 (M-7) | Stack traces and raw error messages returned to clients. | 🟡 central JSON error handler added (malformed JSON test). About 21 handlers still return `error.message`. |
| SEC-28 (M-8) | More object-level gaps: `/commissions/advisor/:id`, `/audit/logs/user/:id`, poll vote PUT/DELETE, unauthenticated room-scoped GETs. | ⛔ |
| SEC-29 (FE) | Access and refresh tokens in `localStorage`; JWT in WebSocket query strings. | ⛔ |
| SEC-30 | `SESSION_SECRET` fell back to `"dev_secret"` silently. | ✅ throws at boot in production |
| BE-13 (found) | `POST /subscriptions` (and `/advisors/subscriptions`, `/subscriptions/transactions`) let any signed-in user create or edit their own subscription/payment rows: a free Premium or advisor plan with `status: 'active'`. `activateSubscription` also set `app_role = 'advisor'` for any plan whose name contained "advisor". | ✅ 2026-11-05 writes are staff-only; advisor/finfluencer plans can no longer go through the platform activation; the role side effect is removed |
| BE-13 (found) | Promo and feature admin routes wrote `req.body` straight into the model. | ✅ whitelisted + validated (PromoCodeController, FeatureController) |

## Low / Info

- L-1: `Math.random()` for invite codes and Google-account passwords. ✅ Google accounts now get a `crypto.randomBytes` password (BE-20); invite codes remain.
- L-2: Google login doesn't check `email_verified` before linking. ✅ Fixed in BE-20, together with these found in its review (2026-11-07):
  - Google sign-in never worked (access token sent where an ID token is verified); now the GIS ID-token flow.
  - Audience check skipped when `GOOGLE_CLIENT_ID` was unset: now fails closed (503).
  - Linking a pre-registered, never-verified account kept the registrant's password (account takeover): linking now replaces the password, revokes sessions and voids outstanding codes.
  - Auto-linking trusted `email_verified` for addresses Google is not authoritative for: only Gmail or a matching Workspace `hd` may link an existing account.
  - Staff, advisor and portfolio-manager accounts are never auto-linked.
  - Accounts are matched by Google `sub` first; profile fields bounded; one cached `OAuth2Client`; `/api/auth/google` rate-limited; generic errors.
  - security-auditor re-check: approved; evidence `backend/test/google-login.test.js` (13 cases) and `google-login-ratelimit.test.js`.
  - Still open: SEC-45 (nonce/replay, login CSRF, unused session write), SEC-46 (signed-in "link Google" flow + link notification email), SEC-21 must also cover Google sign-in and refresh.
- L-3: unescaped user names in HTML emails.
- L-4: uploads lack a magic-byte check and per-user quota; file URLs derive from Host when `PUBLIC_API_BASE_URL` is unset.
- L-5: MemoryStore sessions; cookies `secure` only with `NODE_ENV=production`.
- L-6: cron runs on every instance, and NULL `end_date` subscriptions never expire.
- L-7: JWT `algorithms` not pinned to `['HS256']`.
- L-8: bcrypt cost 10 (seed scripts now use 12).
- Unused `md5` and `mock-require` in backend runtime deps.
- Unsafe URLs: 12 `window.open(url)` calls without `noopener`, and 14 user `href`s without scheme validation.

**Verified good:** OTP and reset tokens use CSPRNG, SHA-256 at rest, TTL, attempt limits and constant-time compare. Refresh tokens are hashed and rotated with reuse detection. No raw SQL, `literal()` or SSRF sinks were found. The upload allow-list and private-file ownership checks hold. Helmet and auth rate limiting are present.

## Admin panel review (2026-11-09, PPT "Protocall Errors and priorities")

Two security-auditor passes plus two code-review passes over the slide 1, 7-12 work. Fixed, each with regression tests:

| Finding | Area | Fix |
|---|---|---|
| H: `PUT /api/users/:id` let an admin write `status`, `google_id`, `email_verified`, `is_premium` on another account (Google `sub` swap = account takeover) | users | Non-self admin edits go through AdminUserService (editDetails/setRole, mayManage, audit); privileged fields refused |
| H: `sub_admin` implicit full staff (CRUD ownership/protected fields, private KYC files, invoices, rooms, polls, settings) | access | Removed from implicit staff sets; permission catalogue trimmed to enforced `users.*` keys |
| H: ReDoS in chat link filter (O(n²) on 10k-char messages, blocks event loop) | chat | Token-wise anchored bounded pattern; < 50 ms test |
| M: author could restore a moderator-removed message / edit while banned, muted, locked | chat | Edit refused when removed; posting checks + rules on edit |
| M: advisor could republish a moderator-removed post | moderation | 'archived' acts as a moderation lock; owner edits 403 |
| M: generic poll PUT/DELETE bypassed Poll Management (re-label options after votes, self-boost to 2099, reopen) | polls | Owner allow-list, options frozen once voted, admin edits audited, transactional delete |
| M: room `settings` (ban lists, reasons, admin ids) served to anonymous callers | chat | memberRoomView strips settings for non-staff (REST + WS) |
| M: HTML injection in emails (OTP, reset, invoice, autopay, cancellation) | email | Every interpolation escaped |
| M: legacy admin status route could ban beyond `users.status` and revive deleted accounts | users | Ban admin-only; tombstones refused (410) |
| M: deleted users kept PII (extra columns, codes, token IPs, public expert profiles) | users | Transactional anonymisation incl. expert profiles; ids not emails in audit text |
| M: audit logs readable/writable by any user, editable by admins | audit | Staff-only, append-only, server-attributed (SEC-28) |
| M: customers could set status/amount on their own refund requests | refunds | Outcome fields staff-only; edits only while pending (SEC-9) |
| L: suspension lift race; sockets outliving sanctions; Google linking a blocked account; trust-score logs writable; invite races; moderator invites; automation double-run; IPv6 limiter keying | various | Fixed (see TRACKER SEC-21, SEC-47, BE-22..27) |

Secrets: `backend/.env.example` (tracked) held real-looking values for `MARKETAUX_API_KEY`, `MARKET_DATA_KEY`, `BANK_DATA_KEY` (the last two equal). Blanked 2026-11-09; the Marketaux key must be rotated, and the two encryption keys must be distinct (changing `BANK_DATA_KEY` needs a re-encryption step).

## Second deck review (2026-11-11, PPT "Protocall Errors and priorities (1)", slides 13–19)

security-auditor verdict: approve with follow-ups. No Critical/High.

- **M-1 (fixed)** — private files are now streamed through `GET /files/view` instead of a 302 to S3 (the redirect broke the admin's SEBI viewer via CORS). The first version used `Body.pipe(res)`, which does not destroy the S3 body when the client aborts, so repeated aborted downloads of one's own 10 MB private upload could exhaust the S3 client's socket pool for the whole API. Fixed with `stream/promises.pipeline` (`StorageService.sendBody`) plus S3 `connectionTimeout` 5 s / `requestTimeout` 30 s; regression test in `backend/test/private-file-view.test.js`.
- **L-1 (fixed)** — document headers were set before the read, so a failed read returned JSON labelled `application/pdf`. Headers are now set only after the object is in hand.
- **L-2 (partly fixed)** — advisor recommendation limits: (b) a stock call filed as analysis/update (symbol + target or stop loss) now counts; (a) re-pricing plans after publishing changes which plans an existing post reaches without charging them — accepted (the advisor sets their own limits); (c) limits fail open for up to 30 s if the new tables are unavailable — by design.
- Reviewed OK: `canReadKey`, inline types limited to PDF/raster images with `nosniff` and `attachment` otherwise, byte-sniffed blob types in the viewer, key-only requests from the browser; email links from configuration only and escaped; payment trust model unchanged; `/platform/community-stats` aggregate-only; locked advisor posts no longer send titles and `?preview=member` only lowers access.
- Product note from the auditor: the dashboard "Traders Joined" figure is a floor (default 670) rather than the real count while members are fewer; on an investment platform that could be read as misleading.

## Social Forum review (2026-11-22)

Review of the forum backend (`/api/forum`, `/api/files` forum rules, SEO routes). All findings fixed in code with tests (`backend/test/forum-hardening.test.js` unless noted). Migration changes: none.

| ID | Sev | Finding | Fix |
|---|---|---|---|
| SEC-49 (F1) | High | Community moderators could restore content platform staff had removed, and approve / restore their own posts | `ModerationService.removeContent` records the acting admin in `moderated_by`; restore of staff-removed posts / comments needs a forum admin (`STAFF_REMOVED`); only admins may approve / restore their own content (`OWN_CONTENT`); pin / lock actions no longer overwrite `moderated_by` |
| SEC-50 (F2) | Medium | Creating a community bypassed the spam / approval filter | Only forum admins and moderators of OFFICIAL communities are exempt; `forum_min_account_age_days_to_create_community` default 3 |
| SEC-51 (F3) | Low | Moderators added without consent; ban notifications carried free text to non-members; follow notice repeated | Moderators must already be members (`NOT_A_MEMBER`); bans notify members only, with generic wording (reason kept in `ban_reason` and the audit log); follow notification once per pair |
| SEC-52 (F4) | Low | `DELETE /comments/:id` by a moderator skipped the admin-content guard, reason and audit | Non-author deletes run through `ForumModerationService.modComment` (default reason "Removed by moderator") |
| SEC-53 (F5) | Low | Community bans not enforced on votes, likes, saves and edits | `assertNotBanned` on vote, save, comment like, post edit |
| SEC-54 (F6) | Low | Trending tags leaked from followers-only posts and never decayed | Computed from public posts of the last 30 days; `forum_tags` is no longer read |
| SEC-55 (F7) | Low | SEO shell used string replacement with user text (`$&`, `` $` ``, `$'`) | Function replacements (`forum-seo.test.js`) |
| SEC-56 (F8) | Low | Banned / suspended authors' content still served by API, feeds, search, trending, sitemaps | Hidden from everyone but forum admins (cached inactive-author set, 30 s); comments become placeholders |
| SEC-57 (F9) | Low | User search matched the private `name`; Author fallback exposed it | Search handle + display name only; fallback is the handle; automatic handles come from `display_name` only |
| SEC-58 (F10) | Low | Impersonation: reserved handles, advisor names, look-alike community names | `utils/forumReserved.js` skeleton matching (Cyrillic / Greek look-alikes, 0/1/rn ...); admins exempt |
| SEC-59 (F11) | Low | No `trust proxy` setting, so per-IP limits see the proxy | `TRUST_PROXY` env (default off); nginx deployments must set `TRUST_PROXY=1` |
| SEC-60 (F12) | Low | Promised upload controls missing | 30 upload requests / hour / account; folder `forum`: public = images only, private = PDF only |

Informational fixes: sitemap pages past the last one return 404; member recounts lock the community row.

Follow-ups from the re-verification (2026-11-22), all fixed with tests in `backend/test/forum-followups.test.js`:

| ID | Sev | Finding | Fix |
|---|---|---|---|
| SEC-61 (N1) | Medium | A community moderator's removal resolved platform reports, so a colluding moderator could then restore | Moderator removals leave Content Moderation reports open (only admin removals resolve them); a non-admin `restore` of content with open reports is refused (`REPORTED_CONTENT`); a removed row with `moderated_by` NULL counts as staff-removed |
| SEC-62 (F2) | Medium | One person with two accounts could approve their own held posts | Posts held by platform rules in member-created communities can only be approved by forum admins (`ADMIN_APPROVAL_REQUIRED`); moderators may remove them; restore of a post removed while held returns it to `pending` |
| SEC-63 (N2) | Low | Request-derived origins could be influenced by the Host header | Production refuses to start without `PUBLIC_APP_URL`; the development fallback accepts only localhost / the configured API host, is never cached, and `robots.txt` is rendered in the same scope |
| SEC-64 (N3) | Low | Relation feeds could scan many batches | At most 10 batches per request; 60 requests a minute per account on `/feed/saved` and `/feed/discussions` |
| SEC-65 (N4) | Low | An expired access cookie answered 401 on public reads | Only an expired `Authorization: Bearer` token is a 401; a cookie-only expired token is a guest; `/auth/refresh` without a refresh token clears the stale access cookie |
| SEC-66 (F3) | Low | Follow notification dedupe keyed by a mutable handle | Keyed by follower id stored in the notification `data` |
| SEC-67 (F8) | Low | Inactive accounts still shown in follower / following / member / moderator lists and SEO top comments; capped id list | Filtered per page with one query; the feed filter is now `author_id NOT IN (SELECT id COLLATE utf8mb4_unicode_ci FROM users WHERE status IS NOT NULL AND status <> 'active')` (no cap) |
| SEC-68 (F10) | Low | Reserved handles matched exactly only | Keyword substring match (admin, protocall, official, support, sebi, moderator, staff) on the skeleton form with a small allowlist (`badminton`, `administration`) |
| SEC-69 (F12) | Low | Upload limit counted requests | Budgets counted in files: forum folder 30 an hour, everything 200 an hour; over-budget files are discarded |

## Route authorization table (non-compliant routes at audit time)

| File | Method + path | Auth? | Role? | Concern | Status |
|---|---|---|---|---|---|
| feature | POST/PUT/DELETE `/api/features…` | No | No | Unauthenticated config writes | ✅ |
| localization | POST `/api/localization/bulk` | No | No | Translation defacement | ✅ |
| export | POST `/api/exports` | Yes | No | Full DB dump | ✅ |
| user | PUT `/api/users/:id` (self) | Yes | Partial | Privilege escalation | ✅ |
| platform | PUT `/api/platform/settings/key/:key` | Yes | No | Settings takeover | ✅ |
| any CRUD | POST `/<resource>/bulk` | Write | Skipped | Ownership bypass | ✅ |
| payment | POST `/api/payments/webhook` | Signature | n/a | Crash | ✅ |
| moderation | POST `/api/moderation/inquiries[/submit]` | No | No | Spam (intended public; add a limit) | ⛔ |
| analytics | POST `/api/analytics/events[/track]` | Optional | No | Spoofed `user_id` | ⛔ |
| subscription | POST `/subscriptions/promo-codes/validate` | No | No | Coupon oracle | ⛔ |
| pledge | GET `/api/pledges/{pledges,sessions,executions,access-requests}` | No | No | Data exposure | ⛔ |
| pledge | PUT `/pledges/:id`, `/sessions/:id`; POST `/sessions`, `/executions` | Yes | No | IDOR, mass assignment | ⛔ |
| user | GET `/api/users`, `/api/users/:id`; CRUD `/users/trust-score-logs` | Yes | No | Directory, forged trust scores | ⛔ |
| entityconfig | PUT `/api/entity-configs/type/:type` | Yes | No | Config takeover | ⛔ |
| investment | PUT `/investor-requests/:id/{approve,reject}` | Yes | No | Self-approval | ⛔ |
| module | PUT `/modules/approvals/:id/{approve,reject}`, GET `/pending` | Yes | No | Approval bypass | ⛔ |
| financial | CRUD `/api/financials/audit-logs` | Yes | No | Audit tampering | ⛔ |
| expense / income | CRUD `/api/expenses`, `/api/income` | Yes | No | Company finance data | ⛔ |
| revenue | GET `/revenue/transactions/summary`; CRUD `/revenue/{transactions,payouts}` | Yes | No/Owner | Revenue exposure, status forgery | ⛔ |
| fund | GET/POST/PUT `/api/funds/transactions` | Yes | No | Lists all payment ids; forge/edit | ⛔ |
| subscription | POST `/subscriptions/upgrade`; CRUD `/subscriptions`, `/transactions` | Yes | Owner | Free plans, refund abuse | ⛔ |
| announcement | POST/PUT/DELETE `/api/announcements` | Yes | No | Site-wide banners | ⛔ |
| ads / vendor | CRUD `/ads/campaigns`, `/api/vendors` | Yes | No | Edit anyone's records | ⛔ |
| portfoliomanager | CRUD clients/holdings/invoices/strategies/trade-orders | Yes | No | Client financial data | ⛔ |
| event | PUT/DELETE `/events/:id`; CRUD attendees/check-ins | Yes | No | IDOR | ⛔ |
| meeting | CRUD `/api/meetings`, PUT `/:id/end`; GET `/room/:id/active` (no auth) | Partial | No | IDOR, private-room leak | ⛔ |
| chat / message | join, rooms, participants, messages, pin | Yes | No/Scope | Impersonation, paywall bypass | ⛔ |
| poll | PUT/DELETE `/polls/:id`, `/polls/votes/:id`; GET `/room/:id` (no auth) | Partial | No | Vote tampering | ⛔ |
| influencer | PUT/DELETE `/influencers/posts/:id` | Yes | No | Edit any post | ⛔ |
| referral / commission | `/referrals`, `/referrals/badges`, `/commissions/advisor/:id`, `/tracking` | Yes | Owner/No | Forged rewards, IDOR | ⛔ |
| audit | GET `/audit/logs/user/:id`, `/entity/:t/:id` | Yes | No | Read anyone's audit trail | ⛔ |

Correctly gated (admin): `/api/admin/*`, `/roles`, `/permissions`, `/chat-management/*`, `/moderation/logs`, `/alerts/logs`, plan/stock/course/news/static-page writes, `/files/storage-status`.

## Hard-coded credentials (kind only)

| File:line | Kind | Status |
|---|---|---|
| `backend/seed_superadmin.js` | Super-admin email and password | ✅ removed from code; ⛔ still in history, rotate |
| `backend/seed_admin.cjs` | Admin email and password | ✅ removed from code; ⛔ still in history, rotate |
| `backend/src/config/database.js:4-5` | Fallback DB password literal (file unused) | ⛔ delete the file |
| `backend/add_column_script.js:7`, `check_plans.js:8` | DB password literals | ⛔ |
| `backend/test_refund.js:27`, `backend/test_subscription_flow.js:16,31,65` | Test password, JWT/HMAC secret fallbacks | ⛔ delete or point at a test DB |

`backend/.env` is untracked, which is correct. The Razorpay key ids in `src/` are placeholders (`rzp_test_…`); key ids are public by design.

## Dependency audit (2026-10-25, `npm audit`)

| Package set | Critical | High | Moderate | Low |
|---|---|---|---|---|
| Frontend (root) | 1 | 18 | 5 | 3 |
| Backend | 2 | 15 | 26 | 0 |

Every advisory reports a fix as available. Only `nodemailer` needs a semver-major bump (to 10.x). Many frontend advisories are build-time only (vite, rollup, glob, minimatch), so their runtime exposure is lower. Backend advisories in `express`/`body-parser`/`path-to-regexp`/`proxy-addr`, `multer`, `ws`, `socket.io-parser` and `mysql2` sit on the request path, so they are runtime-relevant.
