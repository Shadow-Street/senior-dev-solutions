const express = require("express");
const { Op } = require("sequelize");
const db = require("../models");
const { createCrudController } = require("../utils/crudController");
const { authMiddleware, adminMiddleware, optionalAuthenticate } = require("../middleware/auth");

const router = express.Router();

function normalizeAnnouncementPayload(data, req) {
  const out = { ...data };
  if (out.start_date !== undefined && out.starts_at === undefined) {
    out.starts_at = out.start_date || null;
  }
  if (out.end_date !== undefined && out.ends_at === undefined) {
    const rawEnd = out.end_date ? String(out.end_date).trim() : '';
    out.ends_at = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? `${rawEnd}T23:59:59.999Z` : (rawEnd || null);
  }
  if (out.target_audience !== undefined && out.target === undefined) {
    out.target = out.target_audience || "all";
  }
  if (out.target !== undefined && out.target_audience === undefined) {
    out.target_audience = out.target;
  }
  if (out.priority !== undefined && out.priority !== null) {
    out.priority = String(out.priority);
  }
  if (req?.user?.id && !out.created_by) {
    out.created_by = req.user.id;
  }
  if (req?.user?.name && !out.created_by_name) {
    out.created_by_name = req.user.name;
  }
  return out;
}

const controller = createCrudController(db.Announcement, {
  defaultOrderBy: "created_at",
  defaultOrder: "DESC",
  beforeCreate: async (data, req) => normalizeAnnouncementPayload(data, req),
  beforeUpdate: async (data, req) => normalizeAnnouncementPayload(data, req),
});

function matchesAudience(row, user) {
  const audience = String(row.target_audience || row.target || "all").toLowerCase();
  if (audience === "all") return true;
  if (!user) return false;
  const role = String(user.app_role || user.role || "user").toLowerCase();
  if (audience === "admins_only" || audience === "admins") {
    return ["admin", "super_admin", "sub_admin"].includes(role);
  }
  if (audience === "advisors") {
    return role === "advisor";
  }
  if (audience === "subscribers_only" || audience === "premium") {
    return Boolean(user.is_premium);
  }
  if (audience === "traders_only" || audience === "traders") {
    return ["user", "trader", "investor"].includes(role);
  }
  return true;
}

// Active announcements for the current user (filtered by schedule, audience, and dismissals)
router.get("/active", optionalAuthenticate, async (req, res) => {
  try {
    const now = new Date();
    const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const where = {
      is_active: true,
      [Op.and]: [
        { [Op.or]: [{ starts_at: null }, { starts_at: { [Op.lte]: now } }] },
        { [Op.or]: [{ ends_at: null }, { ends_at: { [Op.gte]: startOfToday } }] },
      ],
    };

    let rows;
    try {
      rows = await db.Announcement.findAll({ where, order: [["created_at", "DESC"]] });
    } catch {
      // Fallback if 031_announcements_and_ads_enhancements.sql columns are not yet migrated
      rows = await db.Announcement.findAll({
        where,
        attributes: ["id", "title", "message", "type", "priority", "target", "is_active", "starts_at", "ends_at", "created_by", "created_at", "updated_at"],
        order: [["created_at", "DESC"]],
      });
    }

    let currentUser = req.user || null;
    if (req.user && req.user.id && db.User) {
      try {
        const dbUser = await db.User.findByPk(req.user.id, {
          attributes: ["id", "role", "app_role", "is_premium"],
        });
        if (dbUser) currentUser = dbUser;
      } catch {
        // Keep token user on lookup failure
      }
    }

    let dismissedIds = new Set();
    if (req.user && req.user.id && db.AnnouncementDismissal) {
      try {
        const dismissals = await db.AnnouncementDismissal.findAll({
          where: { user_id: req.user.id },
          attributes: ["announcement_id"],
        });
        dismissedIds = new Set(dismissals.map((d) => String(d.announcement_id)));
      } catch {
        // Ignore if dismissals table not yet migrated in test
      }
    }

    const visible = rows
      .map((r) => (typeof r.get === "function" ? r.get({ plain: true }) : r))
      .filter((r) => !dismissedIds.has(String(r.id)))
      .filter((r) => matchesAudience(r, currentUser))
      .sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0));

    return res.json(visible);
  } catch (error) {
    console.error("[announcement.routes] active fetch failed:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// Dismiss an announcement for the authenticated user
router.post("/:id/dismiss", authMiddleware, async (req, res) => {
  try {
    const announcementId = req.params.id;
    const userId = req.user.id;
    if (db.AnnouncementDismissal) {
      await db.AnnouncementDismissal.findOrCreate({
        where: { announcement_id: announcementId, user_id: userId },
        defaults: { dismissed_at: new Date() },
      });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error("[announcement.routes] dismiss failed:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// Reads are public; writes require admin.
router.get("/", controller.list);
router.get("/:id", controller.get);
router.post("/", authMiddleware, adminMiddleware, controller.create);
router.put("/:id", authMiddleware, adminMiddleware, controller.update);
router.delete("/:id", authMiddleware, adminMiddleware, controller.delete);

module.exports = router;
