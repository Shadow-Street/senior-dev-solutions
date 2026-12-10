/**
 * The one Redis client for the API (news, candles, stock master).
 *
 * Redis is an optional cache: every caller wraps its calls in try/catch and
 * falls back to MySQL or the live provider. Two settings make that safe:
 *  - disableOfflineQueue: while Redis is down a command fails at once instead
 *    of waiting in a queue for a reconnect (which would hang the request).
 *  - REDIS_URL unset -> redis://localhost:6379; REDIS_URL='' -> Redis disabled
 *    (tests, or a deploy without Redis): the client never connects.
 */
const { createClient } = require('redis');

const url = process.env.REDIS_URL === '' ? null : (process.env.REDIS_URL || 'redis://localhost:6379');

const redisClient = createClient({
    ...(url ? { url } : {}),
    disableOfflineQueue: true,
    socket: {
        connectTimeout: 5000,
        reconnectStrategy: (retries) => Math.min(1000 * 2 ** retries, 30000),
    },
});

let lastErrorLogAt = 0;
redisClient.on('error', (err) => {
    // A down Redis emits an error per reconnect attempt; log at most once a minute.
    if (Date.now() - lastErrorLogAt < 60000) return;
    lastErrorLogAt = Date.now();
    console.warn(`[redis] unavailable (${err && err.message}); serving from MySQL/providers`);
});
redisClient.on('ready', () => console.log('[redis] connected'));

if (url) {
    redisClient.connect().catch((e) => console.warn(`[redis] initial connect failed (${e && e.message})`));
}

/** 'ready' | 'down' | 'disabled' — for status screens and fast skips. */
function redisState() {
    if (!url) return 'disabled';
    return redisClient.isReady ? 'ready' : 'down';
}

module.exports = { redisClient, redisState };
