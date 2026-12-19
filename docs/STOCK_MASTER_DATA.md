# Indian Stocks Master Database – Data Source & Usage Documentation

## Data Source
- **Primary Source:** Dhan Public Scrip Master (`https://images.dhan.co/api-data/api-scrip-master-detailed.csv`)
- **Exchanges Covered:** NSE (Equities – `EQ` series + major indices `^NSEI`, `^NSEBANK`, `^CNXIT`, `^CNXAUTO`) and BSE (Equities – Group `A`/`B` + index `^BSESN`).
- **Canonical Symbol Format:** Yahoo-compatible suffixing (`RELIANCE.NS` for NSE, `RELIANCE.BO` for BSE, `^NSEI` for indices) so NSE and BSE listings for the same company never collide on the unique `stocks.symbol` key.

## Seed & Refresh Scripts
1. **SQL Seed Script:** `backend/src/migrations/seed_indian_stocks.sql`
   - Populates **3,000** Indian listed stocks (2,840 NSE + 160 BSE) into the `stocks` table.
   - Uses `INSERT INTO stocks (...) VALUES (...) ON DUPLICATE KEY UPDATE ...` so re-running never creates duplicate symbols and preserves existing `sector` / `industry` / non-null `isin` values.
2. **CLI Import & Refresh Command:**
   - `npm --prefix backend run stocks:import` — Imports/updates stocks from the Dhan scrip master into MySQL.
   - `npm --prefix backend run stocks:refresh` — Forces a full refresh of all active NSE/BSE master rows, marking delisted scrips as `is_active = 0` without deleting historical references.
   - `node backend/scripts/import_stocks.js --generate-sql [--limit=3000]` — Regenerates `seed_indian_stocks.sql` from the latest source CSV.
3. **Automatic Scheduled Sync:**
   - `StockMasterService` (`backend/src/services/StockMasterService.js`) runs an automatic refresh at **06:30 IST** daily (`30 6 * * *`) and on boot when the master table is empty or older than 24 hours (unless `STOCK_MASTER_SYNC=off`).
   - Admins can also trigger a manual sync from **Platform Settings > Stock Master** (`POST /api/admin/stock-master/sync`).

## Licensing & Usage Restrictions
- Dhan's public scrip master CSV is provided by Dhan (Raise Financial Services) for instrument discovery and API integration.
- Exchange ticker symbols, ISINs, and company names are public market identifiers (NSE/BSE/NSDL).
- **Redistribution & Commercial Use:** Live market quotes and historical OHLCV data fetched via DhanHQ or IndianAPI are subject to each provider's API terms of service and NSE/BSE exchange data distribution rules (display-only for end users; do not redistribute raw exchange feeds commercially without an exchange data license).
