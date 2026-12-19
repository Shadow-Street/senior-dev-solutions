-- Migration: 031_announcements_and_ads_enhancements.sql
-- Description:
--   1. Ensures `announcements` table exists and adds UI/targeting/schedule columns
--      plus `announcement_dismissals` for persistent per-user dismissal.
--   2. Enhances `ad_campaigns` with placement, frequency, visibility, creative_url,
--      cta_link, billing_model, cost calculation fields, and pending/rejected statuses.
--
-- RE-RUNNABLE: every table/column/index is guarded.

CREATE TABLE IF NOT EXISTS `announcements` (
  `id` CHAR(36) NOT NULL PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL,
  `message` TEXT NOT NULL,
  `type` VARCHAR(50) NOT NULL DEFAULT 'info',
  `priority` VARCHAR(20) NOT NULL DEFAULT 'normal',
  `target` VARCHAR(50) NOT NULL DEFAULT 'all',
  `target_audience` VARCHAR(50) NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `starts_at` DATETIME NULL,
  `ends_at` DATETIME NULL,
  `gradient` VARCHAR(100) NULL,
  `icon` VARCHAR(50) NULL,
  `animation` VARCHAR(50) NULL,
  `action_url` VARCHAR(500) NULL,
  `action_label` VARCHAR(100) NULL,
  `created_by` CHAR(36) NULL,
  `created_by_name` VARCHAR(255) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_announcements_active_dates` (`is_active`, `starts_at`, `ends_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Add missing columns to announcements if table pre-existed
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'announcements' AND COLUMN_NAME = 'target_audience');
SET @sql = IF(@missing, 'ALTER TABLE `announcements` ADD COLUMN `target_audience` VARCHAR(50) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'announcements' AND COLUMN_NAME = 'gradient');
SET @sql = IF(@missing, 'ALTER TABLE `announcements` ADD COLUMN `gradient` VARCHAR(100) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'announcements' AND COLUMN_NAME = 'icon');
SET @sql = IF(@missing, 'ALTER TABLE `announcements` ADD COLUMN `icon` VARCHAR(50) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'announcements' AND COLUMN_NAME = 'animation');
SET @sql = IF(@missing, 'ALTER TABLE `announcements` ADD COLUMN `animation` VARCHAR(50) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'announcements' AND COLUMN_NAME = 'action_url');
SET @sql = IF(@missing, 'ALTER TABLE `announcements` ADD COLUMN `action_url` VARCHAR(500) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'announcements' AND COLUMN_NAME = 'action_label');
SET @sql = IF(@missing, 'ALTER TABLE `announcements` ADD COLUMN `action_label` VARCHAR(100) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'announcements' AND COLUMN_NAME = 'created_by_name');
SET @sql = IF(@missing, 'ALTER TABLE `announcements` ADD COLUMN `created_by_name` VARCHAR(255) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS `announcement_dismissals` (
  `id` CHAR(36) NOT NULL PRIMARY KEY,
  `announcement_id` CHAR(36) NOT NULL,
  `user_id` CHAR(36) NOT NULL,
  `dismissed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uk_announcement_user_dismissal` (`announcement_id`, `user_id`),
  INDEX `idx_announcement_dismissals_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Enhance ad_campaigns with UI-aligned columns
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'title');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `title` VARCHAR(255) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'creative_url');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `creative_url` VARCHAR(500) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'cta_link');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `cta_link` VARCHAR(500) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'vendor_id');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `vendor_id` CHAR(36) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'billing_model');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `billing_model` VARCHAR(30) NULL DEFAULT ''cpc''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'cpc_rate');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `cpc_rate` DECIMAL(10,2) NULL DEFAULT 0', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'weekly_fee');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `weekly_fee` DECIMAL(15,2) NULL DEFAULT 0', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'monthly_fee');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `monthly_fee` DECIMAL(15,2) NULL DEFAULT 0', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'total_budget');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `total_budget` DECIMAL(15,2) NULL DEFAULT 0', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'daily_budget');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `daily_budget` DECIMAL(15,2) NULL DEFAULT 0', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'placement_locations');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `placement_locations` JSON NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'display_frequency');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `display_frequency` INT NOT NULL DEFAULT 1', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'visibility_rules');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `visibility_rules` JSON NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'target_sectors');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `target_sectors` JSON NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'target_stocks');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `target_stocks` JSON NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'rejection_reason');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `rejection_reason` TEXT NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'revenue_generated');
SET @sql = IF(@missing, 'ALTER TABLE `ad_campaigns` ADD COLUMN `revenue_generated` DECIMAL(15,2) NULL DEFAULT 0', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Widen status column on ad_campaigns from ENUM to VARCHAR(30) so pending/rejected work cleanly
SET @is_enum = (SELECT COUNT(*) > 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ad_campaigns' AND COLUMN_NAME = 'status' AND DATA_TYPE = 'enum');
SET @sql = IF(@is_enum, 'ALTER TABLE `ad_campaigns` MODIFY COLUMN `status` VARCHAR(30) NOT NULL DEFAULT ''pending''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
