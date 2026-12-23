import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";

import User from "../models/user.js";
import Workspace from "../models/workspace.js";
import Project from "../models/project.js";
import Task from "../models/task.js";
import { resolveTaskAccess, canViewComments } from "../libs/permissions.js";
import { startTestDb } from "./helpers/test-env.js";

const DUMMY_HASH = "$2a$10$abcdefghijklmnopqrstuvC6UzMDM.HagdfAcvvC8nL";

async function createUser(name, email) {
  return User.create({
    name,
    email,
    password: DUMMY_HASH,
    isEmailVerified: true,
  });
}

describe("resolveTaskAccess (Permission Model v2, Task 1)", () => {
  let stopTestDb;
  let owner;
  let wsMember; // workspace member, NOT in project.members
  let wsAdmin; // workspace admin, NOT in project.members
  let outsider; // not in workspace at all
  let manager; // project member (manager) AND workspace member
  let workspace;
  let project;
  let task;

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);

    owner = await createUser("Access Owner", "access-owner@test.local");
    wsMember = await createUser("Access WS Member", "access-ws-member@test.local");
    wsAdmin = await createUser("Access WS Admin", "access-ws-admin@test.local");
    outsider = await createUser("Access Outsider", "access-outsider@test.local");
    manager = await createUser("Access Manager", "access-manager@test.local");

    workspace = await Workspace.create({
      name: "Access Workspace",
      owner: owner._id,
      members: [
        { user: owner._id, role: "owner" },
        { user: wsAdmin._id, role: "admin" },
        { user: wsMember._id, role: "member" },
        { user: manager._id, role: "member" },
      ],
    });

    project = await Project.create({
      title: "Access Project",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [
        { user: owner._id, role: "manager" },
        { user: manager._id, role: "manager" },
      ],
    });

    task = await Task.create({
      title: "Access Task",
      project: project._id,
      createdBy: owner._id,
    });
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  test("task not found → 404, no roles", async () => {
    const missingId = new mongoose.Types.ObjectId();
    const res = await resolveTaskAccess(missingId, owner._id);
    expect(res.status).toBe(404);
    expect(res.error).toBe("Task not found");
    expect(res.task).toBeUndefined();
    expect(res.project).toBeUndefined();
  });

  test("project gone (task still references it) → 404", async () => {
    const orphanProject = await Project.create({
      title: "Orphan Project",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [{ user: owner._id, role: "manager" }],
    });
    const orphanTask = await Task.create({
      title: "Orphan Task",
      project: orphanProject._id,
      createdBy: owner._id,
    });
    await Project.findByIdAndDelete(orphanProject._id);

    const res = await resolveTaskAccess(orphanTask._id, owner._id);
    expect(res.status).toBe(404);
    expect(res.error).toBe("Project not found");
  });

  // Task 10: the third 404 branch — the project doc exists but its
  // workspace ref dangles (workspace deleted / never persisted, e.g. stale
  // pre-upgrade data). resolveTaskAccess must fail closed with
  // "Workspace not found" before any ws/project membership check.
  test("workspace gone (project still references it) → 404, no roles", async () => {
    const danglingWsProject = await Project.create({
      title: "Dangling Workspace Project",
      // never persisted as a Workspace — simulates stale data whose ws doc
      // was removed
      workspace: new mongoose.Types.ObjectId(),
      createdBy: owner._id,
      members: [{ user: owner._id, role: "manager" }],
    });
    const danglingWsTask = await Task.create({
      title: "Dangling Workspace Task",
      project: danglingWsProject._id,
      createdBy: owner._id,
    });

    const res = await resolveTaskAccess(danglingWsTask._id, owner._id);
    expect(res.status).toBe(404);
    expect(res.error).toBe("Workspace not found");
    expect(res.task).toBeUndefined();
    expect(res.project).toBeUndefined();
    expect(res.wsRole).toBeUndefined();
    expect(res.projectRole).toBeUndefined();
  });

  test("ws member not in project → wsRole 'member', projectRole null, no error", async () => {
    const res = await resolveTaskAccess(task._id, wsMember._id);
    expect(res.error).toBeNull();
    expect(res.status).toBeUndefined();
    expect(res.task._id.toString()).toBe(task._id.toString());
    expect(res.project._id.toString()).toBe(project._id.toString());
    expect(res.wsRole).toBe("member");
    expect(res.projectRole).toBeNull();
  });

  test("ws admin not in project → wsRole 'admin', projectRole null", async () => {
    const res = await resolveTaskAccess(task._id, wsAdmin._id);
    expect(res.error).toBeNull();
    expect(res.wsRole).toBe("admin");
    expect(res.projectRole).toBeNull();
  });

  test("non-ws user (not in workspace, not in project) → wsRole null, projectRole null", async () => {
    const res = await resolveTaskAccess(task._id, outsider._id);
    expect(res.error).toBeNull();
    expect(res.wsRole).toBeNull();
    expect(res.projectRole).toBeNull();
  });

  test("project member also in workspace → both roles resolved", async () => {
    const res = await resolveTaskAccess(task._id, manager._id);
    expect(res.error).toBeNull();
    expect(res.wsRole).toBe("member");
    expect(res.projectRole).toBe("manager");
  });

  test("workspace owner has projectRole from project.members only", async () => {
    const res = await resolveTaskAccess(task._id, owner._id);
    expect(res.error).toBeNull();
    expect(res.wsRole).toBe("owner");
    expect(res.projectRole).toBe("manager");
  });
});

describe("canViewComments (Permission Model v2, Task 1)", () => {
  test("project manager or contributor → true", () => {
    expect(canViewComments("manager", null)).toBe(true);
    expect(canViewComments("contributor", null)).toBe(true);
  });

  test("workspace admin or owner → true", () => {
    expect(canViewComments(null, "admin")).toBe(true);
    expect(canViewComments(null, "owner")).toBe(true);
  });

  test("plain workspace member without project role → false", () => {
    expect(canViewComments(null, "member")).toBe(false);
    // legacy viewer wsRole input (stale pre-v2 DB row) — fail-closed
    expect(canViewComments(null, "viewer")).toBe(false);
  });

  test("legacy viewer projectRole input without workspace privilege → false (fail-closed)", () => {
    expect(canViewComments("viewer", "member")).toBe(false);
  });

  test("no roles at all → false", () => {
    expect(canViewComments(null, null)).toBe(false);
  });
});
