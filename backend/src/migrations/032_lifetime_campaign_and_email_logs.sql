-- Migration: 032_lifetime_campaign_and_email_logs.sql
-- Description:
--   1. Creates `lifetime_campaigns` table for concurrency-safe registration-based
--      lifetime free access campaigns (locked with SELECT ... FOR UPDATE).
--   2. Ensures `email_templates` and `email_logs` tables exist with indexes for
--      deduplication and delivery reporting.
--
-- RE-RUNNABLE: every table and index is guarded.

CREATE TABLE IF NOT EXISTS `lifetime_campaigns` (
  `id` CHAR(36) NOT NULL PRIMARY KEY,
  `name` VARCHAR(150) NOT NULL DEFAULT 'Early Member Lifetime Free Access',
  `is_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `max_eligible_users` INT NOT NULL DEFAULT 100,
  `eligible_count` INT NOT NULL DEFAULT 0,
  `plan_id` CHAR(36) NULL,
  `start_date` DATETIME NULL,
  `end_date` DATETIME NULL,
  `updated_by` CHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_lifetime_campaigns_enabled` (`is_enabled`, `start_date`, `end_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `email_templates` (
  `id` CHAR(36) NOT NULL PRIMARY KEY,
  `name` VARCHAR(100) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `body` TEXT NOT NULL,
  `type` VARCHAR(50) NULL,
  `variables` JSON NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uk_email_templates_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `email_logs` (
  `id` CHAR(36) NOT NULL PRIMARY KEY,
  `user_id` CHAR(36) NULL,
  `template_id` CHAR(36) NULL,
  `template_key` VARCHAR(100) NULL,
  `dedupe_key` VARCHAR(255) NULL,
  `to_email` VARCHAR(255) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `body` MEDIUMTEXT NULL,
  `status` VARCHAR(30) NOT NULL DEFAULT 'queued',
  `sent_at` DATETIME NULL,
  `error_message` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_email_logs_status_created` (`status`, `created_at`),
  INDEX `idx_email_logs_dedupe` (`dedupe_key`),
  INDEX `idx_email_logs_to_email` (`to_email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Add template_key and dedupe_key to email_logs if table pre-existed from 007
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'email_logs' AND COLUMN_NAME = 'template_key');
SET @sql = IF(@missing, 'ALTER TABLE `email_logs` ADD COLUMN `template_key` VARCHAR(100) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'email_logs' AND COLUMN_NAME = 'dedupe_key');
SET @sql = IF(@missing, 'ALTER TABLE `email_logs` ADD COLUMN `dedupe_key` VARCHAR(255) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'email_logs' AND INDEX_NAME = 'idx_email_logs_dedupe');
SET @sql = IF(@missing, 'ALTER TABLE `email_logs` ADD INDEX `idx_email_logs_dedupe` (`dedupe_key`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
