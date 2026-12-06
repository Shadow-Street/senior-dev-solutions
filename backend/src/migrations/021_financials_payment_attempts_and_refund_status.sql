-- Migration: 021_financials_payment_attempts_and_refund_status.sql
-- Description (client slide 11, Super Admin > Financials):
--   1. payment_attempts: one row per Razorpay order, so pending (order created,
--      not paid) and failed (payment.failed webhook) checkouts appear in the
--      admin Transactions list next to the captured payments that
--      subscription_transactions already holds. Written only by the API.
--   2. refund_requests.status becomes VARCHAR(32). Migration 006 created it as
--      ENUM('pending','approved','rejected','completed'); admin refund
--      processing also records 'failed' (the gateway refused the refund). The
--      new type is a superset, so every existing value stays valid.
--   3. refund_requests.amount (legacy column from 006, NOT NULL) becomes NULL-able:
--      the API writes refund_amount (migration 011) and never `amount`, so an
--      INSERT from the refund paths failed in strict mode on 006-built tables.
--   4. fund_transactions.transaction_type gains 'refund'. The refund ledger
--      (SubscriptionService.recordRefundLedger) writes it, but the column was
--      created by sequelize.sync() as ENUM('purchase','redemption','transfer',
--      'payment'), which strict mode rejects. Superset; only applied when the
--      column is an ENUM without 'refund'.
--   5. Lookup indexes the Financials reports and refund processing use.
--
-- RE-RUNNABLE: CREATE TABLE IF NOT EXISTS; every ALTER/INDEX is guarded by an
-- information_schema check (same pattern as 012/013/016).
-- RELEASE ORDER: either order works. Before it is applied the API still runs:
--   * sequelize.sync() at boot creates payment_attempts if it is missing; if it
--     cannot, recording an attempt is skipped (logged) and never fails a payment,
--     and the Transactions list shows captured payments and refunds only;
--   * a refund the gateway refuses is stored as 'pending' with the gateway's
--     reason in admin_notes when the column still rejects 'failed';
--   * the fund_transactions copy of a refund is skipped (logged) when the
--     column still rejects 'refund'; the subscription_transactions refund row,
--     which every report reads, is still written.
--
-- ROLLBACK (manual, after confirming no row uses the new value):
--   SELECT COUNT(*) FROM refund_requests WHERE status NOT IN ('pending','approved','rejected','completed');
--   ALTER TABLE refund_requests MODIFY COLUMN status ENUM('pending','approved','rejected','completed') DEFAULT 'pending';
--   DROP TABLE payment_attempts;            -- loses the pending/failed attempt history only
--   (fund_transactions: leave 'refund' in the ENUM; removing it fails while refund rows exist)
--   (indexes may be left in place; they change no behaviour)
--
-- Not run by the assistant. Take a backup and run it in a maintenance window.

-- ---------------------------------------------------------------------------
-- 1. payment_attempts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_attempts (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    order_id VARCHAR(64) NOT NULL,
    user_id CHAR(36) NULL,
    plan_id CHAR(36) NULL,
    kind VARCHAR(16) NULL,
    cycle VARCHAR(16) NULL,
    amount DECIMAL(10,2) NOT NULL DEFAULT 0,
    currency VARCHAR(8) NOT NULL DEFAULT 'INR',
    coupon_code VARCHAR(64) NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    payment_id VARCHAR(64) NULL,
    error_code VARCHAR(100) NULL,
    error_description VARCHAR(500) NULL,
    succeeded_at DATETIME NULL,
    failed_at DATETIME NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_payment_attempts_order (order_id),
    INDEX idx_payment_attempts_status (status, created_at),
    INDEX idx_payment_attempts_user (user_id),
    INDEX idx_payment_attempts_payment (payment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A table created earlier by sequelize.sync() has the unique key but not the lookup indexes.
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `payment_attempts` ADD INDEX `idx_payment_attempts_status` (`status`, `created_at`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payment_attempts' AND INDEX_NAME = 'idx_payment_attempts_status');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `payment_attempts` ADD INDEX `idx_payment_attempts_user` (`user_id`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payment_attempts' AND INDEX_NAME = 'idx_payment_attempts_user');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `payment_attempts` ADD INDEX `idx_payment_attempts_payment` (`payment_id`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payment_attempts' AND INDEX_NAME = 'idx_payment_attempts_payment');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 2. refund_requests.status: ENUM -> VARCHAR(32) (superset)
-- ---------------------------------------------------------------------------
SET @sql = (SELECT IF(COUNT(*) = 1, 'ALTER TABLE `refund_requests` MODIFY COLUMN `status` VARCHAR(32) NOT NULL DEFAULT ''pending''', 'DO 0') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'refund_requests' AND COLUMN_NAME = 'status' AND DATA_TYPE = 'enum');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 3. refund_requests.amount: NOT NULL -> NULL (legacy column, never written by the API)
-- ---------------------------------------------------------------------------
SET @sql = (SELECT IF(COUNT(*) = 1, 'ALTER TABLE `refund_requests` MODIFY COLUMN `amount` DECIMAL(15,2) NULL', 'DO 0') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'refund_requests' AND COLUMN_NAME = 'amount' AND IS_NULLABLE = 'NO');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 4. fund_transactions.transaction_type: add 'refund'
-- ---------------------------------------------------------------------------
SET @sql = (SELECT IF(COUNT(*) = 1, 'ALTER TABLE `fund_transactions` MODIFY COLUMN `transaction_type` ENUM(''purchase'',''redemption'',''transfer'',''payment'',''refund'') NOT NULL', 'DO 0') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'fund_transactions' AND COLUMN_NAME = 'transaction_type' AND DATA_TYPE = 'enum' AND COLUMN_TYPE NOT LIKE '%''refund''%');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 5. Lookup indexes
-- ---------------------------------------------------------------------------
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `refund_requests` ADD INDEX `idx_refund_requests_txn` (`transaction_id`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'refund_requests' AND INDEX_NAME = 'idx_refund_requests_txn');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `refund_requests` ADD INDEX `idx_refund_requests_rzp_refund` (`razorpay_refund_id`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'refund_requests' AND INDEX_NAME = 'idx_refund_requests_rzp_refund');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `subscription_transactions` ADD INDEX `idx_subscription_txn_type_date` (`transaction_type`, `date`)', 'DO 0') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription_transactions' AND INDEX_NAME = 'idx_subscription_txn_type_date');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
