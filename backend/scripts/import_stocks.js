#!/usr/bin/env node
/**
 * Indian Stocks Master Import & SQL Seed Generator
 *
 * Data Source:
 *   Dhan Public Scrip Master CSV:
 *   https://images.dhan.co/api-data/api-scrip-master-detailed.csv
 *
 * Usage:
 *   node scripts/import_stocks.js --generate-sql [--file=/tmp/dhan_master.csv] [--limit=2600]
 *   node scripts/import_stocks.js [--refresh] [--file=/tmp/dhan_master.csv]
 *
 * Notes:
 *   - Canonical symbols use Yahoo-compatible suffixes: .NS (NSE), .BO (BSE), ^NSEI (Index).
 *   - Deduplicates intra-exchange series (prefers EQ) and never collides NSE vs BSE.
 *   - Uses idempotent INSERT ... ON DUPLICATE KEY UPDATE so re-runs safely refresh rows.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { StockMaster, toMasterRow, dedupe } = require('../src/services/StockMasterService');

const DEFAULT_URL = 'https://images.dhan.co/api-data/api-scrip-master-detailed.csv';
const DEFAULT_SQL_OUT = path.resolve(__dirname, '../src/migrations/seed_indian_stocks.sql');

function parseArgs(argv) {
  const args = {};
  for (const a of argv.slice(2)) {
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      args[k] = v === undefined ? true : v;
    }
  }
  return args;
}

function sqlStr(val) {
  if (val === null || val === undefined) return 'NULL';
  const s = String(val)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '')
    .replace(/\n/g, ' ');
  return `'${s}'`;
}

async function parseCsvStream(stream, limit = 2600) {
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let headerMap = null;
  const nseEq = [];
  const bseEq = [];
  const indices = [];

  for await (const line of rl) {
    if (!line.trim()) continue;
    const cols = line.split(',');
    if (!headerMap) {
      headerMap = {};
      cols.forEach((h, idx) => { headerMap[h.trim()] = idx; });
      continue;
    }
    const row = toMasterRow(cols, headerMap);
    if (!row) continue;

    if (row.instrument_type === 'INDEX') {
      indices.push(row);
    } else if (row.exchange === 'NSE' && row.series === 'EQ') {
      nseEq.push(row);
    } else if (row.exchange === 'BSE' && (row.series === 'A' || row.series === 'B')) {
      bseEq.push(row);
    }
  }

  // Deduplicate each bucket
  const dedupedNse = dedupe(nseEq);
  const dedupedIndices = dedupe(indices);
  const dedupedBse = dedupe(bseEq);

  // Combine: all indices + NSE EQ + top BSE Group A/B up to target limit (~2,500-2,700)
  const target = Number(limit) || 2600;
  const combined = [...dedupedIndices, ...dedupedNse];
  const remaining = Math.max(0, target - combined.length);
  if (remaining > 0) {
    // Prefer BSE stocks whose base_symbol isn't already in NSE, then fill up to target
    const nseBases = new Set(dedupedNse.map((r) => r.base_symbol));
    const bseUnique = dedupedBse.filter((r) => !nseBases.has(r.base_symbol));
    const bseOverlap = dedupedBse.filter((r) => nseBases.has(r.base_symbol));
    combined.push(...bseUnique.slice(0, remaining));
    if (combined.length < target) {
      combined.push(...bseOverlap.slice(0, target - combined.length));
    }
  }

  return dedupe(combined);
}

function generateSqlFile(rows, outPath) {
  const lines = [
    '-- Indian Stocks Master Seed Script (~2,500+ NSE & BSE Listed Equities + Indices)',
    `-- Generated: ${new Date().toISOString()}`,
    `-- Source: ${DEFAULT_URL}`,
    `-- Total Records: ${rows.length}`,
    '-- Safe to re-run: uses ON DUPLICATE KEY UPDATE on `symbol` (no duplicate records).',
    '',
    'SET NAMES utf8mb4;',
    '',
  ];

  const CHUNK_SIZE = 250;
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    lines.push(
      'INSERT INTO `stocks` (`id`, `symbol`, `base_symbol`, `name`, `exchange`, `isin`, `security_id`, `instrument_type`, `series`, `sector`, `industry`, `currency`, `is_active`, `last_updated`, `created_at`, `updated_at`) VALUES'
    );
    const values = chunk.map((r) => {
      const id = crypto.randomUUID();
      return `(${sqlStr(id)}, ${sqlStr(r.symbol)}, ${sqlStr(r.base_symbol)}, ${sqlStr(r.name)}, ${sqlStr(r.exchange)}, ${sqlStr(r.isin)}, ${sqlStr(r.security_id)}, ${sqlStr(r.instrument_type)}, ${sqlStr(r.series)}, ${sqlStr(r.sector || null)}, ${sqlStr(r.industry || null)}, 'INR', 1, NOW(), NOW(), NOW())`;
    });
    lines.push(values.join(',\n'));
    lines.push(
      'ON DUPLICATE KEY UPDATE ' +
      '`base_symbol` = VALUES(`base_symbol`), ' +
      '`name` = VALUES(`name`), ' +
      '`exchange` = VALUES(`exchange`), ' +
      '`isin` = COALESCE(VALUES(`isin`), `isin`), ' +
      '`security_id` = VALUES(`security_id`), ' +
      '`instrument_type` = VALUES(`instrument_type`), ' +
      '`series` = VALUES(`series`), ' +
      '`currency` = COALESCE(VALUES(`currency`), `currency`), ' +
      '`is_active` = 1, ' +
      '`last_updated` = NOW(), ' +
      '`updated_at` = NOW();'
    );
    lines.push('');
  }

  fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
  return outPath;
}

async function run() {
  const args = parseArgs(process.argv);

  if (args['generate-sql']) {
    let stream;
    if (args.file) {
      stream = fs.createReadStream(args.file, 'utf8');
    } else {
      const axios = require('axios');
      const resp = await axios.get(DEFAULT_URL, { responseType: 'stream', timeout: 60000 });
      stream = resp.data;
    }
    const rows = await parseCsvStream(stream, args.limit || 2600);
    const outPath = args.out ? path.resolve(args.out) : DEFAULT_SQL_OUT;
    generateSqlFile(rows, outPath);
    const nseCount = rows.filter((r) => r.exchange === 'NSE').length;
    const bseCount = rows.filter((r) => r.exchange === 'BSE').length;
    console.log(`Generated ${outPath}: ${rows.length} stocks (NSE: ${nseCount}, BSE: ${bseCount})`);
    process.exit(0);
  }

  // Live DB import / refresh
  const db = require('../src/models');
  await db.sequelize.authenticate();

  if (args.file) {
    const stream = fs.createReadStream(args.file, 'utf8');
    const rows = await parseCsvStream(stream, args.limit || 2600);
    const result = await StockMaster.upsert(rows);
    console.log('Imported from file:', result);
  } else {
    const result = await StockMaster.sync({ force: Boolean(args.refresh) });
    console.log('Synced from Dhan master:', result);
  }

  const [counts] = await db.sequelize.query(
    'SELECT COUNT(*) AS total, COUNT(DISTINCT symbol) AS unique_symbols, SUM(is_active = 1) AS active FROM stocks'
  );
  console.log('Database stocks summary:', counts[0]);
  process.exit(0);
}

if (require.main === module) {
  run().catch((err) => {
    console.error('import_stocks failed:', err.message);
    process.exit(1);
  });
}

module.exports = { parseCsvStream, generateSqlFile };
