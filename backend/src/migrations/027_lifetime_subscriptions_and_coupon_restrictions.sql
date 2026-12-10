-- Migration: 027_lifetime_subscriptions_and_coupon_restrictions.sql
-- Description:
--   Lifetime subscriptions (admin grants + lifetime 100%-off coupons) and
--   coupon restrictions. Adds columns only; no table is created or dropped.
--     subscriptions: is_lifetime TINYINT(1) NOT NULL DEFAULT 0,
--                    granted_by CHAR(36) NULL (admin user id, NULL for coupons),
--                    grant_source VARCHAR(20) NULL ('admin' | 'coupon'),
--                    index idx_subscriptions_lifetime_status (is_lifetime, status)
--     promo_codes:   grants_lifetime TINYINT(1) NOT NULL DEFAULT 0,
--                    allowed_user_ids JSON NULL (NULL/empty = everyone),
--                    allowed_roles JSON NULL    (NULL/empty = every role)
--   A lifetime row is a normal subscriptions row with is_lifetime = 1,
--   end_date = 9999-12-31 and auto_renew = 0; existing rows stay is_lifetime = 0.
--
-- RE-RUNNABLE: every column / index is added only when information_schema says
-- it is missing. Existing data is never changed or deleted.
-- RELEASE ORDER: apply BEFORE deploying the API that selects these columns
-- (sequelize.sync() does not add columns to existing tables).
--
-- ROLLBACK (only once no lifetime row / lifetime code exists, or access is lost):
--   ALTER TABLE subscriptions DROP INDEX idx_subscriptions_lifetime_status,
--     DROP COLUMN is_lifetime, DROP COLUMN granted_by, DROP COLUMN grant_source;
--   ALTER TABLE promo_codes DROP COLUMN grants_lifetime,
--     DROP COLUMN allowed_user_ids, DROP COLUMN allowed_roles;

-- subscriptions.is_lifetime
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND COLUMN_NAME = 'is_lifetime');
SET @sql = IF(@missing, 'ALTER TABLE `subscriptions` ADD COLUMN `is_lifetime` TINYINT(1) NOT NULL DEFAULT 0', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- subscriptions.granted_by
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND COLUMN_NAME = 'granted_by');
SET @sql = IF(@missing, 'ALTER TABLE `subscriptions` ADD COLUMN `granted_by` CHAR(36) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- subscriptions.grant_source
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND COLUMN_NAME = 'grant_source');
SET @sql = IF(@missing, 'ALTER TABLE `subscriptions` ADD COLUMN `grant_source` VARCHAR(20) NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- subscriptions index (is_lifetime, status)
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND INDEX_NAME = 'idx_subscriptions_lifetime_status');
SET @sql = IF(@missing, 'ALTER TABLE `subscriptions` ADD INDEX `idx_subscriptions_lifetime_status` (`is_lifetime`, `status`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- promo_codes.grants_lifetime
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'promo_codes' AND COLUMN_NAME = 'grants_lifetime');
SET @sql = IF(@missing, 'ALTER TABLE `promo_codes` ADD COLUMN `grants_lifetime` TINYINT(1) NOT NULL DEFAULT 0', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- promo_codes.allowed_user_ids
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'promo_codes' AND COLUMN_NAME = 'allowed_user_ids');
SET @sql = IF(@missing, 'ALTER TABLE `promo_codes` ADD COLUMN `allowed_user_ids` JSON NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- promo_codes.allowed_roles
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'promo_codes' AND COLUMN_NAME = 'allowed_roles');
SET @sql = IF(@missing, 'ALTER TABLE `promo_codes` ADD COLUMN `allowed_roles` JSON NULL', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
