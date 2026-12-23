import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";

import createApp from "../app.js";
import User from "../models/user.js";
import Workspace from "../models/workspace.js";
import Project from "../models/project.js";
import Task from "../models/task.js";
import Comment from "../models/comment.js";
import ActivityLog from "../models/activity.js";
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

// R4 read-visibility matrix (Permission Model v2, Task 4): task-level reads
// open to ANY workspace member; comment reads gated by canViewComments;
// comment writes still require project membership (resolveTaskMember).
describe("task reads + comment gating (R4)", () => {
  let stopTestDb;
  let owner;
  let wsMemberOnly; // ws member, NOT in the project
  let wsAdminOnly; // ws admin, NOT in the project
  let contributor; // ws member + project contributor
  let outsider; // in no workspace
  let workspace;
  let project;
  let task;

  const bearerFor = (user) =>
    `Bearer ${jwt.sign({ userId: user._id }, TEST_JWT_SECRET, { expiresIn: "1d" })}`;

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);

    owner = await createUser("Vis Owner", "vis-owner@test.local");
    wsMemberOnly = await createUser("Vis WS Member", "vis-ws-member@test.local");
    wsAdminOnly = await createUser("Vis WS Admin", "vis-ws-admin@test.local");
    contributor = await createUser("Vis Contributor", "vis-contrib@test.local");
    outsider = await createUser("Vis Outsider", "vis-outsider@test.local");

    workspace = await Workspace.create({
      name: "Visibility Workspace",
      owner: owner._id,
      members: [
        { user: owner._id, role: "owner" },
        { user: wsMemberOnly._id, role: "member" },
        { user: wsAdminOnly._id, role: "admin" },
      ],
    });

    project = await Project.create({
      title: "Visibility Project",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [
        { user: owner._id, role: "manager" },
        { user: contributor._id, role: "contributor" },
      ],
    });

    task = await Task.create({
      title: "Visibility Task",
      project: project._id,
      createdBy: owner._id,
      assignees: [contributor._id],
    });

    await Comment.create({
      task: task._id,
      author: contributor._id,
      text: "visible to comment viewers",
    });

    await ActivityLog.create({
      user: owner._id,
      action: "created_task",
      resourceType: "Task",
      resourceId: task._id,
      details: { title: task.title },
    });
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  test("ws member not in project: GET task 200", async () => {
    const res = await request(app)
      .get(`/api-v1/tasks/${task._id}`)
      .set("Authorization", bearerFor(wsMemberOnly));
    expect(res.status).toBe(200);
    expect(res.body.task._id).toBe(task._id.toString());
    expect(res.body.project.title).toBe("Visibility Project");
  });

  test("ws member not in project: GET activity 200", async () => {
    const res = await request(app)
      .get(`/api-v1/tasks/${task._id}/activity`)
      .set("Authorization", bearerFor(wsMemberOnly));
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].action).toBe("created_task");
  });

  test("ws member not in project: GET comments 403", async () => {
    const res = await request(app)
      .get(`/api-v1/tasks/${task._id}/comments`)
      .set("Authorization", bearerFor(wsMemberOnly));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message: "You do not have permission to view comments",
    });
  });

  test("ws member not in project: POST comment 403", async () => {
    const res = await request(app)
      .post(`/api-v1/tasks/${task._id}/comments`)
      .set("Authorization", bearerFor(wsMemberOnly))
      .send({ text: "should be blocked" });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message: "You are not a member of this project",
    });
  });

  test("ws admin not in project: GET comments 200", async () => {
    const res = await request(app)
      .get(`/api-v1/tasks/${task._id}/comments`)
      .set("Authorization", bearerFor(wsAdminOnly));
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].text).toBe("visible to comment viewers");
  });

  test("ws admin not in project: POST comment 403", async () => {
    const res = await request(app)
      .post(`/api-v1/tasks/${task._id}/comments`)
      .set("Authorization", bearerFor(wsAdminOnly))
      .send({ text: "admins read but do not write" });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message: "You are not a member of this project",
    });
  });

  test("project contributor: GET comments 200", async () => {
    const res = await request(app)
      .get(`/api-v1/tasks/${task._id}/comments`)
      .set("Authorization", bearerFor(contributor));
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].text).toBe("visible to comment viewers");
  });

  test("project contributor: POST comment 201", async () => {
    const res = await request(app)
      .post(`/api-v1/tasks/${task._id}/comments`)
      .set("Authorization", bearerFor(contributor))
      .send({ text: "contributor comment" });
    expect(res.status).toBe(201);
    expect(res.body.text).toBe("contributor comment");
    expect(res.body.author.email).toBe("vis-contrib@test.local");
  });

  test("outsider (no workspace): GET task 403", async () => {
    const res = await request(app)
      .get(`/api-v1/tasks/${task._id}`)
      .set("Authorization", bearerFor(outsider));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message: "You are not a member of this workspace",
    });
  });

  test("outsider (no workspace): GET activity 403", async () => {
    const res = await request(app)
      .get(`/api-v1/tasks/${task._id}/activity`)
      .set("Authorization", bearerFor(outsider));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message: "You are not a member of this workspace",
    });
  });

  test("outsider (no workspace): GET comments 403", async () => {
    const res = await request(app)
      .get(`/api-v1/tasks/${task._id}/comments`)
      .set("Authorization", bearerFor(outsider));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message: "You do not have permission to view comments",
    });
  });

  test("unknown task returns 404", async () => {
    const res = await request(app)
      .get(`/api-v1/tasks/${new mongoose.Types.ObjectId()}`)
      .set("Authorization", bearerFor(owner));
    expect(res.status).toBe(404);
  });
});
