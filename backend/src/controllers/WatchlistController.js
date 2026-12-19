const db = require("../models");
const { FinDataService } = require("../services/FinDataService");
const { StockMaster } = require("../services/StockMasterService");

const MAX_WATCHLIST = 200;


exports.getWatchlist = async (req, res) => {
    try {
        const userId = req.user.id;
        let watchlist = await db.Watchlist.findOne({ where: { user_id: userId, is_default: true } });

        if (!watchlist) {
            watchlist = await db.Watchlist.create({
                user_id: userId,
                name: 'My Watchlist',
                stocks: [], // JSON array of symbols
                is_default: true
            });
        }

        const symbols = watchlist.stocks || [];
        // ?fields=symbols: just the list (Dashboard "Watch" state), without
        // fetching live quotes for every watched stock.
        if (req.query && req.query.fields === 'symbols') {
            return res.json([{ ...watchlist.toJSON(), stocks: symbols }]);
        }
        if (symbols.length === 0) {
            // Array, not a bare object: this is reached through the generic
            // entity client as Watchlist.filter(...), whose callers index into
            // the result. Returning an object made `list[0]` undefined and the
            // watchlist silently stayed empty.
            return res.json([{ ...watchlist.toJSON(), stocks: [] }]);
        }

        // Fetch live data
        const liveDataMap = await FinDataService.getBulkQuotes(symbols);
        const masterNames = await StockMaster.names(symbols.filter((s) => !(liveDataMap[s] && liveDataMap[s].name)));

        // Transform simple symbol list into rich objects
        const enrichedStocks = symbols.map(symbol => {
            const data = liveDataMap[symbol] || {};
            return {
                symbol,
                name: data.name || masterNames.get(symbol) || symbol,
                current_price: data.current_price || 0,
                change: data.change || 0,
                change_percent: data.change_percent || 0,
                market_cap: data.market_cap,
                volume: data.volume
            };
        });

        res.json([{ ...watchlist.toJSON(), stocks: enrichedStocks }]);

    } catch (error) {
        console.error("Error fetching watchlist:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
};

exports.addToWatchlist = async (req, res) => {
    try {
        const userId = req.user.id;
        // Accept either spelling: the UI sends `stock_symbol`, while this
        // endpoint originally only read `symbol`, so adding a stock always
        // failed with 400.
        const raw = req.body?.symbol || req.body?.stock_symbol;
        const symbol = typeof raw === 'string' ? raw.trim().toUpperCase() : '';

        if (!symbol) {
            return res.status(400).json({ error: "Symbol is required" });
        }
        // Exchange symbols only (e.g. RELIANCE, M&M, BAJAJ-AUTO, NSE:TCS): the
        // value is stored and later sent to the quote provider.
        if (!/^[A-Z0-9&._:-]{1,32}$/.test(symbol)) {
            return res.status(400).json({ error: "That is not a valid stock symbol" });
        }
        // NSE/BSE symbols must be a listed, active stock in the stock master.
        const listed = await StockMaster.checkTradable(symbol);
        if (!listed.ok) {
            return res.status(400).json({
                error: listed.reason === 'INACTIVE_STOCK' ? "That stock is no longer listed" : "We could not find that stock",
                code: listed.reason,
            });
        }

        let watchlist = await db.Watchlist.findOne({ where: { user_id: userId, is_default: true } });
        if (!watchlist) {
            watchlist = await db.Watchlist.create({
                user_id: userId,
                name: 'My Watchlist',
                stocks: [],
                is_default: true
            });
        }

        let stocks = watchlist.stocks || [];
        if (!stocks.includes(symbol) && stocks.length >= MAX_WATCHLIST) {
            return res.status(409).json({ error: `Your watchlist is full (${MAX_WATCHLIST} stocks). Remove one to add another.` });
        }
        if (!stocks.includes(symbol)) {
            stocks = [...stocks, symbol]; // Create new array to ensure Sequelize detects change

            // Update DB
            await db.Watchlist.update(
                { stocks: stocks },
                { where: { id: watchlist.id } }
            );
        }

        res.json({ message: "Stock added to watchlist", stocks });

    } catch (error) {
        console.error("Error adding to watchlist:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
};

exports.removeFromWatchlist = async (req, res) => {
    try {
        const userId = req.user.id;
        const symbol = typeof req.params.symbol === 'string' ? req.params.symbol.trim().toUpperCase() : '';

        const watchlist = await db.Watchlist.findOne({ where: { user_id: userId, is_default: true } });
        if (!watchlist) {
            return res.status(404).json({ error: "Watchlist not found" });
        }

        let stocks = watchlist.stocks || [];
        const newStocks = stocks.filter(s => String(s || '').trim().toUpperCase() !== symbol);

        if (newStocks.length !== stocks.length) {
            await db.Watchlist.update(
                { stocks: newStocks },
                { where: { id: watchlist.id } }
            );
        }

        res.json({ message: "Stock removed from watchlist", stocks: newStocks });

    } catch (error) {
        console.error('[WatchlistController.js] request failed:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
};
