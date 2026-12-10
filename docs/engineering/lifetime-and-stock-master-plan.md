# Lifetime subscriptions + Stock master (plan and API contract)

Date: 2026-12-08. Tracker: LIFE-1..4, STOCK-1..5.

## Decisions (and why)

- **No new subscription system.** Lifetime is a flag on the existing `subscriptions` row:
  `is_lifetime = 1`, `end_date = 9999-12-31` (sentinel), `auto_renew = 0`.
  Every existing "end_date > now" check (premium flag, cron expiry, room access, current plan)
  then treats lifetime as live forever with no code change, and nothing collides with
  `end_date IS NULL` (which means the Free plan). Expiry/renewal paths also skip `is_lifetime` explicitly.
- **No new coupon system.** Lifetime coupons are `promo_codes` rows with `grants_lifetime = 1`
  (must be 100 % off). The existing free path (`create-order` with a 100 % code -> `activateFree`)
  already never calls Razorpay; it now creates a lifetime row when the code grants lifetime.
- **User restriction:** `promo_codes.allowed_user_ids` (JSON array of user ids) and
  `promo_codes.allowed_roles` (JSON array of `users.app_role` values: the app has no separate
  "user group" concept, so groups = roles). Empty/NULL = everyone.
- **Audit:** `FinanceAudit.write` (audit_logs + financial_audit_logs) with
  `entityType = 'user_lifetime'`, `entityId = <user id>` so per-user history is one indexed query.
- **No new stock table.** The existing `stocks` table (unique `symbol`) becomes the master.
  Canonical symbol = the app's existing Yahoo-style form: `RELIANCE.NS`, `RELIANCE.BO`, `^NSEI`,
  so NSE and BSE listings never collide and existing quote rows merge into master rows.
- **Source:** Dhan's public detailed scrip master
  (`https://images.dhan.co/api-data/api-scrip-master-detailed.csv`, ~38 MB) gives ISIN, company
  name, security id (token), instrument type and series. Supported list = NSE equities in series
  EQ/BE/BZ (main board, trade-for-trade), SM/ST (SME), RR/IV (REIT/InvIT); BSE groups A, B, T, X, XT,
  Z, ZP, Y, M, MT, MS, NS, NT, TS, P, IF, E; and the NSE/BSE indices. Bonds, T-bills, gold bonds,
  MF units, govt securities and rights entitlements are excluded (~9.5k listings today).
- **Redis:** the single existing client (moved to `services/redisClient.js`), offline queue
  disabled so a down Redis fails fast instead of hanging requests; every call is guarded and falls
  back to MySQL. Keys are namespaced by a generation number bumped on every master change, so a
  sync or admin edit invalidates everything in one `INCR` (no stale data, no key scans).

## Lifetime API

All admin routes: `authMiddleware` + `adminMiddleware`, mounted under `/api/subscriptions/admin`.

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/admin/lifetime/user-search?q=` | q 2-100 chars (name or email) | `{ items: [{ id, name, email, app_role, status, current_plan, is_lifetime }] }` max 20 |
| GET | `/admin/lifetime/eligible-plans` | - | `{ items: [{ id, name, price_monthly, price_annually }] }` active, paid, platform plans |
| GET | `/admin/lifetime?status=active\|revoked&q=&page=&limit=` | - | `{ items: [{ user, plan, source, granted_at, granted_by, revoked_at, reason }], total, page }` |
| POST | `/admin/users/:userId/lifetime` | `{ plan_id, reason }` (reason 3-500) | `201 { subscription }` |
| DELETE | `/admin/users/:userId/lifetime` | `{ reason }` | `200 { revoked: true, current }` (user falls back to Free) |
| GET | `/admin/users/:userId/lifetime/history` | - | `{ items: [{ action, plan_name, actor_name, reason, at }] }` newest first |

Error codes (`{ error, code }`): `USER_NOT_FOUND` 404, `USER_INACTIVE` 400, `PLAN_INVALID` 400,
`AUTOPAY_ACTIVE` 409 (user must cancel Razorpay autopay first), `ALREADY_LIFETIME` 409 (same plan),
`NO_LIFETIME` 404, `REASON_REQUIRED` 400. Granting a different plan to a lifetime user replaces it
(audited as `changed`).

User-facing changes:
- `GET /api/subscriptions/my-subscription` (and the admin users list) include `is_lifetime`.
- `POST /api/payments/create-order` for a platform plan while a lifetime is active -> 409 `LIFETIME_ACTIVE`.
- Cancel / reactivate / autopay on a lifetime row -> 409 `LIFETIME`.

## Coupon API changes (`/api/subscriptions/promo-codes`, admin CRUD)

New fields: `grants_lifetime` (bool), `allowed_user_ids` (uuid[] <= 500, must exist),
`allowed_roles` (role[]). `grants_lifetime` requires `discount_percent = 100`, no flat amount, and
`applicable_to` limited to active paid platform plans (or `all`). Existing rule kept: a 100 % code
needs `max_uses` or `one_time_per_user`. `POST /promo-codes/validate` returns `grants_lifetime`.
A user outside the restriction gets the generic "This code is not valid for your account".

## Stock master API

| Method | Path | Auth | Result |
|---|---|---|---|
| GET | `/api/stocks/master/search?q=&limit=&exchange=&type=` | optional | `{ items: [Stock], source: 'cache'\|'db' }` limit 1-50 (default 20) |
| GET | `/api/stocks/master/lookup?symbols=A,B` | optional | `{ items: [Stock] }` max 50 symbols |
| GET | `/api/stocks/master/:symbol` | optional | `Stock` or 404 |
| PATCH | `/api/stocks/master/:symbol` | admin | `{ sector?, industry?, isin? }` -> `Stock` |
| GET | `/api/admin/stock-master/status` | admin | `{ total, active, inactive, nse, bse, indices, last_sync, running, redis }` |
| POST | `/api/admin/stock-master/sync` | admin | `202 { started: true }` or 409 `SYNC_RUNNING` |

`Stock` = `{ symbol, base_symbol, name, exchange, isin, security_id, sector, industry,
instrument_type, series, is_active, last_updated }`.
Existing `/api/stocks/search` and `/api/stocks/search-live` keep their response shapes but read
the master first. Sync: at boot when the master is empty or older than 24 h, then daily at
06:30 IST; a Redis lock stops two servers syncing at once; rows missing from a complete download
are marked inactive (never deleted); sector/industry/ISIN typed by an admin are never overwritten
with blanks.

## Deviations (LIFE-1/2 backend)

- Lifetime admin routes live in `backend/src/routes/lifetimeAdmin.routes.js`, mounted by `subscriptionAdmin.routes.js`.
- History `action` is the audit action without the `lifetime_` prefix (`granted|changed|revoked|coupon_redeemed`); list `granted_by` is `{id,name,email}|null`; "revoked" = cancelled rows with a `cancellation_date` (a plan swap is not a revoke).
- `LIFETIME_ACTIVE` also applies to `POST /promo-codes/validate`. Lifetime rows use `billing_cycle = 'monthly'`.
- Migrations 027 and 028 must both be applied BEFORE deploying: `sequelize.sync()` does not add columns, and every Subscription/PromoCode (027) and Stock (028) query now selects them; quotes, watchlist, portfolio and search all fail with "Unknown column" until 028 runs.
