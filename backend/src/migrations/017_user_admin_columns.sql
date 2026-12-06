-- Migration: 017_user_admin_columns.sql
-- Description:
--   Super Admin › User Management and Roles & Permissions (PPT "Protocall
--   Errors and priorities", slides 1 and 7):
--     * users.trust_score     the score "Adjust Trust Score" changes (0-100,
--                             default 50). Databases built from migration 001
--                             already have it; databases built by
--                             sequelize.sync() from models/User.js do not, so
--                             the screen's adjustments were silently dropped.
--     * users.custom_role_id  the custom role (roles.id) a sub_admin holds,
--                             which decides the admin sections they may use.
--     * users.app_role        ENUM -> VARCHAR(50) on 001-built databases.
--     * permissions.name      unique (refuses, never deletes, on duplicates).
--
--   Neither column is declared in models/User.js on purpose: the model is read
--   on every authenticated request, and a declared-but-missing column would
--   break all of them until this ran. services/AdminUserService.js reads and
--   writes these columns with parameterised SQL after utils/userSchema.js has
--   confirmed they exist.
--
-- RE-RUNNABLE: every ADD / MODIFY is guarded by an information_schema check.
-- RELEASE ORDER: apply, then restart the API (the column check is cached per
-- process). Before it is applied the API still runs: trust-score changes and
-- custom-role assignment answer 503; everything else in User Management works.

SET @sql = (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `users` ADD COLUMN `trust_score` INT NOT NULL DEFAULT 50',
  'DO 0') FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'trust_score');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 001 created trust_score as nullable; give existing NULLs the default.
UPDATE `users` SET `trust_score` = 50 WHERE `trust_score` IS NULL;

SET @sql = (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `users` ADD COLUMN `custom_role_id` CHAR(36) NULL',
  'DO 0') FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'custom_role_id');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `users` ADD INDEX `idx_users_custom_role` (`custom_role_id`)',
  'DO 0') FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'idx_users_custom_role');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- No foreign key to roles(id): roles may have been created by
-- sequelize.sync() with a different id type/collation, and the API refuses to
-- delete a custom role that users still hold.

-- users.app_role: databases built from migration 001 have
-- ENUM('user','admin','super_admin','advisor','finfluencer'), which rejects
-- sub_admin and portfolio_manager (both assignable in User Management; the API
-- answers 503 for them until this runs). VARCHAR(50) holds every old value, so
-- this is a superset change. Skipped when the column is already a VARCHAR
-- (databases built by sequelize.sync()).
SET @sql = (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE `users` MODIFY COLUMN `app_role` VARCHAR(50) NULL DEFAULT ''user''',
  'DO 0') FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'app_role' AND DATA_TYPE = 'enum');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- permissions.name: one row per permission key. Databases built by
-- sequelize.sync() have no unique key here, and two first loads of Roles &
-- Permissions could each create the catalogue (fixed in the API too).
-- Duplicates are NOT deleted: this lists them, and the ALTER below then fails
-- with "Duplicate entry" and changes nothing. Merge the duplicates' grants
-- (role_permissions / role_template_permissions) onto one row by hand, remove
-- the extra rows, and run the migration again. Skipped when any unique index
-- on `name` already exists (migration 001 creates one).
SELECT name, COUNT(*) AS copies FROM permissions WHERE name IS NOT NULL GROUP BY name HAVING COUNT(*) > 1;
SET @sql = (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `permissions` ADD UNIQUE INDEX `uk_permissions_name` (`name`)',
  'DO 0') FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'permissions' AND COLUMN_NAME = 'name' AND NON_UNIQUE = 0);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ===========================================================================
-- ROLLBACK (manual; commented out on purpose)
-- ===========================================================================
-- Users holding a custom role fall back to the plain sub_admin permissions.
-- ALTER TABLE `users` DROP INDEX `idx_users_custom_role`;
-- ALTER TABLE `users` DROP COLUMN `custom_role_id`;
-- Only on databases that did NOT have trust_score before (sync-built):
-- ALTER TABLE `users` DROP COLUMN `trust_score`;
-- Only if uk_permissions_name was added by this migration:
-- ALTER TABLE `permissions` DROP INDEX `uk_permissions_name`;
-- app_role is left as VARCHAR: narrowing it back to the 001 ENUM would fail
-- (or truncate) for every sub_admin / portfolio_manager / other role.
