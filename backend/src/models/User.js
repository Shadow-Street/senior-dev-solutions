const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const User = sequelize.define(
    "User",
    {
      id: {
        type: DataTypes.UUID,
        primaryKey: true,
        defaultValue: DataTypes.UUIDV4,
      },
      name: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      // The UI reads `display_name` in 334 places and the Profile screen writes
      // it (User.updateMyUserData({ display_name })). Without the column the
      // save was accepted and silently discarded, and every one of those reads
      // rendered empty. Backfilled from `name` for existing rows — see
      // table.sql, because sync() does not add columns to existing tables.
      display_name: {
        type: DataTypes.STRING(100),
        allowNull: true,
      },
      email: {
        type: DataTypes.STRING(150),
        allowNull: false,
        unique: 'users_email_uk', // Named constraint to prevent duplication
      },
      country_code: {
        type: DataTypes.STRING(10),
        allowNull: true,
      },
      mobile_number: {
        type: DataTypes.STRING(20),
        allowNull: true,
      },
      mobile_verified: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      password: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      role: {
        type: DataTypes.STRING(50),
        allowNull: false,
        defaultValue: "user",
      },
      // Set once a registration OTP has been confirmed. Accounts that predate
      // OTP verification are backfilled to true so nobody is locked out.
      email_verified: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      verify_step: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      google_id: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },
      profile_image_url: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },
      is_premium: {
        type: DataTypes.BOOLEAN,
        defaultValue: false,
      },
      lifetime_popup_dismissed: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      app_role: { // Differentiating from 'role' which might be db role
        type: DataTypes.STRING,
        defaultValue: 'user'
      },
      // active | inactive (deactivated by an admin) | suspended (until a date,
      // see user_sanctions) | banned (blocked) | pending (legacy). Only
      // `active` may sign in or use a session (utils/accountStatus.js).
      status: {
        type: DataTypes.ENUM('active', 'inactive', 'suspended', 'banned', 'pending'),
        defaultValue: 'active'
      }
    },
    {
      tableName: "users",
      timestamps: true,
      underscored: true,
    }
  );

  return User;
};
