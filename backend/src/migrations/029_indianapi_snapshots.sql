-- Migration: 029_indianapi_snapshots.sql
-- Description:
--   Storage for the IndianAPI end-of-day fallback (services/IndianApiService.js).
--     market_feed_snapshots  one row per feed (nse_most_active, trending, ipo, ...):
--                            normalised payload JSON, fetched_at (last good fetch),
--                            attempted_at (cross-server claim), last_error (code only)
--     api_request_usage      monthly request counter per provider; usage_key is
--                            'indianapi:YYYY-MM' (UTC month). The service takes one
--                            unit with UPDATE ... WHERE count < cap before every call.
--   No secrets are stored: the API key stays in INDIANAPI_KEY.
--
-- RE-RUNNABLE: CREATE TABLE IF NOT EXISTS. Nothing existing is changed or deleted.
-- RELEASE ORDER: after 028 (rows are linked through the stock master columns
--   isin / base_symbol / instrument_type). 029 itself can go any time:
--   sequelize.sync() creates both tables at API boot (same columns, unique keys
--   from the models). Enable the schedule with INDIANAPI_SYNC=on on ONE instance.
-- ROLLBACK: DROP TABLE market_feed_snapshots, api_request_usage;
--   (loses only cached snapshots and this month's request count.)

CREATE TABLE IF NOT EXISTS market_feed_snapshots (
    id CHAR(36) PRIMARY KEY,
    feed VARCHAR(64) NOT NULL,
    payload JSON NULL,
    fetched_at DATETIME NULL,
    attempted_at DATETIME NULL,
    last_error VARCHAR(64) NULL,
    created_at DATETIME NULL,
    updated_at DATETIME NULL,
    UNIQUE KEY feed (feed)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS api_request_usage (
    id CHAR(36) PRIMARY KEY,
    usage_key VARCHAR(64) NOT NULL,
    count INT NOT NULL DEFAULT 0,
    created_at DATETIME NULL,
    updated_at DATETIME NULL,
    UNIQUE KEY usage_key (usage_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
