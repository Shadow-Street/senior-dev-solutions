const { DataTypes } = require('sequelize');

/**
 * Social Forum tables (migration 026). Standalone models in the style of
 * ContentReport: UUID ids, snake_case columns, explicit named indexes so that
 * a table created by sequelize.sync() matches the one the migration builds.
 *
 * Counters (score, upvotes, comment_count, member_count ...) are denormalised
 * and always recounted from the rows inside the transaction that changes them.
 * Nothing here is ever deleted by the API except votes, saves, follows and
 * membership rows; posts and comments are soft deleted (status).
 */
const id = () => ({ type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true });
const stamps = () => ({
  created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
});
const def = (name, table, columns, indexes) => (sequelize) => sequelize.define(
  name, { id: id(), ...columns }, { tableName: table, timestamps: false, indexes }
);

const ForumCommunity = def('ForumCommunity', 'forum_communities', {
  slug: { type: DataTypes.STRING(80), allowNull: false },
  name: { type: DataTypes.STRING(100), allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  rules: { type: DataTypes.JSON, allowNull: true },
  icon_key: { type: DataTypes.STRING(500), allowNull: true },
  banner_key: { type: DataTypes.STRING(500), allowNull: true },
  type: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'public' }, // public | restricted
  is_official: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  created_by: { type: DataTypes.UUID, allowNull: true },
  member_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  post_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'active' }, // active | suspended | deleted
  ...stamps(),
}, [
  { name: 'uq_forum_communities_slug', unique: true, fields: ['slug'] },
  { name: 'uq_forum_communities_name', unique: true, fields: ['name'] },
  { name: 'idx_forum_communities_status_members', fields: ['status', 'member_count'] },
  { name: 'idx_forum_communities_status_created', fields: ['status', 'created_at'] },
  { name: 'idx_forum_communities_creator', fields: ['created_by'] },
]);

const ForumCommunityMember = def('ForumCommunityMember', 'forum_community_members', {
  community_id: { type: DataTypes.UUID, allowNull: false },
  user_id: { type: DataTypes.UUID, allowNull: false },
  role: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'member' }, // member | moderator | owner
  // false for a row that only records a community ban of someone who never joined.
  is_member: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  banned_until: { type: DataTypes.DATE, allowNull: true },
  ban_reason: { type: DataTypes.STRING(300), allowNull: true },
  banned_by: { type: DataTypes.UUID, allowNull: true },
  joined_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  ...stamps(),
}, [
  { name: 'uq_forum_members_community_user', unique: true, fields: ['community_id', 'user_id'] },
  { name: 'idx_forum_members_user', fields: ['user_id'] },
  { name: 'idx_forum_members_community_role', fields: ['community_id', 'role'] },
]);

const ForumPost = def('ForumPost', 'forum_posts', {
  slug: { type: DataTypes.STRING(120), allowNull: false },
  community_id: { type: DataTypes.UUID, allowNull: false },
  author_id: { type: DataTypes.UUID, allowNull: false },
  title: { type: DataTypes.STRING(300), allowNull: false },
  body: { type: DataTypes.TEXT('medium'), allowNull: false },
  post_type: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'general_opinion' },
  stock_symbol: { type: DataTypes.STRING(20), allowNull: true },
  stock_name: { type: DataTypes.STRING(150), allowNull: true },
  exchange: { type: DataTypes.STRING(10), allowNull: true },
  tags: { type: DataTypes.JSON, allowNull: true },
  links: { type: DataTypes.JSON, allowNull: true },
  attachments: { type: DataTypes.JSON, allowNull: true },
  visibility: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'everyone' }, // everyone | followers
  status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'draft' }, // draft | published | pending | removed | deleted
  score: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  upvotes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  downvotes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  comment_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  view_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  hot_rank: { type: DataTypes.DOUBLE, allowNull: false, defaultValue: 0 },
  is_pinned: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  is_locked: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  review_reason: { type: DataTypes.STRING(300), allowNull: true }, // why the filter held it for approval
  moderation_note: { type: DataTypes.STRING(300), allowNull: true },
  moderated_by: { type: DataTypes.UUID, allowNull: true },
  edited_at: { type: DataTypes.DATE, allowNull: true },
  published_at: { type: DataTypes.DATE, allowNull: true },
  ...stamps(),
}, [
  { name: 'uq_forum_posts_slug', unique: true, fields: ['slug'] },
  { name: 'idx_forum_posts_community_new', fields: ['community_id', 'status', 'published_at'] },
  { name: 'idx_forum_posts_community_hot', fields: ['community_id', 'status', 'hot_rank'] },
  { name: 'idx_forum_posts_status_new', fields: ['status', 'published_at'] },
  { name: 'idx_forum_posts_status_hot', fields: ['status', 'hot_rank'] },
  { name: 'idx_forum_posts_status_score', fields: ['status', 'score'] },
  { name: 'idx_forum_posts_status_comments', fields: ['status', 'comment_count'] },
  { name: 'idx_forum_posts_author', fields: ['author_id', 'status', 'created_at'] },
  { name: 'idx_forum_posts_stock', fields: ['stock_symbol', 'status', 'published_at'] },
]);

const ForumComment = def('ForumComment', 'forum_comments', {
  post_id: { type: DataTypes.UUID, allowNull: false },
  parent_id: { type: DataTypes.UUID, allowNull: true },
  author_id: { type: DataTypes.UUID, allowNull: false },
  body: { type: DataTypes.TEXT, allowNull: false },
  depth: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  like_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'published' }, // published | removed | deleted
  is_pinned: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  moderated_by: { type: DataTypes.UUID, allowNull: true },
  edited_at: { type: DataTypes.DATE, allowNull: true },
  ...stamps(),
}, [
  { name: 'idx_forum_comments_thread', fields: ['post_id', 'parent_id', 'created_at'] },
  { name: 'idx_forum_comments_post_status', fields: ['post_id', 'status'] },
  { name: 'idx_forum_comments_author', fields: ['author_id', 'created_at'] },
  { name: 'idx_forum_comments_parent', fields: ['parent_id'] },
]);

const ForumVote = def('ForumVote', 'forum_votes', {
  user_id: { type: DataTypes.UUID, allowNull: false },
  target_type: { type: DataTypes.STRING(10), allowNull: false }, // post | comment
  target_id: { type: DataTypes.UUID, allowNull: false },
  value: { type: DataTypes.INTEGER, allowNull: false }, // -1 | 1
  ...stamps(),
}, [
  { name: 'uq_forum_votes_user_target', unique: true, fields: ['user_id', 'target_type', 'target_id'] },
  { name: 'idx_forum_votes_target', fields: ['target_type', 'target_id', 'value'] },
  { name: 'idx_forum_votes_created', fields: ['created_at'] },
]);

const ForumSavedPost = def('ForumSavedPost', 'forum_saved_posts', {
  user_id: { type: DataTypes.UUID, allowNull: false },
  post_id: { type: DataTypes.UUID, allowNull: false },
  created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
}, [
  { name: 'uq_forum_saved_user_post', unique: true, fields: ['user_id', 'post_id'] },
  { name: 'idx_forum_saved_user_created', fields: ['user_id', 'created_at'] },
  { name: 'idx_forum_saved_post', fields: ['post_id'] },
]);

const ForumFollow = def('ForumFollow', 'forum_follows', {
  follower_id: { type: DataTypes.UUID, allowNull: false },
  followee_id: { type: DataTypes.UUID, allowNull: false },
  created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
}, [
  { name: 'uq_forum_follows_pair', unique: true, fields: ['follower_id', 'followee_id'] },
  { name: 'idx_forum_follows_followee', fields: ['followee_id', 'created_at'] },
  { name: 'idx_forum_follows_follower', fields: ['follower_id', 'created_at'] },
]);

const ForumProfile = def('ForumProfile', 'forum_profiles', {
  user_id: { type: DataTypes.UUID, allowNull: false },
  handle: { type: DataTypes.STRING(30), allowNull: false },
  bio: { type: DataTypes.STRING(500), allowNull: true },
  interests: { type: DataTypes.JSON, allowNull: true },
  favourite_communities: { type: DataTypes.JSON, allowNull: true },
  ...stamps(),
}, [
  { name: 'uq_forum_profiles_user', unique: true, fields: ['user_id'] },
  { name: 'uq_forum_profiles_handle', unique: true, fields: ['handle'] },
]);

const ForumTag = def('ForumTag', 'forum_tags', {
  tag: { type: DataTypes.STRING(40), allowNull: false },
  use_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  last_used_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
}, [
  { name: 'uq_forum_tags_tag', unique: true, fields: ['tag'] },
  { name: 'idx_forum_tags_use', fields: ['use_count'] },
]);

module.exports = {
  ForumCommunity, ForumCommunityMember, ForumPost, ForumComment, ForumVote,
  ForumSavedPost, ForumFollow, ForumProfile, ForumTag,
};
