import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";

import createApp from "../app.js";
import User from "../models/user.js";
import Workspace from "../models/workspace.js";
import Project from "../models/project.js";
import ProjectJoinRequest from "../models/project-join-request.js";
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

const bearerFor = (user) =>
  `Bearer ${jwt.sign({ userId: user._id }, TEST_JWT_SECRET, { expiresIn: "1d" })}`;

describe("project join requests (R6, v2 Phase 3)", () => {
  let stopTestDb;
  let owner; // ws owner, NOT a project member — approves via ws role
  let manager; // ws member, project manager — approves via project role
  let requester; // ws member, not in the project (happy path)
  let dupRequester; // ws member (duplicate-pending guard)
  let plainMember; // ws member, not in the project (resolve → 403, reject)
  let adminTarget; // ws member whose request the ws admin resolves
  let adminResolver; // ws ADMIN (not a project member) — exercises the
  // ["admin", ...] branch of the approver gate on resolve
  let nonWsUser; // not a workspace member
  let workspace;
  let project;

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);
    // wait for index builds (incl. the unique partial index) so the race
    // tests below never run before the 11000 guard is actually in place
    await ProjectJoinRequest.init();

    owner = await createUser("R6 Owner", "r6-owner@test.local");
    manager = await createUser("R6 Manager", "r6-manager@test.local");
    requester = await createUser("R6 Requester", "r6-requester@test.local");
    dupRequester = await createUser("R6 Dup", "r6-dup@test.local");
    plainMember = await createUser("R6 Plain", "r6-plain@test.local");
    adminTarget = await createUser("R6 AdminTarget", "r6-admin-target@test.local");
    adminResolver = await createUser("R6 AdminResolver", "r6-admin-resolver@test.local");
    nonWsUser = await createUser("R6 Outsider", "r6-outsider@test.local");

    workspace = await Workspace.create({
      name: "R6 Workspace",
      owner: owner._id,
      members: [
        { user: owner._id, role: "owner" },
        { user: manager._id, role: "member" },
        { user: requester._id, role: "member" },
        { user: dupRequester._id, role: "member" },
        { user: plainMember._id, role: "member" },
        { user: adminTarget._id, role: "member" },
        { user: adminResolver._id, role: "admin" },
      ],
    });

    project = await Project.create({
      title: "R6 Join Project",
      workspace: workspace._id,
      createdBy: manager._id,
      members: [{ user: manager._id, role: "manager" }],
    });
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  test("POST join-request: happy path → 201 'Request sent' + requested_project_join activity", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${project._id}/join-request`)
      .set("Authorization", bearerFor(requester));
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ message: "Request sent" });

    const stored = await ProjectJoinRequest.findOne({
      project: project._id,
      user: requester._id,
    });
    expect(stored.status).toBe("pending");

    const activity = await ActivityLog.findOne({
      user: requester._id,
      action: "requested_project_join",
      resourceType: "Project",
      resourceId: project._id,
    });
    expect(activity).not.toBeNull();
    expect(activity.details).toEqual({ title: "R6 Join Project" });

    const statusRes = await request(app)
      .get(`/api-v1/projects/${project._id}/join-request/status`)
      .set("Authorization", bearerFor(requester));
    expect(statusRes.status).toBe(200);
    expect(statusRes.body).toEqual({ status: "pending" });
  });

  test("GET own status: ws member who never requested → 'none'", async () => {
    const res = await request(app)
      .get(`/api-v1/projects/${project._id}/join-request/status`)
      .set("Authorization", bearerFor(owner));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "none" });
  });

  test("POST join-request: second pending request → 400 'You already have a pending request'", async () => {
    const first = await request(app)
      .post(`/api-v1/projects/${project._id}/join-request`)
      .set("Authorization", bearerFor(dupRequester));
    expect(first.status).toBe(201);

    const statusRes = await request(app)
      .get(`/api-v1/projects/${project._id}/join-request/status`)
      .set("Authorization", bearerFor(dupRequester));
    expect(statusRes.body).toEqual({ status: "pending" });

    const second = await request(app)
      .post(`/api-v1/projects/${project._id}/join-request`)
      .set("Authorization", bearerFor(dupRequester));
    expect(second.status).toBe(400);
    expect(second.body).toEqual({ message: "You already have a pending request" });
    expect(await ProjectJoinRequest.countDocuments({ user: dupRequester._id })).toBe(1);
  });

  test("POST join-request: already a project member → 400 'You are already a member of this project'", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${project._id}/join-request`)
      .set("Authorization", bearerFor(manager));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      message: "You are already a member of this project",
    });
  });

  test("POST join-request: non-ws user → 403 'You are not a member of this workspace'", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${project._id}/join-request`)
      .set("Authorization", bearerFor(nonWsUser));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message: "You are not a member of this workspace",
    });
  });

  test("POST join-request: unknown project → 404 'Project not found'", async () => {
    const res = await request(app)
      .post(`/api-v1/projects/${new mongoose.Types.ObjectId().toString()}/join-request`)
      .set("Authorization", bearerFor(requester));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Project not found" });
  });

  test("GET join-requests: project manager → 200 pending only, populated user, newest-first", async () => {
    // pin the ordering deterministically instead of racing the clock
    await ProjectJoinRequest.updateOne(
      { user: requester._id },
      { createdAt: new Date(Date.now() - 60_000) }
    );
    await ProjectJoinRequest.updateOne(
      { user: dupRequester._id },
      { createdAt: new Date() }
    );

    const res = await request(app)
      .get(`/api-v1/projects/${project._id}/join-requests`)
      .set("Authorization", bearerFor(manager));
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(res.body.requests.length);
    expect(res.body.count).toBe(
      await ProjectJoinRequest.countDocuments({
        project: project._id,
        status: "pending",
      })
    );
    expect(res.body.requests.every((r) => r.status === "pending")).toBe(true);

    // newest first: dupRequester (just bumped) before requester (-60s)
    expect(res.body.requests[0].user._id).toBe(dupRequester._id.toString());
    expect(res.body.requests[1].user._id).toBe(requester._id.toString());

    const populated = res.body.requests.find(
      (r) => r.user._id === requester._id.toString()
    );
    expect(populated.user.name).toBe("R6 Requester");
    expect(populated.user.email).toBe("r6-requester@test.local");
  });

  test("GET join-requests: plain ws member → 403", async () => {
    const res = await request(app)
      .get(`/api-v1/projects/${project._id}/join-requests`)
      .set("Authorization", bearerFor(plainMember));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message:
        "Only a project manager or workspace owner/admin can view join requests",
    });
  });

  test("PUT resolve: plain ws member (own request) → 403, request stays pending", async () => {
    const createRes = await request(app)
      .post(`/api-v1/projects/${project._id}/join-request`)
      .set("Authorization", bearerFor(plainMember));
    expect(createRes.status).toBe(201);

    const stored = await ProjectJoinRequest.findOne({
      project: project._id,
      user: plainMember._id,
    });

    const res = await request(app)
      .put(`/api-v1/projects/join-requests/${stored._id}`)
      .set("Authorization", bearerFor(plainMember))
      .send({ action: "accept" });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message:
        "Only a project manager or workspace owner/admin can resolve join requests",
    });

    const fresh = await ProjectJoinRequest.findById(stored._id);
    expect(fresh.status).toBe("pending");
  });

  test("PUT resolve: project manager accept → 200, contributor added + joined_project activity", async () => {
    const stored = await ProjectJoinRequest.findOne({
      project: project._id,
      user: requester._id,
    });

    const res = await request(app)
      .put(`/api-v1/projects/join-requests/${stored._id}`)
      .set("Authorization", bearerFor(manager))
      .send({ action: "accept" });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Join request accepted");

    const fresh = await Project.findById(project._id);
    const membership = fresh.members.find(
      (m) => m.user.toString() === requester._id.toString()
    );
    expect(membership).toBeDefined();
    expect(membership.role).toBe("contributor");

    expect(stored.status).toBe("pending"); // stale doc unchanged
    const updated = await ProjectJoinRequest.findById(stored._id);
    expect(updated.status).toBe("approved");
    expect(updated.resolvedBy.toString()).toBe(manager._id.toString());
    expect(updated.resolvedAt).not.toBeNull();

    const activity = await ActivityLog.findOne({
      user: requester._id,
      action: "joined_project",
      resourceType: "Project",
      resourceId: project._id,
    });
    expect(activity).not.toBeNull();
    expect(activity.details).toEqual({ title: "R6 Join Project" });

    const statusRes = await request(app)
      .get(`/api-v1/projects/${project._id}/join-request/status`)
      .set("Authorization", bearerFor(requester));
    expect(statusRes.body).toEqual({ status: "approved" });
  });

  test("PUT resolve: double-resolve → 400 'Request already resolved'", async () => {
    const stored = await ProjectJoinRequest.findOne({
      project: project._id,
      user: requester._id,
    });

    const res = await request(app)
      .put(`/api-v1/projects/join-requests/${stored._id}`)
      .set("Authorization", bearerFor(manager))
      .send({ action: "accept" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "Request already resolved" });

    const fresh = await Project.findById(project._id);
    expect(
      fresh.members.filter((m) => m.user.toString() === requester._id.toString())
    ).toHaveLength(1);
  });

  test("PUT resolve: ws admin (not a project member) accept → 200, no duplicate membership", async () => {
    const createRes = await request(app)
      .post(`/api-v1/projects/${project._id}/join-request`)
      .set("Authorization", bearerFor(adminTarget));
    expect(createRes.status).toBe(201);

    const stored = await ProjectJoinRequest.findOne({
      project: project._id,
      user: adminTarget._id,
    });

    // simulate the user joining by another path before the resolve lands:
    // the accept must NOT push a second membership for the same user
    await Project.updateOne(
      { _id: project._id },
      { $push: { members: { user: adminTarget._id, role: "contributor" } } }
    );

    const res = await request(app)
      .put(`/api-v1/projects/join-requests/${stored._id}`)
      .set("Authorization", bearerFor(adminResolver))
      .send({ action: "accept" });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Join request accepted");

    const fresh = await Project.findById(project._id);
    expect(
      fresh.members.filter((m) => m.user.toString() === adminTarget._id.toString())
    ).toHaveLength(1);

    const updated = await ProjectJoinRequest.findById(stored._id);
    expect(updated.status).toBe("approved");
    expect(updated.resolvedBy.toString()).toBe(adminResolver._id.toString());
  });

  test("PUT resolve: reject → 200, no membership added, no joined_project activity", async () => {
    const stored = await ProjectJoinRequest.findOne({
      project: project._id,
      user: plainMember._id,
    });
    expect(stored.status).toBe("pending");

    const res = await request(app)
      .put(`/api-v1/projects/join-requests/${stored._id}`)
      .set("Authorization", bearerFor(manager))
      .send({ action: "reject" });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Join request rejected");

    const fresh = await Project.findById(project._id);
    expect(
      fresh.members.find((m) => m.user.toString() === plainMember._id.toString())
    ).toBeUndefined();

    const joined = await ActivityLog.findOne({
      user: plainMember._id,
      action: "joined_project",
    });
    expect(joined).toBeNull();

    const updated = await ProjectJoinRequest.findById(stored._id);
    expect(updated.status).toBe("rejected");
    expect(updated.resolvedBy.toString()).toBe(manager._id.toString());
    expect(updated.resolvedAt).not.toBeNull();

    const statusRes = await request(app)
      .get(`/api-v1/projects/${project._id}/join-request/status`)
      .set("Authorization", bearerFor(plainMember));
    expect(statusRes.body).toEqual({ status: "rejected" });
  });

  test("PUT resolve: unknown request id → 404 'Join request not found'", async () => {
    const res = await request(app)
      .put(`/api-v1/projects/join-requests/${new mongoose.Types.ObjectId().toString()}`)
      .set("Authorization", bearerFor(manager))
      .send({ action: "accept" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Join request not found" });
  });

  // Race hardening (Polish Round 1, Task 1): the unique partial index +
  // atomic claim close the two windows the final review parked. Fresh
  // fixture users/projects so the rows above keep their counts.
  const createRaceProject = (title) =>
    Project.create({
      title,
      workspace: workspace._id,
      createdBy: manager._id,
      members: [{ user: manager._id, role: "manager" }],
    });

  test("index: two pending rows for the same (project, user) → second create rejects with code 11000; pending + approved coexist (partial filter)", async () => {
    const [pairUserA, pairUserB] = await Promise.all([
      createUser("R6 Index A", "r6-index-a@test.local"),
      createUser("R6 Index B", "r6-index-b@test.local"),
    ]);
    const indexProject = await createRaceProject("R6 Index Project");

    // same (project, user), both pending → the unique partial index wins
    await ProjectJoinRequest.create({ project: indexProject._id, user: pairUserA._id });
    await expect(
      ProjectJoinRequest.create({ project: indexProject._id, user: pairUserA._id })
    ).rejects.toMatchObject({ code: 11000 });

    // partialFilterExpression: an approved history row does NOT block a
    // pending one for the same pair
    await ProjectJoinRequest.create({
      project: indexProject._id,
      user: pairUserB._id,
      status: "approved",
    });
    await ProjectJoinRequest.create({ project: indexProject._id, user: pairUserB._id });

    expect(
      await ProjectJoinRequest.countDocuments({ project: indexProject._id })
    ).toBe(3); // 1 approved + 2 pending (A + B)
  });

  test("concurrent resolve: exactly one 200 + one 400 'Request already resolved', exactly one membership entry", async () => {
    const raceTarget = await createUser("R6 Race Target", "r6-race-target@test.local");
    const raceProject = await createRaceProject("R6 Resolve Race Project");
    const raceRequest = await ProjectJoinRequest.create({
      project: raceProject._id,
      user: raceTarget._id,
    });

    const [a, b] = await Promise.all([
      request(app)
        .put(`/api-v1/projects/join-requests/${raceRequest._id}`)
        .set("Authorization", bearerFor(manager))
        .send({ action: "accept" }),
      request(app)
        .put(`/api-v1/projects/join-requests/${raceRequest._id}`)
        .set("Authorization", bearerFor(manager))
        .send({ action: "accept" }),
    ]);

    // outcome SET, not ordering: whoever claims first wins
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses).toEqual([200, 400]);
    const loser = [a, b].find((r) => r.status === 400);
    expect(loser.body).toEqual({ message: "Request already resolved" });

    const freshProject = await Project.findById(raceProject._id);
    expect(
      freshProject.members.filter(
        (m) => m.user.toString() === raceTarget._id.toString()
      )
    ).toHaveLength(1);

    const freshRequest = await ProjectJoinRequest.findById(raceRequest._id);
    expect(freshRequest.status).toBe("approved");
  });

  test("concurrent create: exactly one 201 'Request sent' + one 400 'You already have a pending request', exactly one pending row", async () => {
    const raceRequester = await createUser("R6 Race Requester", "r6-race-requester@test.local");
    const raceProject = await createRaceProject("R6 Create Race Project");
    // the requester must be a workspace member to pass the wsRole gate
    await Workspace.updateOne(
      { _id: workspace._id },
      { $push: { members: { user: raceRequester._id, role: "member" } } }
    );

    const [a, b] = await Promise.all([
      request(app)
        .post(`/api-v1/projects/${raceProject._id}/join-request`)
        .set("Authorization", bearerFor(raceRequester)),
      request(app)
        .post(`/api-v1/projects/${raceProject._id}/join-request`)
        .set("Authorization", bearerFor(raceRequester)),
    ]);

    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses).toEqual([201, 400]);
    const winner = [a, b].find((r) => r.status === 201);
    expect(winner.body).toEqual({ message: "Request sent" });
    const loser = [a, b].find((r) => r.status === 400);
    expect(loser.body).toEqual({ message: "You already have a pending request" });

    expect(
      await ProjectJoinRequest.countDocuments({
        project: raceProject._id,
        user: raceRequester._id,
        status: "pending",
      })
    ).toBe(1);

    // only the 201 path records the join-request activity
    expect(
      await ActivityLog.countDocuments({
        user: raceRequester._id,
        action: "requested_project_join",
        resourceId: raceProject._id,
      })
    ).toBe(1);
  });
});
