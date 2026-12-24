import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";

import createApp from "../app.js";
import User from "../models/user.js";
import Workspace from "../models/workspace.js";
import Project from "../models/project.js";
import Task from "../models/task.js";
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

describe("GET /workspaces/:id/stats — archived discipline (D3, locked contract)", () => {
  let stopTestDb;
  let owner;
  let workspace;
  let projectA; // active project
  let projectB; // active
  let archivedProject;

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);

    owner = await createUser("Stats Owner", "stats-owner@test.local");
    workspace = await Workspace.create({
      name: "Stats Workspace",
      owner: owner._id,
      members: [{ user: owner._id, role: "owner" }],
    });

    projectA = await Project.create({
      title: "Project A",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [{ user: owner._id, role: "manager" }],
    });
    projectB = await Project.create({
      title: "Project B",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [{ user: owner._id, role: "manager" }],
    });
    archivedProject = await Project.create({
      title: "Project Archived",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [{ user: owner._id, role: "manager" }],
      isArchived: true,
    });

    // projectA: active Done, archived Done, active To Do, archived To Do
    await Task.create({ title: "A-Done", project: projectA._id, createdBy: owner._id, status: "Done" });
    await Task.create({ title: "A-Done-Arc", project: projectA._id, createdBy: owner._id, status: "Done", isArchived: true });
    await Task.create({ title: "A-Todo", project: projectA._id, createdBy: owner._id });
    await Task.create({ title: "A-Todo-Arc", project: projectA._id, createdBy: owner._id, isArchived: true });
    // projectB: one active To Do
    await Task.create({ title: "B-Todo", project: projectB._id, createdBy: owner._id });

    // D1 window cases (upcoming = dueDate in (now, now+7d])
    await Task.create({ title: "Upcoming Todo", project: projectA._id, createdBy: owner._id, dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000) });
    await Task.create({ title: "Upcoming Done", project: projectA._id, createdBy: owner._id, status: "Done", dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000) });
    await Task.create({ title: "Upcoming Archived", project: projectA._id, createdBy: owner._id, isArchived: true, dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000) });
    await Task.create({ title: "Far Future", project: projectA._id, createdBy: owner._id, dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) });
    await Task.create({ title: "Past Due", project: projectA._id, createdBy: owner._id, dueDate: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) });
    await Task.create({ title: "No DueDate", project: projectA._id, createdBy: owner._id });

    // D4 trend cases (bucketed by createdAt, UTC day math)
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    threeDaysAgo.setUTCHours(12, 0, 0, 0); // fixed UTC clock time of that day
    await Task.create({
      title: "Trend Created 3d",
      project: projectA._id,
      createdBy: owner._id,
      createdAt: threeDaysAgo, // mongoose honors an explicit createdAt
    });
    await Task.create({
      title: "Trend Created 10d",
      project: projectA._id,
      createdBy: owner._id,
      createdAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
    });

    // Task.create does not register into project.tasks (that's the API's
    // $push) — the stats path reads the populated projects.tasks arrays, so
    // link every task the way the API would
    for (const t of await Task.find({})) {
      await Project.findByIdAndUpdate(t.project, {
        $push: { tasks: t._id },
      });
    }
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  const getStats = async () =>
    request(app)
      .get(`/api-v1/workspaces/${workspace._id}/stats`)
      .set("Authorization", bearerFor(owner));

  test("totalProjects excludes archived projects", async () => {
    expect((await getStats()).body.stats.totalProjects).toBe(2);
  });

  test("totalTasks excludes archived tasks", async () => {
    expect((await getStats()).body.stats.totalTasks).toBe(10); // 13 seeded tasks, 3 archived excluded
  });

  test("status totals exclude archived tasks (2 done, 8 todo, 0 in progress)", async () => {
    const stats = (await getStats()).body.stats;
    expect(stats.totalTaskCompleted).toBe(2);
    expect(stats.totalTaskToDo).toBe(8);
    expect(stats.totalTaskInProgress).toBe(0);
  });

  test("productivity totals match the same exclusion", async () => {
    const res = await getStats();
    const prodA = res.body.workspaceProductivityData.find((p) => p.name === "Project A");
    expect(prodA).toEqual({ name: "Project A", completed: 2, total: 9 });
  });

  test("recentProjects excludes archived projects", async () => {
    const res = await getStats();
    expect(res.body.recentProjects.map((p) => p.title)).not.toContain("Project Archived");
  });

  test("upcoming includes a To Do task due within 7 days", async () => {
    const res = await getStats();
    expect(res.body.upcomingTasks.map((t) => t.title)).toContain("Upcoming Todo");
  });

  test("upcoming excludes Done tasks even with a future dueDate", async () => {
    const res = await getStats();
    expect(res.body.upcomingTasks.map((t) => t.title)).not.toContain("Upcoming Done");
  });

  test("upcoming excludes archived tasks", async () => {
    const res = await getStats();
    expect(res.body.upcomingTasks.map((t) => t.title)).not.toContain("Upcoming Archived");
  });

  test("upcoming excludes tasks due beyond 7 days or in the past", async () => {
    const res = await getStats();
    const titles = res.body.upcomingTasks.map((t) => t.title);
    expect(titles).not.toContain("Far Future");
    expect(titles).not.toContain("Past Due");
    expect(titles).not.toContain("No DueDate");
  });

  test("projectStatusData pie includes all 5 statuses (D2)", async () => {
    // self-contained so the D3 totals assertions above stay untouched
    const pieWs = await Workspace.create({
      name: "Pie Workspace",
      owner: owner._id,
      members: [{ user: owner._id, role: "owner" }],
    });
    const statuses = ["Planning", "In Progress", "On Hold", "Completed", "Cancelled"];
    for (const status of statuses) {
      const p = await Project.create({
        title: `Pie ${status}`,
        workspace: pieWs._id,
        createdBy: owner._id,
        members: [{ user: owner._id, role: "manager" }],
        status,
      });
      const t = await Task.create({ title: `Pie T ${status}`, project: p._id, createdBy: owner._id });
      await Project.findByIdAndUpdate(p._id, { $push: { tasks: t._id } });
    }

    const res = await request(app)
      .get(`/api-v1/workspaces/${pieWs._id}/stats`)
      .set("Authorization", bearerFor(owner));
    const pie = res.body.projectStatusData;
    for (const status of statuses) {
      const slice = pie.find((s) => s.name === status);
      expect(slice).toBeDefined();
      expect(slice.value).toBe(1);
      expect(slice.color).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  test("taskTrends buckets by createdAt, not updatedAt (D4)", async () => {
    const res = await getStats();
    const trends = res.body.taskTrendsData;

    // expected weekday names, computed with the SAME UTC math the endpoint
    // should be using
    const weekdayFor = (daysAgo) =>
      new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000)
        .toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

    // total counted tasks: 8 created now + 1 created 3d ago = 9
    // (non-archived; Trend Created 10d excluded by the 7-day window)
    const totalAllBuckets = trends.reduce(
      (a, d) => a + d.completed + d.inProgress + d.todo,
      0
    );
    expect(totalAllBuckets).toBe(9); // 8 created now + 1 created 3d ago
    const buckets3d = trends.find((d) => d.name === weekdayFor(3));
    expect(buckets3d).toEqual({
      name: weekdayFor(3),
      completed: 0,
      inProgress: 0,
      todo: 1,
    });
    const todayBucket = trends.find((d) => d.name === weekdayFor(0));
    expect(todayBucket).toEqual({
      name: weekdayFor(0),
      completed: 2, // A-Done + Upcoming Done
      inProgress: 0,
      todo: 6, // the 8 created-now tasks − 2 completed
    });
    // each weekday bucket name appears once (7 distinct UTC weekdays)
    expect(new Set(trends.map((d) => d.name)).size).toBe(7);
  });
});

describe("GET /workspaces/:id/stats — characterization (pre-aggregation contract)", () => {
  // Task C (batch 3): getWorkspaceStats is being rewritten from
  // "load every project + populate every task + JS loops" to an aggregation
  // pipeline with a LOCKED response contract. This suite freezes the
  // pre-refactor behaviour: `replicateOldStats` below is a verbatim copy of
  // the old JS-loop implementation, and the test deep-equals the ENTIRE HTTP
  // body against it. It must pass before AND after the rewrite.
  let stopTestDb;
  let owner;
  let workspace;
  let projectA; // status "In Progress"
  let projectB;

  beforeAll(async () => {
    const { uri, stop } = await startTestDb();
    stopTestDb = stop;
    await mongoose.connect(uri);

    owner = await createUser("Charter Owner", "charter-owner@test.local");
    workspace = await Workspace.create({
      name: "Charter Workspace",
      owner: owner._id,
      members: [{ user: owner._id, role: "owner" }],
    });

    projectA = await Project.create({
      title: "Charter Alpha",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [{ user: owner._id, role: "manager" }],
      status: "In Progress",
    });
    projectB = await Project.create({
      title: "Charter Beta",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [{ user: owner._id, role: "manager" }],
    });
    const archivedProject = await Project.create({
      title: "Charter Archived",
      workspace: workspace._id,
      createdBy: owner._id,
      members: [{ user: owner._id, role: "manager" }],
      isArchived: true,
    });

    // Task.create does not register into project.tasks (that's the API's
    // $push) — link every task the way the API would, in creation order.
    const linkTask = async (task) => {
      await Project.findByIdAndUpdate(task.project, {
        $push: { tasks: task._id },
      });
      return task;
    };

    // all 3 statuses, mixed priorities (createdAt = now → today's trend bucket)
    await linkTask(
      await Task.create({
        title: "C Done High",
        project: projectA._id,
        createdBy: owner._id,
        status: "Done",
        priority: "High",
      })
    );
    await linkTask(
      await Task.create({
        title: "C Todo Low",
        project: projectA._id,
        createdBy: owner._id,
        priority: "Low",
      })
    );
    await linkTask(
      await Task.create({
        title: "C Wip Medium",
        project: projectA._id,
        createdBy: owner._id,
        status: "In Progress",
        priority: "Medium",
      })
    );
    await linkTask(
      await Task.create({
        title: "C Archived",
        project: projectA._id,
        createdBy: owner._id,
        status: "Done",
        isArchived: true,
      })
    );
    // relative dates: upcoming lands in (now, now+7d], overdue in the past
    await linkTask(
      await Task.create({
        title: "C Upcoming",
        project: projectA._id,
        createdBy: owner._id,
        dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      })
    );
    await linkTask(
      await Task.create({
        title: "C Overdue",
        project: projectA._id,
        createdBy: owner._id,
        status: "In Progress",
        dueDate: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
      })
    );
    await linkTask(
      await Task.create({
        title: "C Far Future",
        project: projectA._id,
        createdBy: owner._id,
        dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      })
    );
    await linkTask(
      await Task.create({
        title: "C Beta Done",
        project: projectB._id,
        createdBy: owner._id,
        status: "Done",
      })
    );
    await linkTask(
      await Task.create({
        title: "C ArchProj Task",
        project: archivedProject._id,
        createdBy: owner._id,
      })
    );
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await stopTestDb();
  });

  // VERBATIM copy of the pre-refactor implementation (the JS-loop version of
  // getWorkspaceStats). Deliberately duplicated here instead of imported so
  // the rewrite cannot accidentally "pass" by referencing its own code.
  const replicateOldStats = async (wsId) => {
    const [totalProjects, projects] = await Promise.all([
      Project.countDocuments({ workspace: wsId, isArchived: false }),
      Project.find({ workspace: wsId, isArchived: false })
        .populate(
          "tasks",
          "title status dueDate project updatedAt createdAt isArchived priority"
        )
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    // locked D3 contract: archived tasks are excluded from ALL dashboard
    // numbers — filter once here
    const tasks = projects.flatMap((project) =>
      project.tasks.filter((task) => task.isArchived === false)
    );

    const totalTasks = tasks.length;

    const totalProjectInProgress = projects.filter(
      (project) => project.status === "In Progress"
    ).length;

    const totalTaskCompleted = tasks.filter(
      (task) => task.status === "Done"
    ).length;

    const totalTaskToDo = tasks.filter((task) => task.status === "To Do")
      .length;

    const totalTaskInProgress = tasks.filter(
      (task) => task.status === "In Progress"
    ).length;

    const upcomingTasks = tasks
      .filter((task) => task.status !== "Done")
      .filter((task) => {
        const taskDate = new Date(task.dueDate);
        const today = new Date();
        return (
          taskDate > today &&
          taskDate <= new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000)
        );
      });

    const taskTrendsData = [
      { name: "Sun", completed: 0, inProgress: 0, todo: 0 },
      { name: "Mon", completed: 0, inProgress: 0, todo: 0 },
      { name: "Tue", completed: 0, inProgress: 0, todo: 0 },
      { name: "Wed", completed: 0, inProgress: 0, todo: 0 },
      { name: "Thu", completed: 0, inProgress: 0, todo: 0 },
      { name: "Fri", completed: 0, inProgress: 0, todo: 0 },
      { name: "Sat", completed: 0, inProgress: 0, todo: 0 },
    ];

    // D4: bucket by createdAt with UTC day math
    const last7Days = Array.from({ length: 7 }, (_, i) => {
      const date = new Date();
      date.setUTCDate(date.getUTCDate() - i);
      return date;
    }).reverse();

    for (const task of tasks) {
      const taskDate = new Date(task.createdAt);

      const dayInDate = last7Days.findIndex(
        (date) =>
          date.getUTCDate() === taskDate.getUTCDate() &&
          date.getUTCMonth() === taskDate.getUTCMonth() &&
          date.getUTCFullYear() === taskDate.getUTCFullYear()
      );

      if (dayInDate !== -1) {
        const dayName = last7Days[dayInDate].toLocaleDateString("en-US", {
          weekday: "short",
          timeZone: "UTC",
        });

        const dayData = taskTrendsData.find((day) => day.name === dayName);

        if (dayData) {
          switch (task.status) {
            case "Done":
              dayData.completed++;
              break;
            case "In Progress":
              dayData.inProgress++;
              break;
            case "To Do":
              dayData.todo++;
              break;
          }
        }
      }
    }

    const projectStatusData = [
      { name: "Completed", value: 0, color: "#10b981" },
      { name: "In Progress", value: 0, color: "#3b82f6" },
      { name: "Planning", value: 0, color: "#f59e0b" },
      { name: "On Hold", value: 0, color: "#eab308" },
      { name: "Cancelled", value: 0, color: "#ef4444" },
    ];

    for (const project of projects) {
      switch (project.status) {
        case "Completed":
          projectStatusData[0].value++;
          break;
        case "In Progress":
          projectStatusData[1].value++;
          break;
        case "Planning":
          projectStatusData[2].value++;
          break;
        case "On Hold":
          projectStatusData[3].value++;
          break;
        case "Cancelled":
          projectStatusData[4].value++;
          break;
      }
    }

    const taskPriorityData = [
      { name: "High", value: 0, color: "#ef4444" },
      { name: "Medium", value: 0, color: "#f59e0b" },
      { name: "Low", value: 0, color: "#6b7280" },
    ];

    for (const task of tasks) {
      switch (task.priority) {
        case "High":
          taskPriorityData[0].value++;
          break;
        case "Medium":
          taskPriorityData[1].value++;
          break;
        case "Low":
          taskPriorityData[2].value++;
          break;
      }
    }

    const workspaceProductivityData = [];

    for (const project of projects) {
      const projectTask = tasks.filter(
        (task) => task.project.toString() === project._id.toString()
      );

      const completedTask = projectTask.filter(
        (task) => task.status === "Done" && task.isArchived === false
      );

      workspaceProductivityData.push({
        name: project.title,
        completed: completedTask.length,
        total: projectTask.length,
      });
    }

    return {
      stats: {
        totalProjects,
        totalTasks,
        totalProjectInProgress,
        totalTaskCompleted,
        totalTaskToDo,
        totalTaskInProgress,
      },
      taskTrendsData,
      projectStatusData,
      taskPriorityData,
      workspaceProductivityData,
      upcomingTasks,
      recentProjects: projects.slice(0, 5),
    };
  };

  test("full response deep-equals the pre-refactor computation", async () => {
    const res = await request(app)
      .get(`/api-v1/workspaces/${workspace._id}/stats`)
      .set("Authorization", bearerFor(owner));

    expect(res.status).toBe(200);

    const expected = await replicateOldStats(workspace._id);

    // JSON round-trip on the expected side only: ObjectId→string and
    // Date→ISO-string, mirroring how res.body was parsed by supertest.
    expect(res.body).toEqual(JSON.parse(JSON.stringify(expected)));
  });
});
