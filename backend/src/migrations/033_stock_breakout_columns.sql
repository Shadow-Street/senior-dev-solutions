-- Migration: 033_stock_breakout_columns.sql
-- Description:
--   Ensures `day_high`, `day_low`, `year_high`, `year_low`, and `avg_volume`
--   exist on `stocks` with DEFAULT NULL for databases created via sequelize.sync().
-- RE-RUNNABLE: every column is guarded via information_schema.

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'day_high');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `day_high` DECIMAL(15,2) NULL DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'day_low');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `day_low` DECIMAL(15,2) NULL DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'year_high');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `year_high` DECIMAL(15,2) NULL DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'year_low');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `year_low` DECIMAL(15,2) NULL DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND COLUMN_NAME = 'avg_volume');
SET @sql = IF(@missing, 'ALTER TABLE `stocks` ADD COLUMN `avg_volume` BIGINT NULL DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
