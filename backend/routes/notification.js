import express from "express";
import authMiddleware from "../middleware/auth-middleware.js";
import { validateRequest } from "../libs/request-validation.js";
import { z } from "zod";
import {
  getNotifications,
  getUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
} from "../controllers/notification-controller.js";

const router = express.Router();

// static paths first so they never fall into a future /:id pattern
router.get("/", authMiddleware, getNotifications);

router.get("/unread-count", authMiddleware, getUnreadCount);

router.put("/read-all", authMiddleware, markAllNotificationsRead);

router.put(
  "/:id/read",
  authMiddleware,
  validateRequest({ params: z.object({ id: z.string() }) }),
  markNotificationRead
);

export default router;
