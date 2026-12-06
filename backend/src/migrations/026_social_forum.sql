-- Migration: 026_social_forum.sql
-- Description:
--   Social Forum (Reddit-style stock-market community): NINE NEW tables, no
--   change to any existing table.
--     forum_communities, forum_community_members, forum_posts, forum_comments,
--     forum_votes, forum_saved_posts, forum_follows, forum_profiles, forum_tags
--   Reports, moderation history, sanctions and notifications reuse the existing
--   content_reports (target_type 'forum_post' / 'forum_comment', VARCHAR(20),
--   needs no change), moderation_actions, user_sanctions and notifications.
--   Settings (spam filter, limits) live in platform_settings (section 'forum').
--
--   * forum_votes: UNIQUE (user_id, target_type, target_id): one vote per
--     member per post / comment (comments use value 1 = like). Counters on
--     forum_posts / forum_comments are recounted from these rows by the API.
--   * The 14 official communities are inserted with INSERT IGNORE on the UNIQUE
--     slug (the API also ensures them at first use), is_official = 1, no owner.
--
-- RE-RUNNABLE: CREATE TABLE IF NOT EXISTS, every index is added only when
-- missing (this also repairs tables sequelize.sync() created first, which have
-- the columns but may lack the named indexes), the seed is INSERT IGNORE.
-- Nothing existing is changed or deleted. A UNIQUE index fails (deleting
-- nothing) if duplicate rows already exist.
-- RELEASE ORDER: any. sequelize.sync() creates the tables at API boot; until
-- they exist every /api/forum route (except /meta/options) answers 503
-- MIGRATION_PENDING. Back up the database before applying it locally.

CREATE TABLE IF NOT EXISTS forum_communities (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    slug VARCHAR(80) NOT NULL,
    name VARCHAR(100) NOT NULL,
    description TEXT NULL,
    rules JSON NULL,
    icon_key VARCHAR(500) NULL,
    banner_key VARCHAR(500) NULL,
    type VARCHAR(12) NOT NULL DEFAULT 'public',
    is_official TINYINT(1) NOT NULL DEFAULT 0,
    created_by CHAR(36) NULL,
    member_count INT NOT NULL DEFAULT 0,
    post_count INT NOT NULL DEFAULT 0,
    status VARCHAR(12) NOT NULL DEFAULT 'active',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_forum_communities_slug (slug),
    UNIQUE KEY uq_forum_communities_name (name),
    INDEX idx_forum_communities_status_members (status, member_count),
    INDEX idx_forum_communities_status_created (status, created_at),
    INDEX idx_forum_communities_creator (created_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS forum_community_members (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    community_id CHAR(36) NOT NULL,
    user_id CHAR(36) NOT NULL,
    role VARCHAR(12) NOT NULL DEFAULT 'member',
    is_member TINYINT(1) NOT NULL DEFAULT 1,
    banned_until DATETIME NULL,
    ban_reason VARCHAR(300) NULL,
    banned_by CHAR(36) NULL,
    joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_forum_members_community_user (community_id, user_id),
    INDEX idx_forum_members_user (user_id),
    INDEX idx_forum_members_community_role (community_id, role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS forum_posts (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    slug VARCHAR(120) NOT NULL,
    community_id CHAR(36) NOT NULL,
    author_id CHAR(36) NOT NULL,
    title VARCHAR(300) NOT NULL,
    body MEDIUMTEXT NOT NULL,
    post_type VARCHAR(20) NOT NULL DEFAULT 'general_opinion',
    stock_symbol VARCHAR(20) NULL,
    stock_name VARCHAR(150) NULL,
    exchange VARCHAR(10) NULL,
    tags JSON NULL,
    links JSON NULL,
    attachments JSON NULL,
    visibility VARCHAR(10) NOT NULL DEFAULT 'everyone',
    status VARCHAR(10) NOT NULL DEFAULT 'draft',
    score INT NOT NULL DEFAULT 0,
    upvotes INT NOT NULL DEFAULT 0,
    downvotes INT NOT NULL DEFAULT 0,
    comment_count INT NOT NULL DEFAULT 0,
    view_count INT NOT NULL DEFAULT 0,
    hot_rank DOUBLE NOT NULL DEFAULT 0,
    is_pinned TINYINT(1) NOT NULL DEFAULT 0,
    is_locked TINYINT(1) NOT NULL DEFAULT 0,
    review_reason VARCHAR(300) NULL,
    moderation_note VARCHAR(300) NULL,
    moderated_by CHAR(36) NULL,
    edited_at DATETIME NULL,
    published_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_forum_posts_slug (slug),
    INDEX idx_forum_posts_community_new (community_id, status, published_at),
    INDEX idx_forum_posts_community_hot (community_id, status, hot_rank),
    INDEX idx_forum_posts_status_new (status, published_at),
    INDEX idx_forum_posts_status_hot (status, hot_rank),
    INDEX idx_forum_posts_status_score (status, score),
    INDEX idx_forum_posts_status_comments (status, comment_count),
    INDEX idx_forum_posts_author (author_id, status, created_at),
    INDEX idx_forum_posts_stock (stock_symbol, status, published_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS forum_comments (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    post_id CHAR(36) NOT NULL,
    parent_id CHAR(36) NULL,
    author_id CHAR(36) NOT NULL,
    body TEXT NOT NULL,
    depth INT NOT NULL DEFAULT 0,
    like_count INT NOT NULL DEFAULT 0,
    status VARCHAR(10) NOT NULL DEFAULT 'published',
    is_pinned TINYINT(1) NOT NULL DEFAULT 0,
    moderated_by CHAR(36) NULL,
    edited_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_forum_comments_thread (post_id, parent_id, created_at),
    INDEX idx_forum_comments_post_status (post_id, status),
    INDEX idx_forum_comments_author (author_id, created_at),
    INDEX idx_forum_comments_parent (parent_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS forum_votes (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    user_id CHAR(36) NOT NULL,
    target_type VARCHAR(10) NOT NULL,
    target_id CHAR(36) NOT NULL,
    value INT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_forum_votes_user_target (user_id, target_type, target_id),
    INDEX idx_forum_votes_target (target_type, target_id, value),
    INDEX idx_forum_votes_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS forum_saved_posts (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    user_id CHAR(36) NOT NULL,
    post_id CHAR(36) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_forum_saved_user_post (user_id, post_id),
    INDEX idx_forum_saved_user_created (user_id, created_at),
    INDEX idx_forum_saved_post (post_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS forum_follows (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    follower_id CHAR(36) NOT NULL,
    followee_id CHAR(36) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_forum_follows_pair (follower_id, followee_id),
    INDEX idx_forum_follows_followee (followee_id, created_at),
    INDEX idx_forum_follows_follower (follower_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS forum_profiles (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    user_id CHAR(36) NOT NULL,
    handle VARCHAR(30) NOT NULL,
    bio VARCHAR(500) NULL,
    interests JSON NULL,
    favourite_communities JSON NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_forum_profiles_user (user_id),
    UNIQUE KEY uq_forum_profiles_handle (handle)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS forum_tags (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    tag VARCHAR(40) NOT NULL,
    use_count INT NOT NULL DEFAULT 0,
    last_used_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_forum_tags_tag (tag),
    INDEX idx_forum_tags_use (use_count)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Add indexes that are missing (a table sequelize.sync() created first has them
-- only if the model declared them; this is idempotent either way).
SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_communities' AND INDEX_NAME = 'uq_forum_communities_slug');
SET @sql = IF(@missing, 'ALTER TABLE `forum_communities` ADD UNIQUE KEY `uq_forum_communities_slug` (`slug`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_communities' AND INDEX_NAME = 'uq_forum_communities_name');
SET @sql = IF(@missing, 'ALTER TABLE `forum_communities` ADD UNIQUE KEY `uq_forum_communities_name` (`name`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_communities' AND INDEX_NAME = 'idx_forum_communities_status_members');
SET @sql = IF(@missing, 'ALTER TABLE `forum_communities` ADD INDEX `idx_forum_communities_status_members` (`status`, `member_count`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_communities' AND INDEX_NAME = 'idx_forum_communities_status_created');
SET @sql = IF(@missing, 'ALTER TABLE `forum_communities` ADD INDEX `idx_forum_communities_status_created` (`status`, `created_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_communities' AND INDEX_NAME = 'idx_forum_communities_creator');
SET @sql = IF(@missing, 'ALTER TABLE `forum_communities` ADD INDEX `idx_forum_communities_creator` (`created_by`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_community_members' AND INDEX_NAME = 'uq_forum_members_community_user');
SET @sql = IF(@missing, 'ALTER TABLE `forum_community_members` ADD UNIQUE KEY `uq_forum_members_community_user` (`community_id`, `user_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_community_members' AND INDEX_NAME = 'idx_forum_members_user');
SET @sql = IF(@missing, 'ALTER TABLE `forum_community_members` ADD INDEX `idx_forum_members_user` (`user_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_community_members' AND INDEX_NAME = 'idx_forum_members_community_role');
SET @sql = IF(@missing, 'ALTER TABLE `forum_community_members` ADD INDEX `idx_forum_members_community_role` (`community_id`, `role`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_posts' AND INDEX_NAME = 'uq_forum_posts_slug');
SET @sql = IF(@missing, 'ALTER TABLE `forum_posts` ADD UNIQUE KEY `uq_forum_posts_slug` (`slug`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_posts' AND INDEX_NAME = 'idx_forum_posts_community_new');
SET @sql = IF(@missing, 'ALTER TABLE `forum_posts` ADD INDEX `idx_forum_posts_community_new` (`community_id`, `status`, `published_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_posts' AND INDEX_NAME = 'idx_forum_posts_community_hot');
SET @sql = IF(@missing, 'ALTER TABLE `forum_posts` ADD INDEX `idx_forum_posts_community_hot` (`community_id`, `status`, `hot_rank`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_posts' AND INDEX_NAME = 'idx_forum_posts_status_new');
SET @sql = IF(@missing, 'ALTER TABLE `forum_posts` ADD INDEX `idx_forum_posts_status_new` (`status`, `published_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_posts' AND INDEX_NAME = 'idx_forum_posts_status_hot');
SET @sql = IF(@missing, 'ALTER TABLE `forum_posts` ADD INDEX `idx_forum_posts_status_hot` (`status`, `hot_rank`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_posts' AND INDEX_NAME = 'idx_forum_posts_status_score');
SET @sql = IF(@missing, 'ALTER TABLE `forum_posts` ADD INDEX `idx_forum_posts_status_score` (`status`, `score`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_posts' AND INDEX_NAME = 'idx_forum_posts_status_comments');
SET @sql = IF(@missing, 'ALTER TABLE `forum_posts` ADD INDEX `idx_forum_posts_status_comments` (`status`, `comment_count`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_posts' AND INDEX_NAME = 'idx_forum_posts_author');
SET @sql = IF(@missing, 'ALTER TABLE `forum_posts` ADD INDEX `idx_forum_posts_author` (`author_id`, `status`, `created_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_posts' AND INDEX_NAME = 'idx_forum_posts_stock');
SET @sql = IF(@missing, 'ALTER TABLE `forum_posts` ADD INDEX `idx_forum_posts_stock` (`stock_symbol`, `status`, `published_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_comments' AND INDEX_NAME = 'idx_forum_comments_thread');
SET @sql = IF(@missing, 'ALTER TABLE `forum_comments` ADD INDEX `idx_forum_comments_thread` (`post_id`, `parent_id`, `created_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_comments' AND INDEX_NAME = 'idx_forum_comments_post_status');
SET @sql = IF(@missing, 'ALTER TABLE `forum_comments` ADD INDEX `idx_forum_comments_post_status` (`post_id`, `status`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_comments' AND INDEX_NAME = 'idx_forum_comments_author');
SET @sql = IF(@missing, 'ALTER TABLE `forum_comments` ADD INDEX `idx_forum_comments_author` (`author_id`, `created_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_comments' AND INDEX_NAME = 'idx_forum_comments_parent');
SET @sql = IF(@missing, 'ALTER TABLE `forum_comments` ADD INDEX `idx_forum_comments_parent` (`parent_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_votes' AND INDEX_NAME = 'uq_forum_votes_user_target');
SET @sql = IF(@missing, 'ALTER TABLE `forum_votes` ADD UNIQUE KEY `uq_forum_votes_user_target` (`user_id`, `target_type`, `target_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_votes' AND INDEX_NAME = 'idx_forum_votes_target');
SET @sql = IF(@missing, 'ALTER TABLE `forum_votes` ADD INDEX `idx_forum_votes_target` (`target_type`, `target_id`, `value`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_votes' AND INDEX_NAME = 'idx_forum_votes_created');
SET @sql = IF(@missing, 'ALTER TABLE `forum_votes` ADD INDEX `idx_forum_votes_created` (`created_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_saved_posts' AND INDEX_NAME = 'uq_forum_saved_user_post');
SET @sql = IF(@missing, 'ALTER TABLE `forum_saved_posts` ADD UNIQUE KEY `uq_forum_saved_user_post` (`user_id`, `post_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_saved_posts' AND INDEX_NAME = 'idx_forum_saved_user_created');
SET @sql = IF(@missing, 'ALTER TABLE `forum_saved_posts` ADD INDEX `idx_forum_saved_user_created` (`user_id`, `created_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_saved_posts' AND INDEX_NAME = 'idx_forum_saved_post');
SET @sql = IF(@missing, 'ALTER TABLE `forum_saved_posts` ADD INDEX `idx_forum_saved_post` (`post_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_follows' AND INDEX_NAME = 'uq_forum_follows_pair');
SET @sql = IF(@missing, 'ALTER TABLE `forum_follows` ADD UNIQUE KEY `uq_forum_follows_pair` (`follower_id`, `followee_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_follows' AND INDEX_NAME = 'idx_forum_follows_followee');
SET @sql = IF(@missing, 'ALTER TABLE `forum_follows` ADD INDEX `idx_forum_follows_followee` (`followee_id`, `created_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_follows' AND INDEX_NAME = 'idx_forum_follows_follower');
SET @sql = IF(@missing, 'ALTER TABLE `forum_follows` ADD INDEX `idx_forum_follows_follower` (`follower_id`, `created_at`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_profiles' AND INDEX_NAME = 'uq_forum_profiles_user');
SET @sql = IF(@missing, 'ALTER TABLE `forum_profiles` ADD UNIQUE KEY `uq_forum_profiles_user` (`user_id`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_profiles' AND INDEX_NAME = 'uq_forum_profiles_handle');
SET @sql = IF(@missing, 'ALTER TABLE `forum_profiles` ADD UNIQUE KEY `uq_forum_profiles_handle` (`handle`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_tags' AND INDEX_NAME = 'uq_forum_tags_tag');
SET @sql = IF(@missing, 'ALTER TABLE `forum_tags` ADD UNIQUE KEY `uq_forum_tags_tag` (`tag`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @missing = (SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_tags' AND INDEX_NAME = 'idx_forum_tags_use');
SET @sql = IF(@missing, 'ALTER TABLE `forum_tags` ADD INDEX `idx_forum_tags_use` (`use_count`)', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- The 14 official communities (re-runnable: UNIQUE slug / name make INSERT IGNORE skip existing rows).
INSERT IGNORE INTO forum_communities (id, slug, name, description, rules, type, is_official, created_by, status) VALUES
  (UUID(), 'pre-opening-commentary', 'Pre-Opening Commentary', 'Pre-market views, global cues and what to watch before the opening bell.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'hidden-gems', 'Hidden Gems', 'Under-the-radar companies and the research behind them. Share the reasoning, not tips.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'macro-views', 'Macro Views', 'Interest rates, inflation, currencies, policy and what they mean for markets.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'psychology-of-money', 'Psychology of Money', 'Behaviour, discipline and the mindset of investing.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'us-market', 'US Market', 'NYSE and NASDAQ stocks, ETFs and US market events.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'indian-market', 'Indian Market', 'NSE and BSE stocks, sectors, results and market moves.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'international-market', 'International Market', 'Markets beyond India and the US: Europe, Asia and emerging markets.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'technical-analysis', 'Technical Analysis', 'Charts, patterns, indicators and trading set-ups.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'fundamental-analysis', 'Fundamental Analysis', 'Financial statements, valuations and business quality.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'options-derivatives', 'Options & Derivatives', 'Futures, options strategies, hedging and risk management.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'ipo-discussions', 'IPO Discussions', 'Upcoming and listed IPOs, subscription data and listing views.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'commodities', 'Commodities', 'Gold, silver, crude oil, agri and metals.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'cryptocurrency', 'Cryptocurrency', 'Digital assets, blockchain and the regulation around them.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active'),
  (UUID(), 'miscellaneous', 'Miscellaneous', 'Everything else about investing that fits nowhere else.', '[{"title":"Be respectful","body":"No abuse, harassment or personal attacks."},{"title":"No tips or pump-and-dump calls","body":"Share your reasoning. Guaranteed-return claims, paid tips and group promotions are removed."},{"title":"Opinions are not advice","body":"Community posts are user-generated and not personalised investment advice."}]', 'public', 1, NULL, 'active');

-- Rollback (deletes ALL forum data; only if nothing else depends on it):
-- DROP TABLE IF EXISTS forum_tags;
-- DROP TABLE IF EXISTS forum_profiles;
-- DROP TABLE IF EXISTS forum_follows;
-- DROP TABLE IF EXISTS forum_saved_posts;
-- DROP TABLE IF EXISTS forum_votes;
-- DROP TABLE IF EXISTS forum_comments;
-- DROP TABLE IF EXISTS forum_posts;
-- DROP TABLE IF EXISTS forum_community_members;
-- DROP TABLE IF EXISTS forum_communities;
