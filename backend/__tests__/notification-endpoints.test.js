import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";

import createApp from "../app.js";
import User from "../models/user.js";
import Notification from "../models/notification.js";
import { createNotifications } from "../libs/notify.js";
import { startTestDb, TEST_JWT_SECRET } from "./helpers/test-env.js";

const app = createApp();

async function createUser(name, email) {
  return User.create({
    name,
    email,
    password: "$2a$10$abcdefghijklmnopqrstuvC6UzMDM.HagdfAcvvC8nL",
    isEmailVerified: true,
  });
}

const bearerFor = (user) =>
  `Bearer ${jwt.sign({ userId: user._id }, TEST_JWT_SECRET, { expiresIn: "1d" })}`;

const seedNotification = async ({
  recipient,
  actor = null,
  isRead = false,
  createdAt = new Date(),
}) =>
  Notification.create({
    recipient,
    actor,
    type: "task_assigned",
    data: { taskTitle: "Seed Task" },
    isRead,
    createdAt,
  });

describe("notification endpoints", () => {
  let stopTestDb;
  let user; // notification recipient under test
  let otherUser; // owns rows that must NEVER leak into user's responses
  let actorUser; // the actor that gets populated into rows

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);
    await Notification.init();

    user = await createUser("Notif User", "notif-user@test.local");
    otherUser = await createUser("Notif Other", "notif-other@test.local");
    actorUser = await createUser("Notif Actor", "notif-actor@test.local");
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  test("GET /notifications: newest-first plain array, limit 50, actor populated, owner-filtered", async () => {
    // seed 55 rows for `user` with deterministic createdAt ordering
    const base = Date.now() - 60_000;
    const docs = [];
    for (let i = 0; i < 55; i += 1) {
      docs.push({
        recipient: user._id,
        actor: actorUser._id,
        type: "task_assigned",
        data: { taskTitle: `Row ${i}` },
        isRead: false,
        createdAt: new Date(base + i * 1000),
      });
    }
    await Notification.insertMany(docs);

    // rows owned by another user must never appear
    await seedNotification({ recipient: otherUser._id, createdAt: new Date() });
    await seedNotification({
      recipient: otherUser._id,
      isRead: true,
      createdAt: new Date(),
    });

    const res = await request(app)
      .get("/api-v1/notifications")
      .set("Authorization", bearerFor(user));

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(50);

    // newest first
    expect(res.body[0].data.taskTitle).toBe("Row 54");
    const createdTimes = res.body.map((n) => new Date(n.createdAt).getTime());
    expect(
      createdTimes.every((t, i) => i === 0 || createdTimes[i - 1] >= t)
    ).toBe(true);

    // actor populated with name/profilePicture only — no email
    expect(res.body[0].actor._id).toBe(actorUser._id.toString());
    expect(res.body[0].actor.name).toBe("Notif Actor");
    expect(res.body[0].actor.email).toBeUndefined();

    // owner filter: none of the rows belong to otherUser
    const recipients = new Set(res.body.map((n) => n.recipient));
    expect(recipients.size).toBe(1);
    expect(recipients.has(user._id.toString())).toBe(true);
  });

  test("GET /notifications/unread-count: counts only unread of the requesting user", async () => {
    // fresh fixture user so earlier seeds don't skew the count
    const countUser = await createUser(
      "Notif Count",
      "notif-count@test.local"
    );
    const countOther = await createUser(
      "Notif Count Other",
      "notif-count-other@test.local"
    );
    // 3 unread + 2 read for countUser; 1 unread for countOther (must not count)
    await seedNotification({ recipient: countUser._id, createdAt: new Date() });
    await seedNotification({ recipient: countUser._id, createdAt: new Date() });
    await seedNotification({ recipient: countUser._id, createdAt: new Date() });
    await seedNotification({
      recipient: countUser._id,
      isRead: true,
      createdAt: new Date(),
    });
    await seedNotification({
      recipient: countUser._id,
      isRead: true,
      createdAt: new Date(),
    });
    await seedNotification({
      recipient: countOther._id,
      createdAt: new Date(),
    });

    const res = await request(app)
      .get("/api-v1/notifications/unread-count")
      .set("Authorization", bearerFor(countUser));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ count: 3 });

    const otherRes = await request(app)
      .get("/api-v1/notifications/unread-count")
      .set("Authorization", bearerFor(countOther));
    expect(otherRes.body).toEqual({ count: 1 });
  });

  test("PUT /notifications/:id/read: unknown id → 404 'Notification not found'", async () => {
    const res = await request(app)
      .put(
        `/api-v1/notifications/${new mongoose.Types.ObjectId().toString()}/read`
      )
      .set("Authorization", bearerFor(user));

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Notification not found" });
  });

  test("PUT /notifications/:id/read: another user's notification → 404, stays unread", async () => {
    const otherRow = await seedNotification({
      recipient: otherUser._id,
      createdAt: new Date(),
    });

    const res = await request(app)
      .put(`/api-v1/notifications/${otherRow._id}/read`)
      .set("Authorization", bearerFor(user));

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Notification not found" });

    const fresh = await Notification.findById(otherRow._id);
    expect(fresh.isRead).toBe(false);
  });

  test("PUT /notifications/:id/read: own notification → 200, isRead true + readAt set", async () => {
    const row = await seedNotification({
      recipient: user._id,
      createdAt: new Date(),
    });

    const res = await request(app)
      .put(`/api-v1/notifications/${row._id}/read`)
      .set("Authorization", bearerFor(user));

    expect(res.status).toBe(200);
    expect(res.body._id).toBe(row._id.toString());
    expect(res.body.isRead).toBe(true);
    expect(res.body.readAt).not.toBeNull();

    const fresh = await Notification.findById(row._id);
    expect(fresh.isRead).toBe(true);
    expect(fresh.readAt).not.toBeNull();
  });

  test("PUT /notifications/read-all: only the requesting user's unread rows flip; message contract", async () => {
    // fresh fixture users so earlier seeds don't skew the counts
    const readAllUser = await createUser(
      "Notif ReadAll",
      "notif-readall@test.local"
    );
    const readAllOther = await createUser(
      "Notif ReadAll Other",
      "notif-readall-other@test.local"
    );
    for (let i = 0; i < 3; i += 1) {
      await seedNotification({
        recipient: readAllUser._id,
        createdAt: new Date(),
      });
    }
    await seedNotification({
      recipient: readAllOther._id,
      createdAt: new Date(),
    });

    const res = await request(app)
      .put("/api-v1/notifications/read-all")
      .set("Authorization", bearerFor(readAllUser));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: "All notifications marked as read",
    });

    expect(
      await Notification.countDocuments({
        recipient: readAllUser._id,
        isRead: false,
      })
    ).toBe(0);
    // other user's unread row is untouched
    expect(
      await Notification.countDocuments({
        recipient: readAllOther._id,
        isRead: false,
      })
    ).toBe(1);

    const followUp = await request(app)
      .get("/api-v1/notifications/unread-count")
      .set("Authorization", bearerFor(readAllUser));
    expect(followUp.body).toEqual({ count: 0 });
  });

  test("PUT /notifications/read-all: already-read rows keep their original readAt (no clobber)", async () => {
    const row = await seedNotification({
      recipient: user._id,
      isRead: true,
      createdAt: new Date(),
    });
    const originalReadAt = new Date(Date.now() - 3_600_000);
    await Notification.updateOne(
      { _id: row._id },
      { readAt: originalReadAt }
    );

    const res = await request(app)
      .put("/api-v1/notifications/read-all")
      .set("Authorization", bearerFor(user));
    expect(res.status).toBe(200);

    const fresh = await Notification.findById(row._id);
    expect(fresh.readAt.getTime()).toBe(originalReadAt.getTime());
  });
});

describe("createNotifications helper", () => {
  let stopTestDb;
  let actor;
  let target;

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);

    actor = await createUser("Helper Actor", "helper-actor@test.local");
    target = await createUser("Helper Target", "helper-target@test.local");
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  test("skips the actor inside recipients, dedupes repeats, stores type + refs + data", async () => {
    const task = new mongoose.Types.ObjectId();
    const project = new mongoose.Types.ObjectId();
    const workspace = new mongoose.Types.ObjectId();

    await createNotifications({
      recipients: [
        target._id,
        actor._id, // actor → skipped, no row for themselves
        target._id, // duplicate → deduped
        target._id.toString(), // duplicate in string form → deduped
      ],
      actorId: actor._id,
      type: "task_assigned",
      refs: { task, project, workspace },
      data: { taskTitle: "Helper Task", projectName: "Helper Project" },
    });

    expect(await Notification.countDocuments({ recipient: actor._id })).toBe(0);

    const rows = await Notification.find({ recipient: target._id }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe("task_assigned");
    expect(rows[0].actor.toString()).toBe(actor._id.toString());
    expect(rows[0].task.toString()).toBe(task.toString());
    expect(rows[0].project.toString()).toBe(project.toString());
    expect(rows[0].workspace.toString()).toBe(workspace.toString());
    expect(rows[0].data).toEqual({
      taskTitle: "Helper Task",
      projectName: "Helper Project",
    });
    expect(rows[0].isRead).toBe(false);
  });

  test("insertMany failure → resolves without throwing (parent mutation survives)", async () => {
    const original = Notification.insertMany;
    Notification.insertMany = async () => {
      throw new Error("bulk write exploded");
    };
    try {
      await expect(
        createNotifications({
          recipients: [target._id],
          actorId: actor._id,
          type: "task_assigned",
        })
      ).resolves.toBeUndefined();
    } finally {
      Notification.insertMany = original;
    }
  });

  test("empty recipients list → resolves without inserting anything", async () => {
    const before = await Notification.countDocuments({});
    await expect(
      createNotifications({
        recipients: [],
        actorId: actor._id,
        type: "task_assigned",
      })
    ).resolves.toBeUndefined();
    expect(await Notification.countDocuments({})).toBe(before);
  });
});
