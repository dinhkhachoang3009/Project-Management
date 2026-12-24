process.env.NODE_ENV = "test";
import { jest } from "@jest/globals";
jest.unstable_mockModule("../libs/arcjet.js", () => ({
  __esModule: true,
  default: { protect: async () => ({ isDenied: () => false }) },
}));

const { default: createApp } = await import("../app.js");
const { default: request } = await import("supertest");
const mongoose = await import("mongoose");
const bcrypt = await import("bcrypt");
const jwt = await import("jsonwebtoken");
const { startTestDb, TEST_JWT_SECRET } = await import("./helpers/test-env.js");
const { default: User } = await import("../models/user.js");
const { default: Project } = await import("../models/project.js");
const { default: Task } = await import("../models/task.js");

const app = createApp();
const agent = request(app);

describe("task detail endpoints (H2c)", () => {
  let stopTestDb;
  let member;
  let nonMember;
  let wsMemberOnly;
  let memberToken;
  let nonMemberToken;
  let wsMemberOnlyToken;
  let wsId;
  let projectId;
  let taskId;

  const seed = async (user) => Task.create({
    title: "Seed Task",
    priority: "High",
    status: "To Do",
    project: projectId,
    assignees: [user._id],
    createdBy: user._id,
  });

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);

    member = await User.create({
      name: "Task Member",
      email: "h2c-member@test.local",
      password: await bcrypt.hash("KnownPass123", 10),
      isEmailVerified: true,
    });
    nonMember = await User.create({
      name: "Task Outsider",
      email: "h2c-outsider@test.local",
      password: await bcrypt.hash("KnownPass123", 10),
      isEmailVerified: true,
    });
    wsMemberOnly = await User.create({
      name: "Task WS Member",
      email: "h2c-ws-member@test.local",
      password: await bcrypt.hash("KnownPass123", 10),
      isEmailVerified: true,
    });

    memberToken = jwt.default.sign({ userId: member._id }, TEST_JWT_SECRET, { expiresIn: "1d" });
    nonMemberToken = jwt.default.sign({ userId: nonMember._id }, TEST_JWT_SECRET, { expiresIn: "1d" });
    wsMemberOnlyToken = jwt.default.sign({ userId: wsMemberOnly._id }, TEST_JWT_SECRET, { expiresIn: "1d" });

    const workspace = await (await import("../models/workspace.js")).default.create({
      name: "H2C WS",
      color: "#FF5733",
      owner: member._id,
      members: [
        { user: member._id, role: "owner" },
        { user: wsMemberOnly._id, role: "member" },
      ],
    });
    wsId = workspace._id.toString();

    const project = await Project.create({
      title: "H2C Project",
      description: "",
      status: "Planning",
      startDate: new Date(),
      dueDate: new Date(),
      createdBy: member._id,
      workspace: wsId,
      members: [{ user: member._id, role: "manager" }],
      tags: [],
    });
    projectId = project._id;
    taskId = (await seed(member))._id.toString();
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  test("non-workspace-member GET /tasks/:id → 403", async () => {
    const res = await agent
      .get(`/api-v1/tasks/${taskId}`)
      .set("Authorization", `Bearer ${nonMemberToken}`);
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/not a member of this workspace/i);
  });

  test("ws member not in project GET /tasks/:id → 200 (D1)", async () => {
    const res = await agent
      .get(`/api-v1/tasks/${taskId}`)
      .set("Authorization", `Bearer ${wsMemberOnlyToken}`);
    expect(res.status).toBe(200);
    expect(res.body.task._id).toBe(taskId);
    expect(res.body.project.title).toBe("H2C Project");
  });

  test("member GET /tasks/:id → task + watchers empty + project populated", async () => {
    const res = await agent
      .get(`/api-v1/tasks/${taskId}`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(res.status).toBe(200);
    expect(res.body.task._id).toBe(taskId);
    expect(res.body.task.watchers).toHaveLength(0);
    expect(res.body.project.title).toBe("H2C Project");
  });

  test("PUT /tasks/:id/status persists", async () => {
    const res = await agent
      .put(`/api-v1/tasks/${taskId}/status`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ status: "In Progress" });
    expect(res.status).toBe(200);

    const fresh = await Task.findById(taskId).lean();
    expect(fresh.status).toBe("In Progress");
  });

  test("PUT /tasks/:id/priority persists", async () => {
    const res = await agent
      .put(`/api-v1/tasks/${taskId}/priority`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ priority: "Low" });
    expect(res.status).toBe(200);

    const fresh = await Task.findById(taskId).lean();
    expect(fresh.priority).toBe("Low");
  });

  test("watch toggle: add then remove", async () => {
    const watch = await agent
      .post(`/api-v1/tasks/${taskId}/watch`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(watch.status).toBe(200);

    let fresh = await Task.findById(taskId).lean();
    expect(fresh.watchers.map(String)).toContain(String(member._id));

    const unwatch = await agent
      .post(`/api-v1/tasks/${taskId}/watch`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(unwatch.status).toBe(200);

    fresh = await Task.findById(taskId).lean();
    expect(fresh.watchers.map(String)).not.toContain(String(member._id));
  });

  test("archive then unarchive flips isArchived", async () => {
    const a = await agent
      .post(`/api-v1/tasks/${taskId}/archive`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(a.status).toBe(200);

    let fresh = await Task.findById(taskId).lean();
    expect(fresh.isArchived).toBe(true);

    const ua = await agent
      .post(`/api-v1/tasks/${taskId}/archive`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(ua.status).toBe(200);

    fresh = await Task.findById(taskId).lean();
    expect(fresh.isArchived).toBe(false);
  });

  test("subtask add + completion toggle rounds to the count", async () => {
    const add = await agent
      .post(`/api-v1/tasks/${taskId}/add-subtask`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ title: "Check the wiring" });
    expect(add.status).toBe(201);

    let fresh = await Task.findById(taskId).lean();
    const sub = fresh.subtasks.at(-1);
    expect(sub.title).toBe("Check the wiring");
    expect(sub.completed).toBe(false);

    const flip = await agent
      .put(`/api-v1/tasks/${taskId}/update-subtask/${sub._id}`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ completed: true });
    expect(flip.status).toBe(200);

    fresh = await Task.findById(taskId).lean();
    expect(
      fresh.subtasks.filter((s) => String(s._id) === String(sub._id))[0].completed
    ).toBe(true);
  });
});

// Batch 3 Task A — permission tightening:
// - task STATUS changes: project manager, or contributor IF assignee
// - assignee-list edits: project manager only
// - task creation: non-manager creators get their assignees stripped to self
// (title/description/priority keep the v2 contributor-write rule — untouched)
describe("task permission tightening (Batch 3 Task A)", () => {
  let stopTestDb;
  let manager; // project manager, never an assignee of assignedTask
  let contributor; // contributor AND assignee of assignedTask
  let contributorB; // contributor, assignee of NO task
  let managerToken;
  let contributorToken;
  let contributorBToken;
  let projectId;
  let assignedTaskId; // assignees: [contributor]

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);

    manager = await User.create({
      name: "Tighten Manager",
      email: "tighten-manager@test.local",
      password: await bcrypt.hash("KnownPass123", 10),
      isEmailVerified: true,
    });
    contributor = await User.create({
      name: "Tighten Contributor",
      email: "tighten-contributor@test.local",
      password: await bcrypt.hash("KnownPass123", 10),
      isEmailVerified: true,
    });
    contributorB = await User.create({
      name: "Tighten Contributor B",
      email: "tighten-contributor-b@test.local",
      password: await bcrypt.hash("KnownPass123", 10),
      isEmailVerified: true,
    });

    managerToken = jwt.default.sign({ userId: manager._id }, TEST_JWT_SECRET, { expiresIn: "1d" });
    contributorToken = jwt.default.sign({ userId: contributor._id }, TEST_JWT_SECRET, { expiresIn: "1d" });
    contributorBToken = jwt.default.sign({ userId: contributorB._id }, TEST_JWT_SECRET, { expiresIn: "1d" });

    const workspace = await (await import("../models/workspace.js")).default.create({
      name: "Tighten WS",
      color: "#FF5733",
      owner: manager._id,
      members: [
        { user: manager._id, role: "owner" },
        { user: contributor._id, role: "member" },
        { user: contributorB._id, role: "member" },
      ],
    });

    const project = await Project.create({
      title: "Tighten Project",
      description: "",
      status: "Planning",
      startDate: new Date(),
      dueDate: new Date(),
      createdBy: manager._id,
      workspace: workspace._id,
      members: [
        { user: manager._id, role: "manager" },
        { user: contributor._id, role: "contributor" },
        { user: contributorB._id, role: "contributor" },
      ],
      tags: [],
    });
    projectId = project._id;

    assignedTaskId = (
      await Task.create({
        title: "Assigned Task",
        priority: "High",
        status: "To Do",
        project: projectId,
        assignees: [contributor._id],
        createdBy: manager._id,
      })
    )._id.toString();
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  test("contributor who IS an assignee PUT status → 200, persists", async () => {
    const res = await agent
      .put(`/api-v1/tasks/${assignedTaskId}/status`)
      .set("Authorization", `Bearer ${contributorToken}`)
      .send({ status: "In Progress" });
    expect(res.status).toBe(200);

    const fresh = await Task.findById(assignedTaskId).lean();
    expect(fresh.status).toBe("In Progress");
  });

  test("contributor who is NOT an assignee PUT status → 403, status unchanged", async () => {
    const res = await agent
      .put(`/api-v1/tasks/${assignedTaskId}/status`)
      .set("Authorization", `Bearer ${contributorBToken}`)
      .send({ status: "Done" });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(
      "You do not have permission to perform this action"
    );

    const fresh = await Task.findById(assignedTaskId).lean();
    expect(fresh.status).toBe("In Progress");
  });

  test("manager who is NOT an assignee PUT status → 200", async () => {
    const res = await agent
      .put(`/api-v1/tasks/${assignedTaskId}/status`)
      .set("Authorization", `Bearer ${managerToken}`)
      .send({ status: "Done" });
    expect(res.status).toBe(200);

    const fresh = await Task.findById(assignedTaskId).lean();
    expect(fresh.status).toBe("Done");
  });

  test("contributor PUT assignees → 403, assignees unchanged", async () => {
    const res = await agent
      .put(`/api-v1/tasks/${assignedTaskId}/assignees`)
      .set("Authorization", `Bearer ${contributorToken}`)
      .send({ assignees: [contributorB._id.toString()] });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(
      "You do not have permission to perform this action"
    );

    const fresh = await Task.findById(assignedTaskId).lean();
    expect(fresh.assignees.map(String)).toEqual([contributor._id.toString()]);
  });

  test("manager PUT assignees → 200, persists", async () => {
    const res = await agent
      .put(`/api-v1/tasks/${assignedTaskId}/assignees`)
      .set("Authorization", `Bearer ${managerToken}`)
      .send({ assignees: [contributorB._id.toString()] });
    expect(res.status).toBe(200);

    const fresh = await Task.findById(assignedTaskId).lean();
    expect(fresh.assignees.map(String)).toEqual([contributorB._id.toString()]);
  });

  test("contributor POST task with assignees:[other] → 201, assignees stripped to [self]", async () => {
    const res = await agent
      .post(`/api-v1/tasks/${projectId}`)
      .set("Authorization", `Bearer ${contributorToken}`)
      .send({
        title: "Contributor Created",
        assignees: [contributorB._id.toString()],
      });
    expect(res.status).toBe(201);
    expect(res.body.assignees.map(String)).toEqual([contributor._id.toString()]);

    const fresh = await Task.findById(res.body._id).lean();
    expect(fresh.assignees.map(String)).toEqual([contributor._id.toString()]);
  });

  test("manager POST task with assignees:[other] → 201, assignees kept (+creator)", async () => {
    const res = await agent
      .post(`/api-v1/tasks/${projectId}`)
      .set("Authorization", `Bearer ${managerToken}`)
      .send({
        title: "Manager Created",
        assignees: [contributorB._id.toString()],
      });
    expect(res.status).toBe(201);
    const ids = res.body.assignees.map(String);
    expect(ids).toContain(contributorB._id.toString());
    expect(ids).toContain(manager._id.toString());
  });
});
