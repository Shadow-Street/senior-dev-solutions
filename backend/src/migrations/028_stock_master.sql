-- Migration: 028_stock_master.sql
-- Description:
--   Turns the EXISTING `stocks` table into the stock master (no new table).
--   Rows are keyed by the app's canonical symbol (unique `symbol`):
--   RELIANCE.NS (NSE), RELIANCE.BO (BSE), ^NSEI (index), so NSE and BSE
--   listings never collide and the existing quote rows merge into master rows.
--   Filled by StockMasterService.sync() from Dhan's detailed scrip master.
--
--   Adds (each only when missing):
--     base_symbol      VARCHAR(40)  exchange trading symbol, e.g. RELIANCE (search)
--     isin             VARCHAR(12)  NULL when the exchange gives none (indices)
--     security_id      VARCHAR(20)  Dhan instrument/token id; NULL = not a master row
--     instrument_type  VARCHAR(20)  EQUITY | INDEX
--     series           VARCHAR(10)  NSE series (EQ/BE/BZ/SM/ST/RR/IV) or BSE group (A/B/T/X...)
--     industry         VARCHAR(100) (in 008's DDL; absent on DBs built by sequelize.sync)
--     is_active        TINYINT(1)   0 = no longer in the exchange master (never deleted)
--     last_updated     DATETIME     when a sync last confirmed/changed the row
--   Widens symbol to VARCHAR(50) (008 created VARCHAR(20); the model says 50,
--   and some exchange symbols plus ".NS" exceed 20).
--   Indexes: base_symbol, (is_active, exchange), security_id, isin, name(64).
--
-- RELEASE ORDER: apply BEFORE deploying the API. models/Stock.js now selects these
--   columns on every stocks query (quotes, watchlist, portfolio, search), and
--   sequelize.sync() does not add columns to an existing table: without 028 those
--   queries fail with "Unknown column".
--
-- RE-RUNNABLE: every change is guarded by information_schema, so a second run is a no-op.
-- DATA: no rows are changed. Existing rows keep security_id NULL until the first sync.
-- ROLLBACK (after taking a backup):
--   ALTER TABLE stocks DROP INDEX idx_stocks_base_symbol, DROP INDEX idx_stocks_active_exchange,
--     DROP INDEX idx_stocks_security_id, DROP INDEX idx_stocks_isin, DROP INDEX idx_stocks_name,
--     DROP COLUMN base_symbol, DROP COLUMN isin, DROP COLUMN security_id,
--     DROP COLUMN instrument_type, DROP COLUMN series;
--   (industry / is_active / last_updated may pre-date this migration: drop only if 008 did not create them.)

-- symbol: widen to 50 when shorter -------------------------------------------
SET @short = (SELECT COUNT(*) > 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'symbol' AND CHARACTER_MAXIMUM_LENGTH < 50);
SET @sql = IF(@short, 'ALTER TABLE `stocks` MODIFY COLUMN `symbol` VARCHAR(50) NOT NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- columns --------------------------------------------------------------------
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'base_symbol');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `base_symbol` VARCHAR(40) NULL AFTER `symbol`', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'isin');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `isin` VARCHAR(12) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'security_id');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `security_id` VARCHAR(20) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'instrument_type');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `instrument_type` VARCHAR(20) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'series');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `series` VARCHAR(10) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'industry');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `industry` VARCHAR(100) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'is_active');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `is_active` TINYINT(1) NOT NULL DEFAULT 1', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'last_updated');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `last_updated` DATETIME NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- currency is in the Sequelize model but not in 008's DDL; the master inserts INR.
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'currency');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `currency` VARCHAR(10) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- indexes --------------------------------------------------------------------
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND INDEX_NAME = 'idx_stocks_base_symbol');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD INDEX `idx_stocks_base_symbol` (`base_symbol`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND INDEX_NAME = 'idx_stocks_active_exchange');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD INDEX `idx_stocks_active_exchange` (`is_active`, `exchange`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND INDEX_NAME = 'idx_stocks_security_id');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD INDEX `idx_stocks_security_id` (`security_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND INDEX_NAME = 'idx_stocks_isin');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD INDEX `idx_stocks_isin` (`isin`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND INDEX_NAME = 'idx_stocks_name');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD INDEX `idx_stocks_name` (`name`(64))', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
