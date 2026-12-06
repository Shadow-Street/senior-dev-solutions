-- Migration: 016_user_sanctions.sql
-- Description:
--   Account sanctions for User Management and Content Moderation (PPT
--   "Protocall Errors and priorities", slides 1, 7 and 9):
--     * users.status gains 'suspended' and 'banned' next to the values either
--       schema version already had (001 created active/inactive/suspended/
--       pending; the model used active/inactive/banned). Superset, so no
--       existing value becomes invalid.
--     * user_sanctions keeps the history of every warning, suspension, block,
--       deactivation and reactivation: who, why, until when, from which screen.
--
-- RE-RUNNABLE: the ENUM change is idempotent, the table is CREATE IF NOT
-- EXISTS, and indexes are added only when missing.
-- RELEASE ORDER: apply, then deploy the API. Before it is applied the API
-- still runs; suspending/blocking answers 503 and sign-in checks fail closed
-- for a 'suspended' user whose history cannot be read.

UPDATE users SET status = 'active' WHERE status IS NULL OR status = '';
ALTER TABLE users MODIFY COLUMN status ENUM('active', 'inactive', 'suspended', 'banned', 'pending') NOT NULL DEFAULT 'active';

CREATE TABLE IF NOT EXISTS user_sanctions (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    user_id CHAR(36) NOT NULL,
    action VARCHAR(20) NOT NULL,
    reason VARCHAR(500) NULL,
    ends_at DATETIME NULL,
    lifted_at DATETIME NULL,
    lifted_by CHAR(36) NULL,
    actor_id CHAR(36) NULL,
    source VARCHAR(30) NOT NULL DEFAULT 'user_management',
    report_id CHAR(36) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_user_sanctions_user (user_id, created_at),
    INDEX idx_user_sanctions_open (user_id, action, lifted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `user_sanctions` ADD INDEX `idx_user_sanctions_user` (`user_id`, `created_at`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_sanctions' AND INDEX_NAME = 'idx_user_sanctions_user');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `user_sanctions` ADD INDEX `idx_user_sanctions_open` (`user_id`, `action`, `lifted_at`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_sanctions' AND INDEX_NAME = 'idx_user_sanctions_open');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ===========================================================================
-- ROLLBACK (manual; commented out on purpose)
-- ===========================================================================
-- Reverting the ENUM would fail while any row is 'suspended' or 'banned';
-- reactivate those users first.
-- DROP TABLE IF EXISTS `user_sanctions`;
