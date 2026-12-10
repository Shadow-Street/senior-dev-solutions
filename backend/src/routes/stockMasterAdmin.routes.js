/**
 * Stock master administration (STOCK-2). Mounted at /api/admin/stock-master,
 * admin / super_admin only, rate-limited per signed-in admin.
 *
 *   GET  /status  counts (total/active/inactive, NSE/BSE equities, indices),
 *                 last sync result, whether a sync is running, Redis state
 *   POST /sync    start a sync in the background: 202, or 409 SYNC_RUNNING
 *
 * Editing sector / industry / ISIN is PATCH /api/stocks/master/:symbol.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../models');
const { authenticate, adminMiddleware } = require('../middleware/auth');
const { StockMaster } = require('../services/StockMasterService');

const router = express.Router();
router.use(authenticate, adminMiddleware);

const limiter = (max) => rateLimit({
  windowMs: 15 * 60 * 1000,
  max,
  keyGenerator: (req) => `stock-master:${req.user.id}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
});

router.get('/status', limiter(120), async (req, res) => {
  try {
    res.json(await StockMaster.status());
  } catch (e) {
    console.error('[stockMasterAdmin] status failed:', e && e.message);
    res.status(500).json({ error: 'Could not read the stock master status' });
  }
});

router.post('/sync', limiter(10), async (req, res) => {
  const busy = () => res.status(409).json({ error: 'A stock master sync is already running', code: 'SYNC_RUNNING' });
  if (StockMaster.running) return busy();
  // A full sync downloads ~38 MB, so it runs in the background (GET /status shows the result),
  // but we answer only once it holds the lock: another server may already be syncing.
  try {
    await new Promise((resolve, reject) => {
      StockMaster.sync({ reason: 'admin', onLocked: resolve }).then(resolve, reject); // after resolve: recorded in last_sync and logged
    });
  } catch (e) {
    if (e && e.code === 'SYNC_RUNNING') return busy();
    return res.status(502).json({ error: 'The stock master sync could not start' });
  }
  db.AuditLog.create({
    user_id: req.user.id, action: 'stock_master_sync_started', entity_type: 'stock_master', entity_id: null,
    old_data: null, new_data: null, description: 'Stock master sync started by an admin',
    ip_address: req.ip ? String(req.ip).slice(0, 45) : null,
    user_agent: req.headers['user-agent'] ? String(req.headers['user-agent']).slice(0, 255) : null,
  }).catch((e) => console.error('[stockMasterAdmin] audit write failed:', e && e.name));
  res.status(202).json({ started: true });
});

module.exports = router;
