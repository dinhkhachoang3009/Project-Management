process.env.NODE_ENV = "test";
import { jest } from "@jest/globals";
jest.unstable_mockModule("../libs/arcjet.js", () => ({
  __esModule: true,
  default: { protect: async () => ({ isDenied: () => false }) },
}));

const { default: createApp } = await import("../app.js");
const { default: request } = await import("supertest");
const mongoose = await import("mongoose");
const jwt = await import("jsonwebtoken");
const { startTestDb, TEST_JWT_SECRET } = await import("./helpers/test-env.js");
const { default: User } = await import("../models/user.js");
const { default: Workspace } = await import("../models/workspace.js");
const { default: Project } = await import("../models/project.js");
const { default: Task } = await import("../models/task.js");

const app = createApp();
const agent = request(app);

// Permission matrix (H2e): workspace role x project role against the
// project/task/comment/assignment actions, pinning the contracts:
// - task/activity/project-board reads = workspace membership only
//   (D1, Task 4; board gate re-pinned by the Phase 1 fix wave — every ws
//   role gets 200, outsiders get 403)
// - comment reads = canViewComments (project manager/contributor OR ws
//   admin/owner) — R4, Task 4
// - comment writes = resolveTaskMember (project membership) — R4 write rule
// - task mutations: project role checkTaskPermission; since Batch 3 Task A
//   assignees are manager-only and status is manager OR contributor-if-
//   assignee; title/description/priority keep the v2 contributor-write rule
// - project PUT/DELETE = project manager OR workspace owner/admin (D2)
// If a cell disagrees with the code, STOP and ledger it — never loosen
// the test to make it pass.
//
// ORPHAN cells (Task 10): the two [null, manager] and [null, contributor]
// cells model a project member whose user is NOT in workspace.members —
// stale/pre-v2 data only (no endpoint removes a ws member today, so this
// state is unreachable through the API; it simulates legacy rows or direct
// DB edits). Pinned to the actual code behavior:
// - ws-gated reads (project board, task detail, activity, project details)
//   → 403 — ws membership is the only read gate (task-controller
//   getProjectTasks/getTaskById; project-controller getProjectDetails)
// - project-gated writes → 201/200 — createTask's inline project-membership
//   gate and postComment's resolveTaskMember (project membership only); the
//   orphaned manager also writes assignees (project role "manager"), while
//   the orphaned contributor does NOT — Batch 3 Task A made assignees
//   manager-only, so that cell answers 403 (libs/permissions.js)
// - comment reads → 200 — canViewComments accepts a manager/contributor
//   projectRole regardless of wsRole, so orphans keep read+write on
//   comments (same project-gated asymmetry as the writes)
// - project PUT/DELETE → manager 200 / contributor 403 — the D2 rule
//   (resolveProjectLifecycleRole: project manager OR ws owner/admin)
//
// KNOWN RESIDUAL (R7, accepted, no migration): pre-reseed stale rows still
// holding project role "viewer" can create tasks (the dead viewer guard was
// removed in Task 6), while comments fail closed for those same rows. The
// Task 15 reseed dissolves these rows.

// combos: [label, wsRole|null, projectRole|null] — full 12-cell grid:
// ws roles [owner, admin, member, null] x project roles [manager,
// contributor, null] ("viewer" was removed from both role sets in
// Permission Model v2 Phase 2; the two null-ws project-member cells are
// the ORPHAN cells described above)
const COMBOS = [
  ["outsider", null, null],
  ["ws owner only", "owner", null],
  ["ws admin only", "admin", null],
  ["ws member only", "member", null],
  ["orphan project manager", null, "manager"],
  ["orphan project contributor", null, "contributor"],
  ["ws owner + project manager", "owner", "manager"],
  ["ws owner + project contributor", "owner", "contributor"],
  ["ws admin + project manager", "admin", "manager"],
  ["ws admin + project contributor", "admin", "contributor"],
  ["ws member + project manager", "member", "manager"],
  ["ws member + project contributor", "member", "contributor"],
];

const expectFor = (wsRole, projectRole) => {
  const inProject = projectRole !== null;
  const wsLeader = wsRole === "owner" || wsRole === "admin";

  const manage =
    (inProject && projectRole === "manager") || wsLeader ? 200 : 403;

  return {
    board: wsRole ? 200 : 403,
    createTask: inProject ? 201 : 403,
    updateProject: manage,
    deleteProject: manage,
    getComments:
      ["manager", "contributor"].includes(projectRole) || wsLeader ? 200 : 403,
    postComment: inProject ? 201 : 403,
    assignees:
      inProject && projectRole === "manager" ? 200 : 403,
  };
};

const createUser = (name, email) =>
  User.create({
    name,
    email,
    password: "$2a$10$abcdefghijklmnopqrstuvC6UzMDM.HagdfAcvvC8nL",
    isEmailVerified: true,
  });
const tok = (id) => jwt.default.sign({ userId: id }, TEST_JWT_SECRET);

describe("permission matrix (H2e)", () => {
  let stopTestDb;
  let wsId;
  let projectId;
  let taskId;
  const tokens = new Map(); // label → token
  const ids = new Map(); // label → _id

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);

    const owner = await createUser("Matrix Owner", "mat-owner@test.local");
    const ws = await Workspace.create({
      name: "Matrix WS",
      color: "#FF5733",
      owner: owner._id,
      members: [{ user: owner._id, role: "owner" }],
    });
    wsId = ws._id.toString();

    const project = await Project.create({
      title: "Matrix Project",
      description: "",
      status: "Planning",
      startDate: new Date(),
      dueDate: new Date(),
      createdBy: owner._id,
      workspace: wsId,
      members: [{ user: owner._id, role: "manager" }],
      tags: [],
    });
    projectId = project._id.toString();

    const task = await Task.create({
      title: "Matrix Task",
      priority: "High",
      project: projectId,
      assignees: [owner._id],
      createdBy: owner._id,
    });
    taskId = task._id.toString();

    const wsRoles = { owner: "owner", admin: "admin", member: "member" };

    for (const label of [
      "outsider",
      "ws owner only",
      "ws admin only",
      "ws member only",
      "orphan project manager",
      "orphan project contributor",
      "ws owner + project manager",
      "ws owner + project contributor",
      "ws admin + project manager",
      "ws admin + project contributor",
      "ws member + project manager",
      "ws member + project contributor",
    ]) {
      const slug = label.replace(/[^a-z]+/gi, "-");
      const u = await createUser(`M ${slug}`, `mat-${slug}@test.local`);
      tokens.set(label, tok(u._id));
      ids.set(label, u._id);

      // ws role (from "ws <role>")
      const wsRole = label.match(/ws (owner|admin|member)/)?.[1];
      if (wsRole) {
        await Workspace.findByIdAndUpdate(wsId, {
          $push: { members: { user: u._id, role: wsRoles[wsRole] } },
        });
      }

      // project role (from "project <role>")
      const projectRole = label.match(/project (manager|contributor)/)?.[1];
      if (projectRole) {
        await Project.findByIdAndUpdate(projectId, {
          $push: { members: { user: u._id, role: projectRole } },
        });
      }
    }
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  const runAction = async (action, token, actorId) => {
    switch (action) {
      case "board":
        return agent
          .get(`/api-v1/tasks/project/${projectId}`)
          .set("Authorization", `Bearer ${token}`);
      case "createTask":
        return agent
          .post(`/api-v1/tasks/${projectId}`)
          .set("Authorization", `Bearer ${token}`)
          .send({ title: "Matrix new task" });
      case "updateProject":
        return agent
          .put(`/api-v1/projects/${projectId}`)
          .set("Authorization", `Bearer ${token}`)
          .send({ title: "Matrix Project", description: "upd" });
      case "deleteProject":
        return agent
          .delete(`/api-v1/projects/${projectId}`)
          .set("Authorization", `Bearer ${token}`);
      case "getComments":
        return agent
          .get(`/api-v1/tasks/${taskId}/comments`)
          .set("Authorization", `Bearer ${token}`);
      case "postComment":
        return agent
          .post(`/api-v1/tasks/${taskId}/comments`)
          .set("Authorization", `Bearer ${token}`)
          .send({ text: "matrix comment" });
      case "assignees":
        return agent
          .put(`/api-v1/tasks/${taskId}/assignees`)
          .set("Authorization", `Bearer ${token}`)
          .send({ assignees: [actorId] });
      default:
        throw new Error(`unknown action ${action}`);
    }
  };

  test("every ws-role x project-role combination answers the pinned status", async () => {
    for (const [label, wsRole] of COMBOS) {
      const projectRole = label.match(/project (manager|contributor)/)?.[1] || null;
      const expected = expectFor(wsRole, projectRole);
      const token = tokens.get(label);

      // destructive 200-cells are asserted via PUT (same gate); the matrix
      // runs the DELETE request only for the 403 cells
      for (const action of Object.keys(expected)) {
        // DELETE 200-cells: covered by cascade-deletes.test.js and
      // project-lifecycle.test.js (same D2 gate as PUT, asserted above) —
      // skipped here to preserve the shared project fixture.
      if (action === "deleteProject" && expected[action] === 200) continue;

        const res = await runAction(action, token, ids.get(label));
        const failures = [];
        if (res.status !== expected[action]) {
          failures.push(`${label} / ${action}: got ${res.status}, want ${expected[action]}`);
        }
        expect(failures).toEqual([]);
      }
    }
  });

  // Fix wave C1: a plain ws member with NO project role reads the project
  // board — the endpoint returns a real tasks array, not just a status.
  test("board returns the project's tasks array for a ws member without a project role", async () => {
    const res = await agent
      .get(`/api-v1/tasks/project/${projectId}`)
      .set("Authorization", `Bearer ${tokens.get("ws member only")}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.tasks)).toBe(true);
    expect(res.body.tasks.some((t) => t._id.toString() === taskId)).toBe(true);
  });
});
