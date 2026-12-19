const express = require('express');
const router = express.Router();
const db = require('../models');
const EmailService = require('../services/EmailService');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');

const DEFAULT_TEMPLATES = [
  { name: 'welcome', subject: 'Welcome to Protocall', type: 'auth', body: 'Welcome {{name}} to Protocall!', is_active: true },
  { name: 'lifetime_access', subject: 'Congratulations! You have Lifetime Free Access to Protocall', type: 'subscription', body: 'Congratulations {{name}}! You have received lifetime free access to Protocall.', is_active: true },
  { name: 'subscription_activated', subject: 'Your Protocall Subscription is Active', type: 'subscription', body: 'Hi {{name}}, your {{plan}} plan is now active.', is_active: true },
  { name: 'subscription_renewal', subject: 'Protocall Subscription Renewal Reminder', type: 'subscription', body: 'Hi {{name}}, your {{plan}} plan renews soon.', is_active: true },
  { name: 'subscription_expired', subject: 'Your Protocall Subscription Has Expired', type: 'subscription', body: 'Hi {{name}}, your {{plan}} plan has expired.', is_active: true },
  { name: 'payment_success', subject: 'Payment Receipt - Protocall', type: 'billing', body: 'Hi {{name}}, we received your payment of ₹{{amount}}.', is_active: true },
  { name: 'payment_failed', subject: 'Payment Failed - Action Required', type: 'billing', body: 'Hi {{name}}, your recent payment failed. Please update your payment method.', is_active: true },
  { name: 'announcement', subject: 'Important Announcement from Protocall', type: 'notification', body: '{{message}}', is_active: true },
];

// All email management and dispatch endpoints require admin authorization
router.use(authMiddleware, adminMiddleware);

router.get('/config', (_req, res) => {
  return res.json(EmailService.getSmtpConfig());
});

router.put('/config', (req, res) => {
  try {
    const cfg = EmailService.configureSmtp(req.body || {});
    return res.json(cfg);
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Invalid SMTP configuration' });
  }
});

router.post('/test', async (req, res) => {
  try {
    const to = String(req.body?.to || req.user?.email || '').trim();
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      return res.status(400).json({ error: 'Valid recipient email is required' });
    }
    const result = await EmailService.testSmtp(to);
    return res.status(result.ok ? 200 : 400).json(result);
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Test email failed' });
  }
});

router.get('/templates', async (_req, res) => {
  try {
    if (!db.EmailTemplate) return res.json(DEFAULT_TEMPLATES);
    let rows = await db.EmailTemplate.findAll({ order: [['name', 'ASC']] });
    if (rows.length === 0) {
      for (const tpl of DEFAULT_TEMPLATES) {
        await db.EmailTemplate.findOrCreate({ where: { name: tpl.name }, defaults: tpl });
      }
      rows = await db.EmailTemplate.findAll({ order: [['name', 'ASC']] });
    }
    return res.json(rows);
  } catch (error) {
    console.error('[email.routes] templates list failed:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/templates/:name', async (req, res) => {
  try {
    const name = String(req.params.name || '').trim();
    const { subject, body, is_active } = req.body || {};
    if (!name || !subject || !body) {
      return res.status(400).json({ error: 'name, subject, and body are required' });
    }
    const [tpl, created] = await db.EmailTemplate.findOrCreate({
      where: { name },
      defaults: { name, subject, body, is_active: is_active !== false },
    });
    if (!created) {
      await tpl.update({ subject, body, is_active: is_active !== false });
    }
    return res.json(tpl);
  } catch (error) {
    console.error('[email.routes] template update failed:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/logs', async (req, res) => {
  try {
    if (!db.EmailLog) return res.json({ items: [], summary: { sent: 0, failed: 0, skipped: 0 } });
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const [items, sent, failed, skipped] = await Promise.all([
      db.EmailLog.findAll({ order: [['created_at', 'DESC']], limit }),
      db.EmailLog.count({ where: { status: 'sent' } }),
      db.EmailLog.count({ where: { status: 'failed' } }),
      db.EmailLog.count({ where: { status: 'skipped' } }),
    ]);
    return res.json({ items, summary: { sent, failed, skipped } });
  } catch (error) {
    console.error('[email.routes] logs failed:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/send', async (req, res) => {
  try {
    const { to, subject, body, html } = req.body || {};
    if (!to || !subject) {
      return res.status(400).json({ error: 'Missing required fields: to, subject' });
    }
    const content = html || EmailService.getAnnouncementTemplate(subject, body || '');
    const info = await EmailService.sendEmail(to, subject, content, { templateKey: 'admin_manual' });
    return res.json({
      success: Boolean(info),
      message: info ? 'Email sent' : 'Email logged as skipped/failed (check SMTP config)',
      messageId: info?.messageId || null,
    });
  } catch (error) {
    console.error('[email.routes] send failed:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/send-bulk', async (req, res) => {
  try {
    const { recipients, subject, body, html } = req.body || {};
    if (!Array.isArray(recipients) || recipients.length === 0 || !subject) {
      return res.status(400).json({ error: 'Recipients array and subject are required' });
    }
    const content = html || EmailService.getAnnouncementTemplate(subject, body || '');
    let sent = 0;
    for (const to of recipients.slice(0, 500)) {
      const info = await EmailService.sendEmail(to, subject, content, { templateKey: 'admin_bulk' });
      if (info && info.messageId) sent += 1;
    }
    return res.json({ success: true, sent, total: Math.min(recipients.length, 500) });
  } catch (error) {
    console.error('[email.routes] send-bulk failed:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
