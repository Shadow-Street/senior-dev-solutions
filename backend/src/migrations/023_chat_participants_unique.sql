-- Migration: 023_chat_participants_unique.sql
-- Description:
--   One participant row per (chat_room_id, user_id). Migration 002 declared
--   UNIQUE KEY unique_participant, but a table created by sequelize.sync()
--   has no such key, so two concurrent joins (REST join, WebSocket join,
--   invite redemption) could insert two rows; muting one row left the other
--   unmuted. The API now resolves a unique-key clash to the existing row
--   (utils/roomAccess.ensureParticipant) and mutes every row for the user.
--
-- NO DATA IS DELETED. Step 1 only REPORTS duplicate pairs. The unique key is
-- added in step 2 only when there are none (and when no unique key on these
-- columns exists yet); otherwise it is skipped and step 1's output says why.
-- To resolve duplicates, review step 1's rows with the owner of the data and
-- remove the extra rows by hand (keep the oldest; keep muted = 1 if any row
-- is muted), then run this file again.
--
-- RE-RUNNABLE: both steps are idempotent.
-- RELEASE ORDER: any; the API works with or without the key.

-- Step 1: report duplicates (read-only).
SELECT chat_room_id, user_id, COUNT(*) AS rows_for_pair, MAX(muted) AS any_muted
FROM chat_room_participants
GROUP BY chat_room_id, user_id
HAVING COUNT(*) > 1;

-- Step 2: add the unique key only when it is missing and safe to add.
SET @has_unique = (
  SELECT COUNT(*) FROM (
    SELECT INDEX_NAME
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'chat_room_participants' AND NON_UNIQUE = 0
    GROUP BY INDEX_NAME
    HAVING SUM(COLUMN_NAME IN ('chat_room_id', 'user_id')) = 2 AND COUNT(*) = 2
  ) AS u
);
SET @duplicates = (
  SELECT COUNT(*) FROM (
    SELECT 1 FROM chat_room_participants GROUP BY chat_room_id, user_id HAVING COUNT(*) > 1
  ) AS d
);
SET @sql = IF(@has_unique = 0 AND @duplicates = 0,
  'ALTER TABLE `chat_room_participants` ADD UNIQUE KEY `unique_participant` (`chat_room_id`, `user_id`)',
  'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SELECT IF(@has_unique > 0, 'unique key already present',
          IF(@duplicates > 0, CONCAT('SKIPPED: ', @duplicates, ' duplicate pair(s) - see step 1'), 'unique key added')) AS result;

-- Rollback (only if this file added the key):
-- ALTER TABLE `chat_room_participants` DROP INDEX `unique_participant`;
