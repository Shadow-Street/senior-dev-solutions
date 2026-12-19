const express = require("express");
const router = express.Router();
const db = require("../models");
const { createCrudController, createCrudRoutes } = require("../utils/crudController");
const MarketController = require("../controllers/MarketController");
const rateLimit = require("express-rate-limit");
const { FinDataService } = require("../services/FinDataService");
const { parseSearchQuery } = require("../utils/searchQuery");
const { StockMaster, StockMasterError } = require("../services/StockMasterService");
const { IndianApi } = require("../services/IndianApiService");
const BreakoutService = require("../services/BreakoutService");

const { adminMiddleware, authMiddleware, optionalAuthenticate } = require("../middleware/auth");
const stockController = createCrudController(db.Stock, {
  defaultOrderBy: 'symbol',
  defaultOrder: 'ASC'
});

// Public symbol/company search: anyone can call it, and it reaches SQL LIKE and
// external provider searches, so it is throttled per IP on top of the input
// validation in utils/searchQuery.js.
const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many searches. Please slow down." },
});

// Market Data Routes
router.get('/market-data', MarketController.getMarketData); // New endpoint for overall market view
router.get('/breakouts', async (req, res) => {
  try {
    const result = await BreakoutService.getBreakouts({
      exchange: req.query.exchange,
      signal: req.query.signal,
      volumeConfirmed: req.query.volumeConfirmed,
      search: req.query.search,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder,
      limit: req.query.limit,
    });
    return res.json(result);
  } catch (error) {
    console.error('[stock.routes] breakouts failed:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});
router.get('/search-live', searchLimiter, MarketController.search); // Live search (Dhan master / providers)
// IndianAPI end-of-day feeds (ipo, news, week52, ...): last stored snapshot, never a provider call.
router.get('/feeds/:feed', async (req, res) => {
  try {
    const feed = await IndianApi.getFeed(String(req.params.feed));
    if (!feed) return res.status(404).json({ error: 'Feed not available' });
    res.set('Cache-Control', 'public, max-age=300');
    return res.json(feed);
  } catch (error) {
    console.error('[stock.routes] feed read failed:', error && error.name);
    return res.status(500).json({ error: 'Internal server error' });
  }
});
router.get('/:symbol/price', MarketController.getStockPrice); // New endpoint for specific stock
router.get('/:symbol/candles', MarketController.getCandles); // Intraday OHLC for charts

// Master lookups by symbol/company/ISIN: same per-IP throttle as search.
const masterFail = (res, error) => {
  if (error instanceof StockMasterError) return res.status(error.status).json({ error: error.message, code: error.code });
  console.error('[stock.routes.js] stock master request failed:', error);
  return res.status(500).json({ error: 'Internal server error' });
};

// Stock master (Redis first, MySQL fallback). Declared before the CRUD /:id routes.
router.get('/master/search', searchLimiter, optionalAuthenticate, async (req, res) => {
  try {
    res.json(await StockMaster.search(req.query.q, { limit: req.query.limit, exchange: req.query.exchange, type: req.query.type }));
  } catch (error) { masterFail(res, error); }
});
router.get('/master/lookup', searchLimiter, optionalAuthenticate, async (req, res) => {
  try {
    const raw = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const symbols = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (symbols.length === 0 || symbols.length > 50) return res.status(400).json({ error: 'symbols must list 1-50 comma-separated symbols', code: 'BAD_SYMBOLS' });
    res.json({ items: await StockMaster.getMany(symbols) });
  } catch (error) { masterFail(res, error); }
});
router.get('/master/:symbol', searchLimiter, optionalAuthenticate, async (req, res) => {
  try {
    const stock = await StockMaster.get(req.params.symbol);
    if (!stock) return res.status(404).json({ error: 'Stock not found', code: 'NOT_FOUND' });
    res.json(stock);
  } catch (error) { masterFail(res, error); }
});
router.patch('/master/:symbol', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    res.json(await StockMaster.update(req.params.symbol, req.body, req.user));
  } catch (error) { masterFail(res, error); }
});

// Symbol/company search over the stock master (kept for existing callers: array of stocks).
router.get('/search', searchLimiter, async (req, res) => {
  try {
    const q = parseSearchQuery(req.query.q);
    if (q === null) {
      return res.status(400).json({ error: 'q must be 1-50 characters: letters, digits, space, & . -' });
    }
    const { items } = await StockMaster.search(q, { limit: 20 });
    if (items.length > 0 || await StockMaster.hasMasterRows()) return res.json(items);
    // Master not synced yet (fresh deploy): the old table search keeps working.
    const stocks = await db.Stock.findAll({
      where: {
        [db.Sequelize.Op.or]: [
          { symbol: { [db.Sequelize.Op.like]: `%${q}%` } },
          { name: { [db.Sequelize.Op.like]: `%${q}%` } }
        ]
      },
      limit: 20
    });
    res.json(stocks);
  } catch (error) {
    if (error instanceof StockMasterError) return res.status(error.status).json({ error: error.message });
    console.error('[stock.routes.js] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/trending', async (req, res) => {
  try {
    // Dhan snapshot (whole NSE universe) when active; the DB list otherwise.
    const dhanView = FinDataService.getDhanMarketView();
    if (dhanView) return res.json(dhanView.views.trending);
    const stocks = await db.Stock.findAll({
      where: { is_active: true },
      order: [['volume', 'DESC']],
      limit: 10
    });
    res.json(stocks);
  } catch (error) {
    console.error('[stock.routes.js] request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// CRUD routes
createCrudRoutes(router, stockController, { read: [optionalAuthenticate], write: [authMiddleware, adminMiddleware] });

module.exports = router;
