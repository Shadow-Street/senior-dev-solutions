/**
 * BreakoutService
 *
 * Identifies potential breakout stocks from available live/snapshot market data
 * (DhanHQ market snapshot, IndianAPI 52W-high & price-shocker feeds, and persisted
 * `stocks` quotes). Never fabricates prices or stale mock data.
 */
'use strict';

const { Op } = require('sequelize');
const db = require('../models');
const { FinDataService } = require('./FinDataService');
const { IndianApi } = require('./IndianApiService');

function toNum(v, fallback = null) {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function evaluateBreakout(row) {
  const price = toNum(row.current_price ?? row.price, 0);
  const changePct = toNum(row.change_percent ?? row.changePercent, 0);
  const volume = toNum(row.volume, 0);
  const dayHigh = toNum(row.day_high ?? row.high, null);
  const yearHigh = toNum(row.year_high ?? row.week52High, null);
  const avgVol = toNum(row.avg_volume, null);

  if (price <= 0) return null;

  const volumeRatio = avgVol && avgVol > 0 ? Number((volume / avgVol).toFixed(2)) : null;
  const is52WBreakout = Boolean(yearHigh && yearHigh > 0 && price >= yearHigh * 0.995 && changePct > 0);
  const isDayResistanceBreakout = Boolean(
    dayHigh && dayHigh > 0 && price >= dayHigh * 0.99 && changePct >= 1.5
  );
  const isMomentumBreakout = changePct >= 2.5 && volume >= 100000;

  if (!is52WBreakout && !isDayResistanceBreakout && !isMomentumBreakout) {
    return null;
  }

  const volumeConfirmed = Boolean(
    (volumeRatio !== null && volumeRatio >= 1.5) ||
    (volume >= 500000 && changePct >= 2.0)
  );

  let signalType = 'momentum_breakout';
  let signalLabel = 'Momentum Surge';
  if (is52WBreakout) {
    signalType = '52w_high';
    signalLabel = '52W High Breakout';
  } else if (isDayResistanceBreakout) {
    signalType = 'resistance';
    signalLabel = 'Resistance Breakout';
  }

  const breakoutStatus = volumeConfirmed
    ? 'Confirmed Breakout'
    : is52WBreakout
      ? '52W High Test'
      : 'Potential Breakout';

  const resistanceLevel = is52WBreakout
    ? yearHigh
    : (dayHigh || Number((price / (1 + Math.max(changePct, 0.1) / 100)).toFixed(2)));

  return {
    symbol: row.symbol,
    name: row.name || row.company_name || row.symbol,
    exchange: row.exchange || (String(row.symbol || '').endsWith('.BO') ? 'BSE' : 'NSE'),
    sector: row.sector && row.sector !== 'Unknown' ? row.sector : null,
    current_price: Number(price.toFixed(2)),
    change_percent: Number(changePct.toFixed(2)),
    volume: Math.round(volume),
    avg_volume: avgVol ? Math.round(avgVol) : null,
    volume_ratio: volumeRatio,
    resistance_level: resistanceLevel ? Number(Number(resistanceLevel).toFixed(2)) : null,
    year_high: yearHigh ? Number(Number(yearHigh).toFixed(2)) : null,
    day_high: dayHigh ? Number(Number(dayHigh).toFixed(2)) : null,
    signal_type: signalType,
    signal_label: signalLabel,
    volume_confirmed: volumeConfirmed,
    breakout_status: breakoutStatus,
  };
}

async function getBreakouts(options = {}) {
  const {
    exchange = 'all',
    signal = 'all',
    volumeConfirmed = false,
    search = '',
    sortBy = 'change_percent',
    sortOrder = 'desc',
    limit = 30,
  } = options;

  let candidates = [];
  let source = 'database';
  let dataTimestamp = null;
  let isLive = false;

  // 1. Live Dhan snapshot if available
  const dhanView = FinDataService.getDhanMarketView();
  if (dhanView && dhanView.views) {
    const pool = [
      ...(dhanView.views.gainers || []),
      ...(dhanView.views.trending || []),
      ...(dhanView.views.stocks || []),
    ];
    const seen = new Set();
    for (const item of pool) {
      if (item && item.symbol && !seen.has(item.symbol)) {
        seen.add(item.symbol);
        candidates.push(item);
      }
    }
    source = 'dhan_live';
    dataTimestamp = dhanView.updatedAt || new Date().toISOString();
    isLive = true;
  }

  // 2. IndianAPI feeds (week52 + price_shockers) if Dhan is inactive
  if (candidates.length === 0) {
    try {
      const [week52, shockers] = await Promise.all([
        IndianApi.getFeed('week52').catch(() => null),
        IndianApi.getFeed('price_shockers').catch(() => null),
      ]);
      const seen = new Set();
      const absorb = (list) => {
        if (!Array.isArray(list)) return;
        for (const item of list) {
          if (item && item.symbol && !seen.has(item.symbol)) {
            seen.add(item.symbol);
            candidates.push(item);
          }
        }
      };
      if (week52 && week52.data) {
        absorb(week52.data.nse_highs);
        absorb(week52.data.bse_highs);
        dataTimestamp = week52.fetched_at || dataTimestamp;
      }
      if (shockers && shockers.data) {
        absorb(shockers.data.nse);
        absorb(shockers.data.bse);
        dataTimestamp = dataTimestamp || shockers.fetched_at;
      }
      if (candidates.length > 0) {
        source = 'indianapi_snapshot';
      }
    } catch {
      // Fall through to DB stocks
    }
  }

  // 3. Fallback / supplement from active DB stocks with valid quotes
  if (candidates.length === 0) {
    const rows = await db.Stock.findAll({
      where: {
        is_active: true,
        current_price: { [Op.gt]: 0 },
        change_percent: { [Op.gt]: 0 },
      },
      order: [['change_percent', 'DESC']],
      limit: 150,
    });
    candidates = rows.map((r) => (typeof r.get === 'function' ? r.get({ plain: true }) : r));
    if (candidates.length > 0) {
      const latest = candidates.reduce((max, r) => {
        const ts = r.last_updated || r.updated_at;
        return ts && (!max || new Date(ts) > new Date(max)) ? ts : max;
      }, null);
      dataTimestamp = latest ? new Date(latest).toISOString() : null;
    }
  }

  let items = candidates.map(evaluateBreakout).filter(Boolean);

  // Filters
  const exFilter = String(exchange || 'all').toUpperCase();
  if (exFilter !== 'ALL') {
    items = items.filter((i) => String(i.exchange || '').toUpperCase() === exFilter);
  }
  if (signal && signal !== 'all') {
    items = items.filter((i) => i.signal_type === signal);
  }
  if (volumeConfirmed === true || volumeConfirmed === 'true') {
    items = items.filter((i) => i.volume_confirmed);
  }
  if (search && String(search).trim()) {
    const q = String(search).trim().toLowerCase();
    items = items.filter(
      (i) =>
        String(i.symbol || '').toLowerCase().includes(q) ||
        String(i.name || '').toLowerCase().includes(q)
    );
  }

  // Sorting
  const dir = String(sortOrder).toLowerCase() === 'asc' ? 1 : -1;
  items.sort((a, b) => {
    if (sortBy === 'name') return dir * String(a.name).localeCompare(String(b.name));
    if (sortBy === 'volume') return dir * (a.volume - b.volume);
    if (sortBy === 'current_price') return dir * (a.current_price - b.current_price);
    if (sortBy === 'volume_ratio') return dir * ((a.volume_ratio || 0) - (b.volume_ratio || 0));
    return dir * (a.change_percent - b.change_percent);
  });

  const maxLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
  return {
    items: items.slice(0, maxLimit),
    total: items.length,
    source,
    is_live: isLive,
    data_timestamp: dataTimestamp,
  };
}

module.exports = { getBreakouts, evaluateBreakout };
