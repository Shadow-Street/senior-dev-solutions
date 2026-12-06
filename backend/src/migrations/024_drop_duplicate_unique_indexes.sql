-- Migration: 024_drop_duplicate_unique_indexes.sql
-- Description:
--   Removes duplicate single-column UNIQUE indexes left behind by past runs of
--   `sequelize.sync({ alter: true })` (now commented out in server.js). Each
--   run added another copy (email, email_2, ... email_63), so `users`,
--   `stocks` and `feature_configs` reached MySQL's 64-index limit and any new
--   index on them fails with ER_TOO_MANY_KEYS (migration 017 adds one on
--   users.custom_role_id). Duplicates also slow every write to those tables.
--
--   For each (table, column) below, ONE unique index on that column is kept
--   (the alphabetically first name, normally the plain column name) and the
--   other single-column unique indexes on the same column are dropped.
--   Uniqueness is unchanged and NO DATA is touched. Nothing happens for a
--   table/column that has zero or one such index.
--
-- RE-RUNNABLE: a second run finds one index per column and drops nothing.
-- RELEASE ORDER: apply before 017 on databases that hit ER_TOO_MANY_KEYS;
--   harmless anywhere else.

SET SESSION group_concat_max_len = 1000000;

-- users.email -------------------------------------------------------------
SET @keep = (SELECT MIN(INDEX_NAME) FROM (
  SELECT INDEX_NAME FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
  GROUP BY INDEX_NAME HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'email') k);
SET @sql = (SELECT IF(COUNT(*) = 0, 'DO 0',
  CONCAT('ALTER TABLE `users` ', GROUP_CONCAT(CONCAT('DROP INDEX `', INDEX_NAME, '`') SEPARATOR ', ')))
  FROM (
    SELECT INDEX_NAME FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
    GROUP BY INDEX_NAME HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'email'
  ) d WHERE INDEX_NAME <> @keep);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- stocks.symbol -----------------------------------------------------------
SET @keep = (SELECT MIN(INDEX_NAME) FROM (
  SELECT INDEX_NAME FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
  GROUP BY INDEX_NAME HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'symbol') k);
SET @sql = (SELECT IF(COUNT(*) = 0, 'DO 0',
  CONCAT('ALTER TABLE `stocks` ', GROUP_CONCAT(CONCAT('DROP INDEX `', INDEX_NAME, '`') SEPARATOR ', ')))
  FROM (
    SELECT INDEX_NAME FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stocks' AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
    GROUP BY INDEX_NAME HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'symbol'
  ) d WHERE INDEX_NAME <> @keep);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- feature_configs.feature_key ---------------------------------------------
SET @keep = (SELECT MIN(INDEX_NAME) FROM (
  SELECT INDEX_NAME FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feature_configs' AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
  GROUP BY INDEX_NAME HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'feature_key') k);
SET @sql = (SELECT IF(COUNT(*) = 0, 'DO 0',
  CONCAT('ALTER TABLE `feature_configs` ', GROUP_CONCAT(CONCAT('DROP INDEX `', INDEX_NAME, '`') SEPARATOR ', ')))
  FROM (
    SELECT INDEX_NAME FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feature_configs' AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
    GROUP BY INDEX_NAME HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'feature_key'
  ) d WHERE INDEX_NAME <> @keep);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ===========================================================================
-- ROLLBACK (manual; commented out on purpose)
-- ===========================================================================
-- Nothing to restore: the dropped indexes were exact duplicates of the one
-- kept. Re-adding them is never needed.
