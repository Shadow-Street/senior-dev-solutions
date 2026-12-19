-- Migration: 030_mobile_and_google_auth_indexes.sql
-- Description:
--   1. Adds country_code, mobile_number, mobile_verified, and
--      lifetime_popup_dismissed columns to `users`.
--   2. Adds composite unique index `idx_users_country_mobile` on
--      `(country_code, mobile_number)` (NULL values remain allowed so legacy
--      and Google-only users never collide).
--   3. Adds unique index `idx_users_google_id` on `users(google_id)`.
--   4. Widens `portfolio_holdings.stock_symbol` and `alert_settings.stock_symbol`
--      to VARCHAR(50) to match `stocks.symbol`.
--
-- RE-RUNNABLE: every column and index is guarded via information_schema.

-- users.country_code
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'country_code');
SET @sql = IF(@missing, 'ALTER TABLE `users` ADD COLUMN `country_code` VARCHAR(10) NULL AFTER `email`', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- users.mobile_number
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'mobile_number');
SET @sql = IF(@missing, 'ALTER TABLE `users` ADD COLUMN `mobile_number` VARCHAR(20) NULL AFTER `country_code`', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- users.mobile_verified
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'mobile_verified');
SET @sql = IF(@missing, 'ALTER TABLE `users` ADD COLUMN `mobile_verified` TINYINT(1) NOT NULL DEFAULT 0 AFTER `mobile_number`', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- users.lifetime_popup_dismissed
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'lifetime_popup_dismissed');
SET @sql = IF(@missing, 'ALTER TABLE `users` ADD COLUMN `lifetime_popup_dismissed` TINYINT(1) NOT NULL DEFAULT 0 AFTER `is_premium`', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- unique index on (country_code, mobile_number)
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'idx_users_country_mobile');
SET @sql = IF(@missing, 'ALTER TABLE `users` ADD UNIQUE INDEX `idx_users_country_mobile` (`country_code`, `mobile_number`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- unique index on google_id
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'idx_users_google_id');
SET @sql = IF(@missing, 'ALTER TABLE `users` ADD UNIQUE INDEX `idx_users_google_id` (`google_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- widen portfolio_holdings.stock_symbol to VARCHAR(50) if shorter
SET @short = (SELECT COUNT(*) > 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'portfolio_holdings' AND COLUMN_NAME = 'stock_symbol' AND CHARACTER_MAXIMUM_LENGTH < 50);
SET @sql = IF(@short, 'ALTER TABLE `portfolio_holdings` MODIFY COLUMN `stock_symbol` VARCHAR(50) NOT NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- widen alert_settings.stock_symbol to VARCHAR(50) if shorter
SET @short = (SELECT COUNT(*) > 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'alert_settings' AND COLUMN_NAME = 'stock_symbol' AND CHARACTER_MAXIMUM_LENGTH < 50);
SET @sql = IF(@short, 'ALTER TABLE `alert_settings` MODIFY COLUMN `stock_symbol` VARCHAR(50) NOT NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
