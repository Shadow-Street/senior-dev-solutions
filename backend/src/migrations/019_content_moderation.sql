-- Migration: 019_content_moderation.sql
-- Description:
--   Content Moderation workflow (PPT "Protocall Errors and priorities", slide 9):
--
--     * content_reports    the moderation queue: what members reported (a chat
--                          message, an advisor post, a user) and what the chat
--                          filter blocked automatically, with the admin's
--                          decision on each (status / decision / decided_by).
--                          UNIQUE(reporter_id, target_type, target_id) collapses
--                          repeat reports from one person; automatic flags have
--                          reporter_id NULL and are never collapsed.
--     * moderation_actions append-only history of every moderation decision
--                          (who, what, when, which report, outcome, note).
--                          Each row is mirrored into audit_logs too.
--
--   Warnings, suspensions and blocks themselves are recorded in user_sanctions
--   (migration 016) with source = 'moderation' and report_id set.
--
--   The legacy moderation_logs table (009) is left untouched: the dashboard
--   widgets still read it. Its shape differs between databases (009 vs a
--   sequelize.sync() copy of the model), so no backfill is attempted here.
--
-- RE-RUNNABLE: tables are CREATE IF NOT EXISTS and each index is added only
-- when missing (same information_schema pattern as 012-016). It also repairs a
-- table that sequelize.sync() created first without the indexes.
--
-- RELEASE ORDER: apply, then restart the API. Before it is applied the API
-- still runs: if the tables are missing the moderation endpoints answer 503
-- (MIGRATION_PENDING) and the admin screen says a database update is pending.
-- Not run by the assistant.

CREATE TABLE IF NOT EXISTS content_reports (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    target_type VARCHAR(20) NOT NULL,
    target_id CHAR(36) NULL,
    target_user_id CHAR(36) NULL,
    reporter_id CHAR(36) NULL,
    source VARCHAR(10) NOT NULL DEFAULT 'user',
    reason VARCHAR(30) NOT NULL,
    note VARCHAR(1000) NULL,
    content_snapshot TEXT NULL,
    context JSON NULL,
    severity VARCHAR(10) NOT NULL DEFAULT 'medium',
    status VARCHAR(12) NOT NULL DEFAULT 'pending',
    decision VARCHAR(20) NULL,
    decision_note VARCHAR(1000) NULL,
    decided_by CHAR(36) NULL,
    decided_at DATETIME NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_content_reports_reporter_target (reporter_id, target_type, target_id),
    INDEX idx_content_reports_status (status, created_at),
    INDEX idx_content_reports_target (target_type, target_id),
    INDEX idx_content_reports_target_user (target_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS moderation_actions (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    moderator_id CHAR(36) NOT NULL,
    report_id CHAR(36) NULL,
    action VARCHAR(20) NOT NULL,
    target_type VARCHAR(20) NULL,
    target_id CHAR(36) NULL,
    target_user_id CHAR(36) NULL,
    outcome VARCHAR(20) NULL,
    note VARCHAR(1000) NULL,
    details JSON NULL,
    ip_address VARCHAR(45) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_moderation_actions_created (created_at),
    INDEX idx_moderation_actions_report (report_id),
    INDEX idx_moderation_actions_target_user (target_user_id, created_at),
    INDEX idx_moderation_actions_moderator (moderator_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Indexes, for a table sequelize.sync() created before this file ran.
-- The UNIQUE key fails if duplicates already exist; find them with
--   SELECT reporter_id, target_type, target_id, COUNT(*) FROM content_reports
--   WHERE reporter_id IS NOT NULL GROUP BY 1, 2, 3 HAVING COUNT(*) > 1;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `content_reports` ADD UNIQUE KEY `uq_content_reports_reporter_target` (`reporter_id`, `target_type`, `target_id`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'content_reports' AND INDEX_NAME = 'uq_content_reports_reporter_target');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `content_reports` ADD INDEX `idx_content_reports_status` (`status`, `created_at`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'content_reports' AND INDEX_NAME = 'idx_content_reports_status');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `content_reports` ADD INDEX `idx_content_reports_target` (`target_type`, `target_id`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'content_reports' AND INDEX_NAME = 'idx_content_reports_target');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `content_reports` ADD INDEX `idx_content_reports_target_user` (`target_user_id`, `created_at`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'content_reports' AND INDEX_NAME = 'idx_content_reports_target_user');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `moderation_actions` ADD INDEX `idx_moderation_actions_created` (`created_at`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'moderation_actions' AND INDEX_NAME = 'idx_moderation_actions_created');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `moderation_actions` ADD INDEX `idx_moderation_actions_report` (`report_id`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'moderation_actions' AND INDEX_NAME = 'idx_moderation_actions_report');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `moderation_actions` ADD INDEX `idx_moderation_actions_target_user` (`target_user_id`, `created_at`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'moderation_actions' AND INDEX_NAME = 'idx_moderation_actions_target_user');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `moderation_actions` ADD INDEX `idx_moderation_actions_moderator` (`moderator_id`, `created_at`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'moderation_actions' AND INDEX_NAME = 'idx_moderation_actions_moderator');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ===========================================================================
-- ROLLBACK (manual; commented out on purpose)
-- ===========================================================================
-- Dropping these tables loses the moderation queue and its history. Export
-- them first if the audit trail must be kept (audit_logs keeps a copy of each
-- decision, user_sanctions keeps every warning/suspension/block).
-- DROP TABLE IF EXISTS `moderation_actions`;
-- DROP TABLE IF EXISTS `content_reports`;
