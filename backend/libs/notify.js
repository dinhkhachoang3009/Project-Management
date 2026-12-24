import Notification from "../models/notification.js";
import logger from "./logger.js";

// Fire-and-forget by contract (same as recordActivity in libs/index.js):
// a notification failure must never fail the parent mutation, so every
// error path is swallowed after being logged.
const createNotifications = async ({
  recipients,
  actorId,
  type,
  refs = {},
  data = {},
}) => {
  try {
    // dedupe recipients (ObjectId instances and their string forms) and
    // skip the actor — a user never gets a notification about their own action
    const actorIdStr = actorId?.toString?.();
    const seen = new Set();
    const targets = [];
    for (const recipient of recipients ?? []) {
      const key = recipient?.toString?.();
      if (key == null || seen.has(key) || key === actorIdStr) continue;
      seen.add(key);
      targets.push(recipient);
    }
    if (targets.length === 0) return;

    await Notification.insertMany(
      targets.map((recipient) => ({
        recipient,
        actor: actorId,
        type,
        ...refs,
        data,
      })),
      { ordered: false }
    );
  } catch (error) {
    logger.error("Notification dispatch failed", {
      error: error.message,
      stack: error.stack,
    });
  }
};

export { createNotifications };
