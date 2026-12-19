const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const Stock = sequelize.define(
    "Stock",
    {
      id: {
        type: DataTypes.UUID,
        primaryKey: true,
        defaultValue: DataTypes.UUIDV4,
      },
      // Canonical app symbol: RELIANCE.NS (NSE), RELIANCE.BO (BSE), ^NSEI (index).
      symbol: {
        type: DataTypes.STRING(50),
        allowNull: false,
        unique: 'stocks_symbol_uk',
      },
      name: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      sector: {
        type: DataTypes.STRING(100),
      },
      // Stock master columns (migration 028, filled by StockMasterService.sync).
      // A row with security_id is a master row; quote-only rows (e.g. US) have none.
      base_symbol: { type: DataTypes.STRING(40) },
      isin: { type: DataTypes.STRING(12) },
      security_id: { type: DataTypes.STRING(20) },
      instrument_type: { type: DataTypes.STRING(20) },
      series: { type: DataTypes.STRING(10) },
      industry: { type: DataTypes.STRING(100) },
      is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      last_updated: { type: DataTypes.DATE },
      current_price: {
        type: DataTypes.DECIMAL(15, 2),
      },
      // Persisted so a cached quote still reports the day's move. Without
      // these, every DB-served quote read back as 0.00%.
      change: {
        type: DataTypes.DECIMAL(15, 4),
      },
      change_percent: {
        type: DataTypes.DECIMAL(10, 4),
      },
      market_cap: {
        type: DataTypes.DECIMAL(20, 2),
      },
      listed_on: {
        type: DataTypes.STRING(50),
      },
      exchange: {
        type: DataTypes.STRING(50),
      },
      currency: {
        type: DataTypes.STRING(10),
      },
      volume: {
        type: DataTypes.BIGINT,
      },
      day_high: {
        type: DataTypes.DECIMAL(15, 2),
      },
      day_low: {
        type: DataTypes.DECIMAL(15, 2),
      },
      year_high: {
        type: DataTypes.DECIMAL(15, 2),
      },
      year_low: {
        type: DataTypes.DECIMAL(15, 2),
      },
      avg_volume: {
        type: DataTypes.BIGINT,
      },
    },
    {
      tableName: "stocks",
      timestamps: true,
      underscored: true,
    }
  );

  return Stock;
};
