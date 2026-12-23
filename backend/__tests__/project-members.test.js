import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";

import createApp from "../app.js";
import User from "../models/user.js";
import Workspace from "../models/workspace.js";
import Project from "../models/project.js";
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

const createBody = (members) => ({
  title: "Validated Project",
  status: "Planning",
  startDate: "2026-01-01",
  dueDate: "2026-12-31",
  ...(members ? { members } : {}),
});

describe("project member validation (B3a)", () => {
  let stopTestDb;
  let owner;
  let wsAdmin;
  let wsMember;
  let outsider;
  let workspace;

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);

    owner = await createUser("B3a Owner", "b3a-owner@test.local");
    wsAdmin = await createUser("B3a Admin", "b3a-admin@test.local");
    wsMember = await createUser("B3a Member", "b3a-member@test.local");
    outsider = await createUser("B3a Outsider", "b3a-outsider@test.local");

    workspace = await Workspace.create({
      name: "B3a Workspace",
      owner: owner._id,
      members: [
        { user: owner._id, role: "owner" },
        { user: wsAdmin._id, role: "admin" },
        { user: wsMember._id, role: "member" },
      ],
    });
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  test("create: unknown user id in members → 400 + project not created", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${workspace._id}/create-project`)
      .set("Authorization", bearerFor(owner))
      .send(
        createBody([
          { user: new mongoose.Types.ObjectId().toString(), role: "contributor" },
        ])
      );
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      message: "All project members must be members of this workspace",
    });
    expect(await Project.countDocuments({ workspace: workspace._id })).toBe(0);
  });

  test("create: plain workspace member → 403 (admin/owner only, v2 Task 7)", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${workspace._id}/create-project`)
      .set("Authorization", bearerFor(wsMember))
      .send(createBody());
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message: "Only workspace admins can create projects",
    });
    expect(await Project.countDocuments({ workspace: workspace._id })).toBe(0);
  });

  test("create: registered user who is not a workspace member → 400", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${workspace._id}/create-project`)
      .set("Authorization", bearerFor(owner))
      .send(createBody([{ user: outsider._id.toString(), role: "manager" }]));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      message: "All project members must be members of this workspace",
    });
    expect(await Project.countDocuments({ workspace: workspace._id })).toBe(0);
  });

  test("create: workspace members accepted → 201", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${workspace._id}/create-project`)
      .set("Authorization", bearerFor(owner))
      .send(
        createBody([
          { user: wsMember._id.toString(), role: "contributor" },
        ])
      );
    expect(res.status).toBe(201);
    // creator was NOT in the supplied list → auto-added as manager
    const mm = res.body.members.find((m) => m.user === owner._id.toString());
    expect(mm.role).toBe("manager");
  });

  test("create: creator already listed as contributor only → 400 (no manager)", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${workspace._id}/create-project`)
      .set("Authorization", bearerFor(owner))
      .send(
        createBody([
          { user: owner._id.toString(), role: "contributor" },
          { user: wsMember._id.toString(), role: "contributor" },
        ])
      );
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      message: "A project must have at least one manager",
    });
  });

  test("create: workspace admin (not the owner) → 201, auto-added as manager (v2 Task 7)", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${workspace._id}/create-project`)
      .set("Authorization", bearerFor(wsAdmin))
      .send(createBody());
    expect(res.status).toBe(201);
    const am = res.body.members.find((m) => m.user === wsAdmin._id.toString());
    expect(am.role).toBe("manager");
  });

  test("create: admin supplies a list that already has a manager → 201, admin stays out (v2 Task 7)", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${workspace._id}/create-project`)
      .set("Authorization", bearerFor(wsAdmin))
      .send(createBody([{ user: wsMember._id.toString(), role: "manager" }]));
    expect(res.status).toBe(201);
    // the list already carries its own manager → the creating admin is NOT
    // force-added to the project
    expect(
      res.body.members.find((m) => m.user === wsAdmin._id.toString())
    ).toBeUndefined();
    const mm = res.body.members.find((m) => m.user === wsMember._id.toString());
    expect(mm.role).toBe("manager");
  });

  test("create: admin supplies a list without any manager → admin auto-added as manager (v2 Task 7)", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${workspace._id}/create-project`)
      .set("Authorization", bearerFor(wsAdmin))
      .send(
        createBody([{ user: wsMember._id.toString(), role: "contributor" }])
      );
    expect(res.status).toBe(201);
    const cm = res.body.members.find((m) => m.user === wsMember._id.toString());
    expect(cm.role).toBe("contributor");
    const am = res.body.members.find((m) => m.user === wsAdmin._id.toString());
    expect(am.role).toBe("manager");
  });

  test("update: replacing members with only contributors → 400", async () => {
    const project = await Project.create({
      title: "B3a Updatable",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [{ user: owner._id, role: "manager" }],
    });

    const res = await request(app)
      .put(`/api-v1/projects/${project._id}`)
      .set("Authorization", bearerFor(owner))
      .send({
        members: [
          { user: owner._id.toString(), role: "contributor" },
          { user: wsMember._id.toString(), role: "contributor" },
        ],
      });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      message: "A project must have at least one manager",
    });

    const fresh = await Project.findById(project._id);
    expect(fresh.members).toHaveLength(1); // unchanged
  });

  test("update: cannot remove the last manager ( outsider swap ) → 400, members unchanged", async () => {
    const project = await Project.create({
      title: "B3a Manager",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [
        { user: owner._id, role: "manager" },
        { user: wsMember._id, role: "contributor" },
      ],
    });

    const res = await request(app)
      .put(`/api-v1/projects/${project._id}`)
      .set("Authorization", bearerFor(owner))
      .send({
        members: [
          { user: wsMember._id.toString(), role: "contributor" },
          { user: outsider._id.toString(), role: "manager" },
        ],
      });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      message: "All project members must be members of this workspace",
    });

    const fresh = await Project.findById(project._id);
    expect(fresh.members).toHaveLength(2); // unchanged
    const managerStill = fresh.members.find(
      (m) => m.user.toString() === owner._id.toString()
    );
    expect(managerStill.role).toBe("manager");
  });

  test("update: project whose workspace no longer exists → 404, not 500", async () => {
    // legacy orphan shape: pre-B2 deleteWorkspace left projects (and their
    // members) in the DB after the workspace doc was gone
    const orphan = await Project.create({
      title: "Orphan Project",
      workspace: new mongoose.Types.ObjectId(), // workspace doc does not exist
      createdBy: wsMember._id,
      members: [{ user: wsMember._id, role: "manager" }],
    });

    const res = await request(app)
      .put(`/api-v1/projects/${orphan._id}`)
      .set("Authorization", bearerFor(wsMember))
      .send({
        title: "Updated Orphan",
        members: [{ user: wsMember._id.toString(), role: "manager" }],
      });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Workspace not found" });
  });

  test("update: valid replacement with a manager → 200", async () => {
    const project = await Project.create({
      title: "B3a Swap",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [
        { user: owner._id, role: "manager" },
        { user: wsMember._id, role: "contributor" },
      ],
    });

    const res = await request(app)
      .put(`/api-v1/projects/${project._id}`)
      .set("Authorization", bearerFor(owner))
      .send({
        members: [
          { user: wsMember._id.toString(), role: "manager" },
          { user: owner._id.toString(), role: "contributor" },
        ],
      });
    expect(res.status).toBe(200);
    const mm = res.body.members.find((m) => m.user === wsMember._id.toString());
    expect(mm.role).toBe("manager");
  });
});

describe("GET /projects/:projectId — any ws member can view (v2 Task 3)", () => {
  let stopTestDb;
  let bareOwner; // ws owner, NOT in the project
  let bareAdmin; // ws admin, NOT in the project
  let bareMember; // ws member, NOT in the project
  let nonWsUser; // not a ws member
  let workspace;
  let project;

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);

    bareOwner = await createUser("V2 Details Owner", "v2-det-owner@test.local");
    bareAdmin = await createUser("V2 Details Admin", "v2-det-admin@test.local");
    bareMember = await createUser("V2 Details Member", "v2-det-member@test.local");
    nonWsUser = await createUser("V2 Details Outsider", "v2-det-outsider@test.local");
    const creator = await createUser("V2 Details Creator", "v2-det-creator@test.local");

    workspace = await Workspace.create({
      name: "V2 Details Workspace",
      owner: bareOwner._id,
      members: [
        { user: bareOwner._id, role: "owner" },
        { user: bareAdmin._id, role: "admin" },
        { user: bareMember._id, role: "member" },
        { user: creator._id, role: "member" },
      ],
    });

    project = await Project.create({
      title: "V2 Details Project",
      workspace: workspace._id,
      createdBy: creator._id,
      // the creator is the ONLY project member; the ws owner/admin/member
      // above are deliberately left out of this list
      members: [{ user: creator._id, role: "manager" }],
    });
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  test("ws owner not in project → 200", async () => {
    const res = await request(app)
      .get(`/api-v1/projects/${project._id}`)
      .set("Authorization", bearerFor(bareOwner));
    expect(res.status).toBe(200);
    expect(res.body.title).toBe("V2 Details Project");
  });

  test("ws admin not in project → 200", async () => {
    const res = await request(app)
      .get(`/api-v1/projects/${project._id}`)
      .set("Authorization", bearerFor(bareAdmin));
    expect(res.status).toBe(200);
    expect(res.body.title).toBe("V2 Details Project");
  });

  test("ws member not in project → 200", async () => {
    const res = await request(app)
      .get(`/api-v1/projects/${project._id}`)
      .set("Authorization", bearerFor(bareMember));
    expect(res.status).toBe(200);
    expect(res.body.title).toBe("V2 Details Project");
  });

  test("non-ws user → 403", async () => {
    const res = await request(app)
      .get(`/api-v1/projects/${project._id}`)
      .set("Authorization", bearerFor(nonWsUser));
    expect(res.status).toBe(403);
  });

  test("unknown project id → 404", async () => {
    const res = await request(app)
      .get(`/api-v1/projects/${new mongoose.Types.ObjectId().toString()}`)
      .set("Authorization", bearerFor(bareOwner));
    expect(res.status).toBe(404);
  });
});
