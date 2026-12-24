process.env.NODE_ENV = "test";
import { jest } from "@jest/globals";
import jwt from "jsonwebtoken";
import { TEST_JWT_SECRET } from "./helpers/test-env.js";

process.env.JWT_SECRET = TEST_JWT_SECRET;

// inviteUserToWorkspace sends a real email — stub nodemailer out (same
// pattern as auth-flows.test.js) so the trigger test only exercises the
// notification dispatch.
const sendEmail = jest.fn(async () => true);

jest.unstable_mockModule("../libs/send-email.js", () => ({
  __esModule: true,
  sendEmail: (...args) => sendEmail(...args),
}));

const { default: createApp } = await import("../app.js");
const { default: request } = await import("supertest");
const mongoose = await import("mongoose");
const { afterAll, beforeAll, describe, expect, test } = await import(
  "@jest/globals"
);
const { startTestDb } = await import("./helpers/test-env.js");
const { default: User } = await import("../models/user.js");
const { default: Workspace } = await import("../models/workspace.js");
const { default: Project } = await import("../models/project.js");
const { default: Task } = await import("../models/task.js");
const { default: Notification } = await import("../models/notification.js");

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

describe("notification triggers wired into controllers (Batch 3 Task E)", () => {
  let stopTestDb;
  let owner; // ws owner — invite actor
  let manager; // ws member, project manager — task_assigned actor
  let contributorA; // ws member, project contributor — assignee target
  let contributorB; // ws member, project contributor — assignee target
  let requester; // ws member, NOT a project member — join request + invite target
  let requesterB; // ws member, NOT a project member — rejected request
  let inviteTarget; // existing user NOT in the workspace — invite target
  let workspace;
  let project;
  let joinProject; // fresh project so join-request notification counts stay isolated

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);
    await Notification.init();

    owner = await createUser("Notify Owner", "notify-owner@test.local");
    manager = await createUser("Notify Manager", "notify-manager@test.local");
    contributorA = await createUser(
      "Notify Contrib A",
      "notify-contrib-a@test.local"
    );
    contributorB = await createUser(
      "Notify Contrib B",
      "notify-contrib-b@test.local"
    );
    requester = await createUser("Notify Requester", "notify-requester@test.local");
    requesterB = await createUser(
      "Notify Requester B",
      "notify-requester-b@test.local"
    );
    inviteTarget = await createUser(
      "Notify Invitee",
      "notify-invitee@test.local"
    );

    workspace = await Workspace.create({
      name: "Notify Workspace",
      owner: owner._id,
      members: [
        { user: owner._id, role: "owner" },
        { user: manager._id, role: "member" },
        { user: contributorA._id, role: "member" },
        { user: contributorB._id, role: "member" },
        { user: requester._id, role: "member" },
        { user: requesterB._id, role: "member" },
      ],
    });

    project = await Project.create({
      title: "Notify Project",
      workspace: workspace._id,
      createdBy: manager._id,
      members: [
        { user: manager._id, role: "manager" },
        { user: contributorA._id, role: "contributor" },
        { user: contributorB._id, role: "contributor" },
      ],
    });

    joinProject = await Project.create({
      title: "Notify Join Project",
      workspace: workspace._id,
      createdBy: manager._id,
      // mixed-role membership so the join_request_created assertion can
      // actually discriminate managers-only from notify-all-members
      members: [
        { user: manager._id, role: "manager" },
        { user: contributorB._id, role: "contributor" },
      ],
    });
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  describe("PUT /tasks/:taskId/assignees → task_assigned", () => {
    test("adding an assignee → exactly one row for the new assignee with refs + taskTitle, none for the actor; removing → no new row", async () => {
      const task = await Task.create({
        title: "Assign Trigger Task",
        project: project._id,
        assignees: [manager._id],
        createdBy: manager._id,
      });

      const add = await request(app)
        .put(`/api-v1/tasks/${task._id}/assignees`)
        .set("Authorization", bearerFor(manager))
        .send({
          assignees: [manager._id.toString(), contributorA._id.toString()],
        });
      expect(add.status).toBe(200);

      const rows = await Notification.find({
        type: "task_assigned",
        task: task._id,
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].recipient.toString()).toBe(contributorA._id.toString());
      expect(rows[0].actor.toString()).toBe(manager._id.toString());
      expect(rows[0].project.toString()).toBe(project._id.toString());
      expect(rows[0].workspace.toString()).toBe(workspace._id.toString());
      expect(rows[0].data).toEqual({ taskTitle: "Assign Trigger Task" });
      expect(
        await Notification.countDocuments({
          type: "task_assigned",
          task: task._id,
          recipient: manager._id,
        })
      ).toBe(0);

      // removal only → no second row for contributorA
      const remove = await request(app)
        .put(`/api-v1/tasks/${task._id}/assignees`)
        .set("Authorization", bearerFor(manager))
        .send({ assignees: [manager._id.toString()] });
      expect(remove.status).toBe(200);
      expect(
        await Notification.countDocuments({
          type: "task_assigned",
          task: task._id,
        })
      ).toBe(1);
    });
  });

  describe("POST /tasks/:projectId → task_assigned", () => {
    test("manager create with assignees → one row per non-actor assignee", async () => {
      const res = await request(app)
        .post(`/api-v1/tasks/${project._id}`)
        .set("Authorization", bearerFor(manager))
        .send({
          title: "Created With Assignees",
          assignees: [contributorA._id.toString(), contributorB._id.toString()],
        });
      expect(res.status).toBe(201);

      const rows = await Notification.find({
        type: "task_assigned",
        task: res.body._id,
      });
      expect(rows).toHaveLength(2);
      expect(rows.map((r) => r.recipient.toString()).sort()).toEqual(
        [contributorA._id.toString(), contributorB._id.toString()].sort()
      );
      expect(rows[0].data).toEqual({ taskTitle: "Created With Assignees" });
    });

    test("contributor create → assignees stripped to self → zero rows", async () => {
      const res = await request(app)
        .post(`/api-v1/tasks/${project._id}`)
        .set("Authorization", bearerFor(contributorA))
        .send({
          title: "Contributor Created",
          assignees: [contributorB._id.toString()],
        });
      expect(res.status).toBe(201);
      expect(
        await Notification.countDocuments({
          type: "task_assigned",
          task: res.body._id,
        })
      ).toBe(0);
    });
  });

  describe("POST /projects/:projectId/join-request → join_request_created", () => {
    test("requester sends → every project manager gets a row, requester gets none", async () => {
      const res = await request(app)
        .post(`/api-v1/projects/${joinProject._id}/join-request`)
        .set("Authorization", bearerFor(requester));
      expect(res.status).toBe(201);

      const rows = await Notification.find({
        type: "join_request_created",
        project: joinProject._id,
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].recipient.toString()).toBe(manager._id.toString());
      expect(rows[0].actor.toString()).toBe(requester._id.toString());
      expect(rows[0].workspace.toString()).toBe(workspace._id.toString());
      expect(rows[0].data).toEqual({ projectName: "Notify Join Project" });
      expect(
        await Notification.countDocuments({
          type: "join_request_created",
          project: joinProject._id,
          recipient: requester._id,
        })
      ).toBe(0);

      // Fix wave E.1: the project also has a NON-manager member — a
      // "notify all project members" regression would produce an extra row
      // for them; managers-only dispatch must leave them at zero
      expect(
        await Notification.countDocuments({
          type: "join_request_created",
          project: joinProject._id,
          recipient: contributorB._id,
        })
      ).toBe(0);
    });
  });

  describe("PUT /projects/join-requests/:requestId → join_request_approved / _rejected", () => {
    test("accept → one approved row for the requester; second resolve → still one row", async () => {
      const stored = await mongoose
        .model("ProjectJoinRequest")
        .findOne({ project: joinProject._id, user: requester._id });
      expect(stored).not.toBeNull();

      const res = await request(app)
        .put(`/api-v1/projects/join-requests/${stored._id}`)
        .set("Authorization", bearerFor(manager))
        .send({ action: "accept" });
      expect(res.status).toBe(200);

      const approved = await Notification.find({
        type: "join_request_approved",
        recipient: requester._id,
      });
      expect(approved).toHaveLength(1);
      expect(approved[0].actor.toString()).toBe(manager._id.toString());
      expect(approved[0].project.toString()).toBe(joinProject._id.toString());
      expect(approved[0].workspace.toString()).toBe(workspace._id.toString());
      expect(approved[0].data).toEqual({ projectName: "Notify Join Project" });

      // atomic claim: the losing double-resolve notifies nobody
      const again = await request(app)
        .put(`/api-v1/projects/join-requests/${stored._id}`)
        .set("Authorization", bearerFor(manager))
        .send({ action: "accept" });
      expect(again.status).toBe(400);
      expect(
        await Notification.countDocuments({
          type: "join_request_approved",
          recipient: requester._id,
        })
      ).toBe(1);
    });

    test("reject → one rejected row for the requester", async () => {
      const createRes = await request(app)
        .post(`/api-v1/projects/${joinProject._id}/join-request`)
        .set("Authorization", bearerFor(requesterB));
      expect(createRes.status).toBe(201);

      const stored = await mongoose
        .model("ProjectJoinRequest")
        .findOne({ project: joinProject._id, user: requesterB._id });

      const res = await request(app)
        .put(`/api-v1/projects/join-requests/${stored._id}`)
        .set("Authorization", bearerFor(manager))
        .send({ action: "reject" });
      expect(res.status).toBe(200);

      const rejected = await Notification.find({
        type: "join_request_rejected",
        recipient: requesterB._id,
      });
      expect(rejected).toHaveLength(1);
      expect(rejected[0].actor.toString()).toBe(manager._id.toString());
      expect(rejected[0].project.toString()).toBe(joinProject._id.toString());
      expect(rejected[0].data).toEqual({ projectName: "Notify Join Project" });
    });
  });

  describe("POST /workspaces/:workspaceId/invite-member → workspace_invited", () => {
    test("existing user's email → one row for that user; unknown email → no row", async () => {
      const res = await request(app)
        .post(`/api-v1/workspaces/${workspace._id}/invite-member`)
        .set("Authorization", bearerFor(owner))
        .send({ email: "notify-invitee@test.local", role: "member" });
      expect(res.status).toBe(200);

      const rows = await Notification.find({ type: "workspace_invited" });
      expect(rows).toHaveLength(1);
      expect(rows[0].recipient.toString()).toBe(inviteTarget._id.toString());
      expect(rows[0].actor.toString()).toBe(owner._id.toString());
      expect(rows[0].workspace.toString()).toBe(workspace._id.toString());
      expect(rows[0].data).toEqual({ workspaceName: "Notify Workspace" });

      // unknown email → 400 before any dispatch → still exactly one row
      const miss = await request(app)
        .post(`/api-v1/workspaces/${workspace._id}/invite-member`)
        .set("Authorization", bearerFor(owner))
        .send({ email: "ghost-no-account@test.local", role: "member" });
      expect(miss.status).toBe(400);
      expect(await Notification.countDocuments({ type: "workspace_invited" })).toBe(
        1
      );
    });
  });
});
