const { Sequelize, DataTypes } = require("sequelize");
require("dotenv").config();

const sequelize = new Sequelize(
  process.env.DB_NAME || "stock_trading_db",
  process.env.DB_USER,
  String(process.env.DB_PASSWORD),
  {
    host: process.env.DB_HOST || "127.0.0.1",
    // Honoured by deploy/db-migrate.sh too, so migrations and the API always
    // talk to the same server.
    port: Number(process.env.DB_PORT) || 3306,
    dialect: process.env.DB_DIALECT || "mysql",
    logging: false,
  }
);

const db = {};
db.sequelize = sequelize;
db.Sequelize = Sequelize;

// Import all models from AllModels.js
const AllModels = require("./AllModels");

// Initialize all models with sequelize
Object.keys(AllModels).forEach(modelName => {
  db[modelName] = AllModels[modelName](sequelize);
});

// Import specific models that have custom definitions
db.User = require("./User")(sequelize);
db.OauthToken = require("./Auth/OauthToken")(sequelize);
db.VerificationCode = require("./Auth/VerificationCode")(sequelize);
db.Stock = require("./Stock")(sequelize);
db.Pledge = require("./Pledge")(sequelize);
db.PledgeSession = require("./PledgeSession")(sequelize);
db.PledgeExecutionRecord = require("./PledgeExecutionRecord")(sequelize);
db.PledgeAccessRequest = require("./PledgeAccessRequest")(sequelize);
db.FundTransaction = require("./FundTransaction")(sequelize);
db.FeatureConfig = require("./FeatureConfig")(sequelize);
db.ProviderCredential = require("./ProviderCredential")(sequelize);
db.UserSanction = require("./UserSanction")(sequelize);
db.ContentReport = require("./ContentReport")(sequelize); // migration 019
db.ModerationAction = require("./ModerationAction")(sequelize); // migration 019
db.PaymentAttempt = require("./PaymentAttempt")(sequelize); // migration 021
db.AdvisorPlanLimit = require("./AdvisorPlanLimit")(sequelize); // migration 025
db.AdvisorPostUsage = require("./AdvisorPostUsage")(sequelize); // migration 025
const ForumModels = require("./ForumModels"); // migration 026
Object.keys(ForumModels).forEach((name) => { db[name] = ForumModels[name](sequelize); });

// ============ ASSOCIATIONS ============

// User associations
db.User.hasMany(db.Pledge, { foreignKey: 'user_id' });
db.Pledge.belongsTo(db.User, { foreignKey: 'user_id' });

db.User.hasMany(db.PledgeSession, { foreignKey: 'user_id' });
db.PledgeSession.belongsTo(db.User, { foreignKey: 'user_id' });

db.User.hasMany(db.FundTransaction, { foreignKey: 'user_id' });
db.FundTransaction.belongsTo(db.User, { foreignKey: 'user_id' });

db.User.hasMany(db.Message, { foreignKey: 'user_id' });
db.Message.belongsTo(db.User, { foreignKey: 'user_id' });

db.User.hasMany(db.Notification, { foreignKey: 'user_id' });
db.Notification.belongsTo(db.User, { foreignKey: 'user_id' });

db.User.hasMany(db.AlertSetting, { foreignKey: 'user_id' });
db.AlertSetting.belongsTo(db.User, { foreignKey: 'user_id' });

db.User.hasMany(db.Watchlist, { foreignKey: 'user_id' });
db.Watchlist.belongsTo(db.User, { foreignKey: 'user_id' });

db.User.hasMany(db.Portfolio, { foreignKey: 'user_id' });
db.Portfolio.belongsTo(db.User, { foreignKey: 'user_id' });

// ChatRoom associations
db.ChatRoom.hasMany(db.Message, { foreignKey: 'chat_room_id' });
db.Message.belongsTo(db.ChatRoom, { foreignKey: 'chat_room_id' });

db.ChatRoom.hasMany(db.ChatRoomParticipant, { foreignKey: 'chat_room_id' });
db.ChatRoomParticipant.belongsTo(db.ChatRoom, { foreignKey: 'chat_room_id' });

db.User.hasMany(db.ChatRoomParticipant, { foreignKey: 'user_id' });
db.ChatRoomParticipant.belongsTo(db.User, { foreignKey: 'user_id' });

db.ChatRoom.hasMany(db.Meeting, { foreignKey: 'chat_room_id' });
db.Meeting.belongsTo(db.ChatRoom, { foreignKey: 'chat_room_id' });

db.ChatRoom.hasMany(db.Poll, { foreignKey: 'chat_room_id' });
db.Poll.belongsTo(db.ChatRoom, { foreignKey: 'chat_room_id' });

db.ChatRoom.hasMany(db.TypingIndicator, { foreignKey: 'chat_room_id' });
db.TypingIndicator.belongsTo(db.ChatRoom, { foreignKey: 'chat_room_id' });

// Event associations
db.Event.hasMany(db.EventTicket, { foreignKey: 'event_id' });
db.EventTicket.belongsTo(db.Event, { foreignKey: 'event_id' });

db.Event.hasMany(db.EventAttendee, { foreignKey: 'event_id' });
db.EventAttendee.belongsTo(db.Event, { foreignKey: 'event_id' });

db.Event.hasMany(db.EventReview, { foreignKey: 'event_id' });
db.EventReview.belongsTo(db.Event, { foreignKey: 'event_id' });

db.Event.hasMany(db.EventCheckIn, { foreignKey: 'event_id' });
db.EventCheckIn.belongsTo(db.Event, { foreignKey: 'event_id' });

db.Event.hasMany(db.EventPromoCode, { foreignKey: 'event_id' });
db.EventPromoCode.belongsTo(db.Event, { foreignKey: 'event_id' });

db.Event.hasMany(db.EventReminder, { foreignKey: 'event_id' });
db.EventReminder.belongsTo(db.Event, { foreignKey: 'event_id' });

db.Event.hasMany(db.EventFeedback, { foreignKey: 'event_id' });
db.EventFeedback.belongsTo(db.Event, { foreignKey: 'event_id' });

// Poll associations
db.Poll.hasMany(db.PollVote, { foreignKey: 'poll_id' });
db.PollVote.belongsTo(db.Poll, { foreignKey: 'poll_id' });

// Course associations
db.Course.hasMany(db.CourseEnrollment, { foreignKey: 'course_id' });
db.CourseEnrollment.belongsTo(db.Course, { foreignKey: 'course_id' });

// Message associations
db.Message.hasMany(db.MessageReaction, { foreignKey: 'message_id' });
db.MessageReaction.belongsTo(db.Message, { foreignKey: 'message_id' });

db.Message.hasMany(db.MessageReadReceipt, { foreignKey: 'message_id' });
db.MessageReadReceipt.belongsTo(db.Message, { foreignKey: 'message_id' });

// Portfolio associations
db.Portfolio.hasMany(db.PortfolioHolding, { foreignKey: 'portfolio_id' });
db.PortfolioHolding.belongsTo(db.Portfolio, { foreignKey: 'portfolio_id' });

// Subscription associations
db.Subscription.belongsTo(db.SubscriptionPlan, { foreignKey: 'plan_id' });
db.SubscriptionPlan.hasMany(db.Subscription, { foreignKey: 'plan_id' });

db.Subscription.belongsTo(db.User, { foreignKey: 'user_id' });
db.User.hasMany(db.Subscription, { foreignKey: 'user_id' });

db.Subscription.hasMany(db.SubscriptionTransaction, { foreignKey: 'subscription_id' });
db.SubscriptionTransaction.belongsTo(db.Subscription, { foreignKey: 'subscription_id' });

// Invoice associations
db.Invoice.belongsTo(db.Subscription, { foreignKey: 'subscription_id' });
db.Invoice.belongsTo(db.User, { foreignKey: 'user_id' });
db.Subscription.hasMany(db.Invoice, { foreignKey: 'subscription_id' });
db.User.hasMany(db.Invoice, { foreignKey: 'user_id' });

// AdCampaign associations
db.AdCampaign.hasMany(db.AdTransaction, { foreignKey: 'campaign_id' });
db.AdTransaction.belongsTo(db.AdCampaign, { foreignKey: 'campaign_id' });

db.AdCampaign.hasMany(db.CampaignBilling, { foreignKey: 'campaign_id' });
db.CampaignBilling.belongsTo(db.AdCampaign, { foreignKey: 'campaign_id' });

// ChatBot associations
db.ChatBot.hasMany(db.BotConversation, { foreignKey: 'bot_id' });
db.BotConversation.belongsTo(db.ChatBot, { foreignKey: 'bot_id' });

// Referral associations
db.User.hasMany(db.Referral, { foreignKey: 'referrer_id', as: 'referralsMade' });
db.User.hasMany(db.Referral, { foreignKey: 'referred_id', as: 'referredBy' });

// Advisor associations
db.Advisor.hasMany(db.AdvisorRecommendation, { foreignKey: 'advisor_id' });
db.AdvisorRecommendation.belongsTo(db.Advisor, { foreignKey: 'advisor_id' });

db.Advisor.hasMany(db.AdvisorPledgeCommission, { foreignKey: 'advisor_id' });
db.AdvisorPledgeCommission.belongsTo(db.Advisor, { foreignKey: 'advisor_id' });

// FinInfluencer associations
db.FinInfluencer.hasMany(db.InfluencerPost, { foreignKey: 'influencer_id' });
db.InfluencerPost.belongsTo(db.FinInfluencer, { foreignKey: 'influencer_id' });

db.FinInfluencer.hasMany(db.Subscription, { foreignKey: 'finfluencer_id' });
db.Subscription.belongsTo(db.FinInfluencer, { foreignKey: 'finfluencer_id' });

// ---------------------------------------------------------------------------
// created_date / updated_date compatibility
//
// The frontend was migrated from Base44 and reads `created_date` in ~357
// places. Factory-built models expose it as a VIRTUAL; the handful defined
// directly with Sequelize `timestamps: true` produce `createdAt` instead.
// Normalise both shapes here so every serialised record carries all spellings.
// ---------------------------------------------------------------------------
Object.values(db).forEach((model) => {
  if (!model || typeof model.prototype?.toJSON !== 'function') return;

  const baseToJSON = model.prototype.toJSON;
  model.prototype.toJSON = function toJSONWithDateAliases() {
    const values = baseToJSON.call(this);
    const created = values.created_at ?? values.createdAt;
    const updated = values.updated_at ?? values.updatedAt;
    if (created !== undefined) {
      values.created_at ??= created;
      values.created_date ??= created;
    }
    if (updated !== undefined) {
      values.updated_at ??= updated;
      values.updated_date ??= updated;
    }
    return values;
  };
});

module.exports = db;
