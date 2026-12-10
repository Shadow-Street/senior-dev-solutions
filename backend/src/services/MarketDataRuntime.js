/**
 * Starts the market-data background work from server boot without blocking it:
 * load the encrypted Dhan credential (importing DHAN_* from the environment the
 * first time), start the token-renewal scheduler, pre-load the instrument master
 * when Dhan is usable, start the NSE snapshot refresher and the stock master
 * sync job (STOCK_MASTER_SYNC=off disables it). Every step is
 * best-effort: a failure is logged and the API keeps serving from the other
 * providers.
 */
const { dhanCredentials } = require('./DhanCredentialService');
const { FinDataService } = require('./FinDataService');
const { StockMaster } = require('./StockMasterService');

async function startMarketData() {
  // Stock master: public Dhan file, no credential needed, so it runs even when the
  // Dhan credential below fails. Boot sync when stale, then daily 06:30 IST.
  try { StockMaster.start(); } catch (e) { console.error('[StockMaster] scheduler failed to start:', e && e.message); }
  // IndianAPI end-of-day snapshots (fallback when Dhan is off); no-op without INDIANAPI_KEY.
  try { require('./IndianApiService').IndianApi.start(); } catch (e) { console.error('[IndianAPI] scheduler failed to start:', e && e.name); }
  try {
    await dhanCredentials.bootstrapFromEnv();
    await dhanCredentials.load();
    const reason = dhanCredentials.disabledReason();
    if (reason) console.log(`[Dhan] disabled (${reason}); using the existing market data providers`);
    dhanCredentials.start();
    FinDataService.snapshot.start();
    if (!reason) FinDataService.dhan.master.ensureLoaded().catch(() => { /* logged inside */ });
  } catch (e) {
    console.error('[MarketData] startup failed:', e && e.name);
  }
}

module.exports = { startMarketData };
