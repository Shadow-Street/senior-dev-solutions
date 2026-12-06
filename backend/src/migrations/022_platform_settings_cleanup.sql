-- Migration: 022_platform_settings_cleanup.sql
-- Description:
--   Removes credentials that the retired "Payment Gateway" and "API Credentials"
--   screens wrote into platform_settings. Nothing on the server ever read these
--   rows — Razorpay uses RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET /
--   RAZORPAY_WEBHOOK_SECRET from the API environment — but every admin could
--   read them back, and before SEC-43 they were served to anonymous callers.
--   The API now refuses to store or return these keys (PlatformSettingsService
--   ENV_ONLY_KEYS); this deletes copies left from before that change.
--
--   No schema change is needed for the managed settings (they are ordinary
--   platform_settings rows) or for the Static Pages editor (static_pages,
--   created by an earlier migration / sequelize.sync()). Everything works
--   before this file is applied; applying it only removes the stale secrets.
--
-- RE-RUNNABLE: a DELETE by key; running it again deletes nothing.
--
-- ROLLBACK: none, deliberately. The deleted values are secrets that must live
--   in the server environment; if a value is still needed, set it there
--   (it is where the code reads it from). Take a backup first if your policy
--   requires one:
--     SELECT `key`, updated_at FROM platform_settings WHERE `key` IN (...);
--   (do not export the values themselves into tickets or chat).
--
-- RELEASE ORDER: deploy the API change first (so nothing writes these keys
--   again), then apply this file. Not run by the assistant.

DELETE FROM platform_settings
WHERE `key` IN (
    'razorpay_key_secret',
    'razorpay_webhook_secret',
    'stripe_secret_key',
    'stripe_webhook_secret',
    'stock_data_api_key',
    'news_api_key',
    'google_maps_api_key'
);
