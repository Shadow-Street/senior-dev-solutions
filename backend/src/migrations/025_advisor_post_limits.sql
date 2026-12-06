-- Migration: 025_advisor_post_limits.sql
-- Description:
--   Advisor recommendation limits and the usage tracker (client bug deck,
--   slides 17-18). Two NEW tables, no change to any existing table:
--     * advisor_plan_limits  - insert-only history of a plan's limit
--         (limit_count NULL = unlimited, limit_period week|month,
--         effective_from). The limit in force is the latest row with
--         effective_from <= now.
--     * advisor_post_usage   - ledger: one row the first time a published
--         recommendation reaches a plan; UNIQUE (post_id, plan_id). Never
--         deleted when a post is edited, unpublished or deleted, so deleting a
--         post does not give allowance back.
--
--   * BACKFILL: one usage row per (existing published subscriber-only
--     recommendation, plan it reaches), published_at = COALESCE(notified_at,
--     created_at), so posts published before this release already count in the
--     right week/month. INSERT IGNORE on UNIQUE (post_id, plan_id) makes it
--     re-runnable. The API does not depend on it: editing a live post never
--     charges plans the post already reached.
--
-- RE-RUNNABLE: CREATE TABLE IF NOT EXISTS, and indexes are added only when
-- missing (also repairs tables that sequelize.sync() created first without the
-- named indexes). Existing data is never changed or deleted; the only write is
-- the INSERT IGNORE backfill into the new advisor_post_usage table.
-- RELEASE ORDER: any. sequelize.sync() creates both tables at API boot; this
-- file adds the indexes. Until the tables exist the usage endpoint answers 503
-- and publishing is NOT blocked (the API logs it).

CREATE TABLE IF NOT EXISTS advisor_plan_limits (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    plan_id CHAR(36) NOT NULL,
    advisor_id CHAR(36) NOT NULL,
    limit_count INT NULL,
    limit_period VARCHAR(8) NOT NULL DEFAULT 'week',
    effective_from DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_by CHAR(36) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_plan_limits_plan_effective (plan_id, effective_from),
    INDEX idx_plan_limits_advisor (advisor_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS advisor_post_usage (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    advisor_id CHAR(36) NOT NULL,
    plan_id CHAR(36) NOT NULL,
    post_id CHAR(36) NOT NULL,
    published_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_post_usage_post_plan (post_id, plan_id),
    INDEX idx_post_usage_plan_published (plan_id, published_at),
    INDEX idx_post_usage_advisor (advisor_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Add indexes that are missing (a table sequelize.sync() created first has them
-- only if the model declared them; this is idempotent either way).
SET @missing_1 = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'advisor_plan_limits' AND INDEX_NAME = 'idx_plan_limits_plan_effective');
SET @sql = IF(@missing_1, 'ALTER TABLE `advisor_plan_limits` ADD INDEX `idx_plan_limits_plan_effective` (`plan_id`, `effective_from`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing_2 = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'advisor_post_usage' AND INDEX_NAME = 'idx_post_usage_plan_published');
SET @sql = IF(@missing_2, 'ALTER TABLE `advisor_post_usage` ADD INDEX `idx_post_usage_plan_published` (`plan_id`, `published_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Fails (deleting nothing) if duplicate (post_id, plan_id) rows exist.
SET @missing_3 = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'advisor_post_usage' AND INDEX_NAME = 'uq_post_usage_post_plan');
SET @sql = IF(@missing_3, 'ALTER TABLE `advisor_post_usage` ADD UNIQUE KEY `uq_post_usage_post_plan` (`post_id`, `plan_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing_4 = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'advisor_plan_limits' AND INDEX_NAME = 'idx_plan_limits_advisor');
SET @sql = IF(@missing_4, 'ALTER TABLE `advisor_plan_limits` ADD INDEX `idx_plan_limits_advisor` (`advisor_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing_5 = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'advisor_post_usage' AND INDEX_NAME = 'idx_post_usage_advisor');
SET @sql = IF(@missing_5, 'ALTER TABLE `advisor_post_usage` ADD INDEX `idx_post_usage_advisor` (`advisor_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Backfill (re-runnable; needs the UNIQUE key above to de-duplicate).
-- Reach rule = canRead: no required plan (or one that no longer exists) -> every
-- plan of the advisor; required plan P -> P and every plan priced >= P.
-- Counting rule = published, subscribers-only, and a recommendation (post_type
-- 'recommendation' or a call set) or a symbol with a target / stop loss.

INSERT IGNORE INTO advisor_post_usage (id, advisor_id, plan_id, post_id, published_at)
SELECT UUID(), p.advisor_id, sp.id, p.id, COALESCE(p.notified_at, p.created_at)
FROM advisor_posts p
JOIN subscription_plans sp ON sp.advisor_id = p.advisor_id
LEFT JOIN subscription_plans req ON req.id = p.required_plan_id
WHERE p.status = 'published'
  AND p.visibility = 'subscribers'
  AND (
    p.post_type = 'recommendation'
    OR (p.recommendation_type IS NOT NULL AND p.recommendation_type <> '')
    OR (p.stock_symbol IS NOT NULL AND p.stock_symbol <> '' AND (p.target_price IS NOT NULL OR p.stop_loss IS NOT NULL))
  )
  AND (
    p.required_plan_id IS NULL OR req.id IS NULL
    OR sp.id = req.id OR sp.price >= req.price
  );

-- Rollback (removes the tracker history; only if nothing else depends on it):
-- DROP TABLE IF EXISTS advisor_post_usage;
-- DROP TABLE IF EXISTS advisor_plan_limits;
