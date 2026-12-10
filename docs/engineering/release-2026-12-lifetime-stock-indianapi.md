# Release notes: lifetime subscriptions, stock master + Redis, IndianAPI fallback

Tracker items: LIFE-1..4, STOCK-1..6. Plan: `lifetime-and-stock-master-plan.md`.

## 1. Before deploying the API

1. **Back up the production database.**
2. **Apply the migrations, in this order** (each is re-runnable and changes no existing data):
   - `backend/src/migrations/027_lifetime_subscriptions_and_coupon_restrictions.sql` — **required before the new API starts** (new columns on `subscriptions` and `promo_codes`; `sequelize.sync()` does not add columns).
   - `backend/src/migrations/028_stock_master.sql` — **required before the new API starts** (new columns on `stocks`; every stock query selects them).
   - `backend/src/migrations/029_indianapi_snapshots.sql` — two new tables. `sequelize.sync()` would also create them at boot; applying the file keeps environments identical.

## 2. Backend environment variables (`backend/.env` on the server)

| Variable | Value | Notes |
|---|---|---|
| `INDIANAPI_KEY` | key from indianapi.in | **Use a separate key per environment** (production, staging, local). The 500/month budget is counted per database, so a shared key is overspent unseen. |
| `INDIANAPI_MONTHLY_CAP` | `450` | Optional. Never allowed above 500. |
| `INDIANAPI_SYNC` | `on` | **On exactly one API instance.** Runs the schedule (trading days 15:45 IST, daily 08:00 IST, same-day retries). Leave unset on other instances. |
| `REDIS_URL` | e.g. `redis://127.0.0.1:6379` | Recommended. Stock master cache. If unset or Redis is down, everything reads from MySQL (slower, still correct). |
| `STOCK_MASTER_SYNC` | leave unset | `off` disables the daily 06:30 IST stock master sync. A DB lock stops two servers syncing at once. |

Existing variables (`DHAN_*`, `MARKET_DATA_KEY`, `FINNHUB_API_KEY`, ...) are unchanged.

## 3. Server / network

- Outbound HTTPS from the API servers to `images.dhan.co` (stock master CSV, ~daily) and `stock.indianapi.in` (IndianAPI).
- Redis server if `REDIS_URL` is set (`redis` npm package is already in `backend/package.json`).
- Run `npm ci` in `backend/` and at the root (lockfiles changed).
- Rebuild the frontend (`npm run build`); no new `VITE_*` variables.
- **Live chat fix (found 2026-12-10 on web.protocall.in):** the frontend must be built with `VITE_WS_URL=wss://web.protocall.in/ws`. With `wss://web.protocall.in` the browser connects to `/`, which nginx serves as the SPA without an Upgrade, so chat rooms, live polls and notifications show "Offline" (close code 1006). `/ws` and `/ws/notifications` are already proxied with Upgrade (verified by connecting). The API accepts WebSockets on any path, so no backend change is needed.

## 4. After deploying, in this order

1. **Stock master:** Super Admin → Platform Settings → Stock Master. The first sync starts ~30 s after boot (or press Sync). Expect ~9,500 active listings.
2. **IndianAPI (only after step 1, so rows link to stock symbols):** Platform Settings → Market Data (IndianAPI) → *Refresh all feeds now* (uses 7 requests). Check every feed shows a time and no error.
3. **Dashboard:** with Dhan off, the ticker says *End of day*, Market Overview shows NSE/BSE most active with an ⓘ as-of date, Top Gainers/Losers are NSE/BSE stocks.
4. **Lifetime:** grant and revoke a test lifetime plan on a test account (Subscription Management → Lifetime), check the profile shows *Lifetime, never expires*; revoke it again.

## 5. Rollback

Redeploy the previous API/frontend. The migrations only add columns/tables and can stay; rollback SQL is at the top of each migration file if they must be removed (back up first).
