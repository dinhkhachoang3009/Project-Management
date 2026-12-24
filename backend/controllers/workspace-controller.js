import crypto from "crypto";
import Workspace from "../models/workspace.js";
import Project from "../models/project.js";
import User from "../models/user.js";
import Task from "../models/task.js";
import Comment from "../models/comment.js";
import ActivityLog from "../models/activity.js";
import WorkspaceInvite from "../models/workspace-invite.js";
import jwt from "jsonwebtoken";
import { sendEmail } from "../libs/send-email.js";
import { recordActivity } from "../libs/index.js";
import { createNotifications } from "../libs/notify.js";

const createWorkspace = async (req, res) => {
  try {
    const { name, description, color } = req.body;

    const workspace = await Workspace.create({
      name,
      description,
      color,
      owner: req.user._id,
      members: [
        {
          user: req.user._id,
          role: "owner",
          joinedAt: new Date(),
        },
      ],
    });

    recordActivity(
      req.user._id,
      "created_workspace",
      "Workspace",
      workspace._id,
      { name }
    );

    res.status(201).json(workspace);
  } catch (error) {
    res.status(500).json({
      message: "Internal server error",
    });
  }
};

const getWorkspaces = async (req, res) => {
  try {
    const workspaces = await Workspace.find({
      "members.user": req.user._id,
    })
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json(workspaces);
  } catch (error) {
    res.status(500).json({
      message: "Internal server error",
    });
  }
};

const getWorkspaceDetails = async (req, res) => {
  try {
    const { workspaceId } = req.params;

    const workspace = await Workspace.findById(
      workspaceId
    ).populate("members.user", "name email profilePicture");

    if (!workspace) {
      return res.status(404).json({
        message: "Workspace not found",
      });
    }

    const isMember = workspace.members.some(
      (member) => member.user._id.toString() === req.user._id.toString()
    );

    if (!isMember) {
      return res.status(403).json({
        message: "You are not a member of this workspace",
      });
    }

    res.status(200).json(workspace);
  } catch (error) {
    res.status(500).json({
      message: "Internal server error",
    });
  }
};

const getWorkspaceProjects = async (req, res) => {
  try {
    const { workspaceId } = req.params;

    const workspace = await Workspace.findOne({
      _id: workspaceId,
      "members.user": req.user._id,
    }).populate("members.user", "name email profilePicture");

    if (!workspace) {
      return res.status(404).json({
        message: "Workspace not found",
      });
    }

    const projects = await Project.find({
      workspace: workspaceId,
      isArchived: false,
    })
      .populate("tasks", "status")
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json({ projects, workspace });
  } catch (error) {
    res.status(500).json({
      message: "Internal server error",
    });
  }
};

const inviteUserToWorkspace = async (req, res) => {
  try {
    const { workspaceId } = req.params;
    const { email, role } = req.body;

    const workspace = await Workspace.findById(workspaceId);

    if (!workspace) {
      return res.status(404).json({
        message: "Workspace not found",
      });
    }

    const userMemberInfo = workspace.members.find(
      (member) => member.user.toString() === req.user._id.toString()
    );

    if (!userMemberInfo || !["admin", "owner"].includes(userMemberInfo.role)) {
      return res.status(403).json({
        message: "You are not authorized to invite members to this workspace",
      });
    }

    const existingUser = await User.findOne({ email });

    if (!existingUser) {
      return res.status(400).json({
        message: "User not found",
      });
    }

    const isMember = workspace.members.some(
      (member) => member.user.toString() === existingUser._id.toString()
    );

    if (isMember) {
      return res.status(400).json({
        message: "User already a member of this workspace",
      });
    }

    const isInvited = await WorkspaceInvite.findOne({
      user: existingUser._id,
      workspaceId: workspaceId,
    });

    if (isInvited && isInvited.expiresAt > new Date()) {
      return res.status(400).json({
        message: "User already invited to this workspace",
      });
    }

    if (isInvited && isInvited.expiresAt < new Date()) {
      await WorkspaceInvite.deleteOne({ _id: isInvited._id });
    }

    const inviteToken = jwt.sign(
      {
        user: existingUser._id,
        workspaceId: workspaceId,
        role: role || "member",
      },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    await WorkspaceInvite.create({
      user: existingUser._id,
      workspaceId: workspaceId,
      token: inviteToken,
      role: role || "member",
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    const invitationLink = `${process.env.FRONTEND_URL}/workspace-invite/${workspace._id}?tk=${inviteToken}`;

    const emailContent = `
      <p>You have been invited to join ${workspace.name} workspace</p>
      <p>Click here to join: <a href="${invitationLink}">${invitationLink}</a></p>
    `;

    await sendEmail(
      email,
      "You have been invited to join a workspace",
      emailContent
    );

    // Batch 3 Task E: direct email invite → in-app notification for the
    // existing user. Invite LINKS (createInviteLink) intentionally do not
    // notify — only direct invites do.
    await createNotifications({
      recipients: [existingUser._id],
      actorId: req.user._id,
      type: "workspace_invited",
      refs: { workspace: workspace._id },
      data: { workspaceName: workspace.name },
    });

    res.status(200).json({
      message: "Invitation sent successfully",
    });
  } catch (error) {
    res.status(500).json({
      message: "Internal server error",
    });
  }
};

const createInviteLink = async (req, res) => {
  try {
    const { workspaceId } = req.params;

    const workspace = await Workspace.findById(workspaceId);

    if (!workspace) {
      return res.status(404).json({
        message: "Workspace not found",
      });
    }

    const userMemberInfo = workspace.members.find(
      (member) => member.user.toString() === req.user._id.toString()
    );

    if (!userMemberInfo || !["admin", "owner"].includes(userMemberInfo.role)) {
      return res.status(403).json({
        message:
          "You are not authorized to create an invite link for this workspace",
      });
    }

    const regenerate = req.body?.regenerate === true;

    // link joiners are always plain members — the strict invite-link schema
    // guarantees no role can arrive in the body (Permission Model v2)
    const role = "member";

    // idempotent: re-opening the dialog must not silently revoke a link the
    // admin may already have shared — regeneration is explicit
    if (!regenerate) {
      const activeLinkInvite = await WorkspaceInvite.findOne({
        workspaceId: workspace._id,
        type: "link",
        expiresAt: { $gt: new Date() },
      });

      if (activeLinkInvite) {
        return res.status(200).json({
          message: "Invite link created",
          link: `${process.env.FRONTEND_URL}/workspace-invite/${workspaceId}?tk=${activeLinkInvite.token}`,
        });
      }
    }

    // regeneration (or no active link) revokes previous link invites
    await WorkspaceInvite.deleteMany({
      workspaceId: workspace._id,
      type: "link",
    });

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    // jti nonce: a regenerated link is always a distinct token, even when
    // two generations land in the same second (jwt iat granularity)
    const token = jwt.sign(
      {
        workspaceId: workspace._id,
        role,
        purpose: "workspace-join",
        jti: crypto.randomUUID(),
      },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    await WorkspaceInvite.create({
      workspaceId: workspace._id,
      token,
      type: "link",
      role,
      expiresAt,
    });

    res.status(200).json({
      message: "Invite link created",
      link: `${process.env.FRONTEND_URL}/workspace-invite/${workspaceId}?tk=${token}`,
    });
  } catch (error) {
    res.status(500).json({
      message: "Internal server error",
    });
  }
};

const acceptGenerateInvite = async (req, res) => {
  // Open "join by raw link" is closed (decision D3); joining now requires a
  // token-gated invite link created by an admin/owner (createInviteLink).
  return res.status(400).json({
    message:
      "Invalid invite link. Please use the link shared by a workspace admin.",
  });
};

const getWorkspaceStats = async (req, res) => {
  try {
    const { workspaceId } = req.params;

    const workspace = await Workspace.findById(workspaceId);

    if (!workspace) {
      return res.status(404).json({
        message: "Workspace not found",
      });
    }

    const isMember = workspace.members.some(
      (member) => member.user.toString() === req.user._id.toString()
    );

    if (!isMember) {
      return res.status(403).json({
        message: "You are not a member of this workspace",
      });
    }

    // Aggregation rewrite (response contract locked). The old version loaded
    // every project, populated every task and computed everything in JS
    // loops; the two pipelines below push the counting/bucketing into
    // MongoDB and only materialize what the response actually contains.
    //
    // locked D3 contract: archived tasks are excluded from ALL dashboard
    // numbers — every task-sourced branch below filters isArchived: false
    // once at the source (totals, trends, upcoming and productivity all read
    // from these filtered matches), mirroring the old single-filtered-list
    // rule. recentProjects intentionally keeps archived tasks nested inside
    // the 5 project docs, exactly like the old populate did.

    const now = new Date();
    const weekAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    // D4: trends bucket by createdAt with UTC day math — the container's TZ
    // must not shift which day a task lands in, nor the weekday label. The
    // old code compared UTC calendar dates over [today-6 .. today], so the
    // pipeline equivalent is that UTC-day window, not a rolling 24h offset.
    const trendWindowStart = new Date(now);
    trendWindowStart.setUTCHours(0, 0, 0, 0);
    trendWindowStart.setUTCDate(trendWindowStart.getUTCDate() - 6);
    const trendWindowEnd = new Date(now);
    trendWindowEnd.setUTCHours(0, 0, 0, 0);
    trendWindowEnd.setUTCDate(trendWindowEnd.getUTCDate() + 1);

    // same task shape the old populate select produced: "title status
    // dueDate project updatedAt createdAt isArchived priority" (+ _id)
    const taskFields = {
      title: 1,
      status: 1,
      dueDate: 1,
      project: 1,
      updatedAt: 1,
      createdAt: 1,
      isArchived: 1,
      priority: 1,
    };

    // Pass 1 — non-archived projects of the workspace, newest first: total,
    // status pie, per-project productivity and the 5 most recent projects
    // with their task docs (reference-array order, like the old populate).
    const [projectAgg] = await Project.aggregate([
      { $match: { workspace: workspace._id, isArchived: false } },
      { $sort: { createdAt: -1 } },
      {
        $facet: {
          total: [{ $count: "count" }],
          statusCounts: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
          // one row per project — projects without tasks still get a row
          productivity: [
            {
              $lookup: {
                from: "tasks",
                let: { pid: "$_id" },
                pipeline: [
                  {
                    $match: {
                      $expr: { $eq: ["$project", "$$pid"] },
                      isArchived: false,
                    },
                  },
                ],
                as: "projectTasks",
              },
            },
            {
              $project: {
                _id: 1,
                name: "$title",
                completed: {
                  $size: {
                    $filter: {
                      input: "$projectTasks",
                      as: "task",
                      cond: { $eq: ["$$task.status", "Done"] },
                    },
                  },
                },
                total: { $size: "$projectTasks" },
              },
            },
          ],
          recent: [
            { $limit: 5 },
            { $addFields: { tasksRef: "$tasks" } },
            {
              $lookup: {
                from: "tasks",
                let: { pid: "$_id" },
                pipeline: [
                  { $match: { $expr: { $eq: ["$project", "$$pid"] } } },
                  { $project: taskFields },
                ],
                as: "tasks",
              },
            },
            {
              // $lookup returns foreign docs in natural order, but populate
              // walks the project's reference array — reorder to match
              // ($map drops dead references, like populate did)
              $addFields: {
                tasks: {
                  $map: {
                    input: "$tasksRef",
                    as: "taskRef",
                    in: {
                      $arrayElemAt: [
                        {
                          $filter: {
                            input: "$tasks",
                            as: "task",
                            cond: { $eq: ["$$task._id", "$$taskRef"] },
                          },
                        },
                        0,
                      ],
                    },
                  },
                },
              },
            },
            { $unset: "tasksRef" },
          ],
        },
      },
    ]);

    // Pass 2 — non-archived tasks of those projects in one round trip:
    // total, status/priority pies, the upcoming window and the 7-day trend.
    const [taskAgg] = await Task.aggregate([
      {
        $match: {
          project: {
            $in: projectAgg.productivity.map((project) => project._id),
          },
          isArchived: false,
        },
      },
      {
        $facet: {
          total: [{ $count: "count" }],
          statusCounts: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
          priorityCounts: [
            { $group: { _id: "$priority", count: { $sum: 1 } } },
          ],
          upcoming: [
            {
              $match: {
                status: { $ne: "Done" },
                dueDate: { $gt: now, $lte: weekAhead },
              },
            },
            {
              $lookup: {
                from: "projects",
                let: { pid: "$project" },
                pipeline: [
                  { $match: { $expr: { $eq: ["$_id", "$$pid"] } } },
                  { $project: { createdAt: 1 } },
                ],
                as: "projectDoc",
              },
            },
            { $unwind: "$projectDoc" },
            { $sort: { "projectDoc.createdAt": -1, _id: 1 } },
            { $project: taskFields },
          ],
          trends: [
            {
              $match: {
                createdAt: { $gte: trendWindowStart, $lt: trendWindowEnd },
              },
            },
            {
              $group: {
                // $dayOfWeek is UTC by default: 1=Sun … 7=Sat
                _id: { $dayOfWeek: "$createdAt" },
                completed: {
                  $sum: { $cond: [{ $eq: ["$status", "Done"] }, 1, 0] },
                },
                inProgress: {
                  $sum: { $cond: [{ $eq: ["$status", "In Progress"] }, 1, 0] },
                },
                todo: {
                  $sum: { $cond: [{ $eq: ["$status", "To Do"] }, 1, 0] },
                },
              },
            },
          ],
        },
      },
    ]);

    const groupCount = (groups, key) =>
      groups.find((group) => group._id === key)?.count ?? 0;

    const stats = {
      totalProjects: projectAgg.total[0]?.count ?? 0,
      totalTasks: taskAgg.total[0]?.count ?? 0,
      totalProjectInProgress: groupCount(
        projectAgg.statusCounts,
        "In Progress"
      ),
      totalTaskCompleted: groupCount(taskAgg.statusCounts, "Done"),
      totalTaskToDo: groupCount(taskAgg.statusCounts, "To Do"),
      totalTaskInProgress: groupCount(taskAgg.statusCounts, "In Progress"),
    };

    // fixed templates, filled from the $group buckets (unknown status /
    // priority values stay at 0, same as the old switch statements)
    const taskTrendsData = [
      { name: "Sun", completed: 0, inProgress: 0, todo: 0 },
      { name: "Mon", completed: 0, inProgress: 0, todo: 0 },
      { name: "Tue", completed: 0, inProgress: 0, todo: 0 },
      { name: "Wed", completed: 0, inProgress: 0, todo: 0 },
      { name: "Thu", completed: 0, inProgress: 0, todo: 0 },
      { name: "Fri", completed: 0, inProgress: 0, todo: 0 },
      { name: "Sat", completed: 0, inProgress: 0, todo: 0 },
    ];

    const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    for (const bucket of taskAgg.trends) {
      const dayData = taskTrendsData.find(
        (day) => day.name === weekdayNames[bucket._id - 1]
      );

      if (dayData) {
        dayData.completed += bucket.completed;
        dayData.inProgress += bucket.inProgress;
        dayData.todo += bucket.todo;
      }
    }

    const projectStatusData = [
      { name: "Completed", value: 0, color: "#10b981" },
      { name: "In Progress", value: 0, color: "#3b82f6" },
      { name: "Planning", value: 0, color: "#f59e0b" },
      { name: "On Hold", value: 0, color: "#eab308" },
      { name: "Cancelled", value: 0, color: "#ef4444" },
    ];

    for (const group of projectAgg.statusCounts) {
      const slice = projectStatusData.find(
        (entry) => entry.name === group._id
      );

      if (slice) {
        slice.value = group.count;
      }
    }

    const taskPriorityData = [
      { name: "High", value: 0, color: "#ef4444" },
      { name: "Medium", value: 0, color: "#f59e0b" },
      { name: "Low", value: 0, color: "#6b7280" },
    ];

    for (const group of taskAgg.priorityCounts) {
      const slice = taskPriorityData.find(
        (entry) => entry.name === group._id
      );

      if (slice) {
        slice.value = group.count;
      }
    }

    const workspaceProductivityData = projectAgg.productivity.map(
      ({ name, completed, total }) => ({ name, completed, total })
    );

    res.status(200).json({
      stats,
      taskTrendsData,
      projectStatusData,
      taskPriorityData,
      workspaceProductivityData,
      upcomingTasks: taskAgg.upcoming,
      recentProjects: projectAgg.recent,
    });
  } catch (error) {
    res.status(500).json({
      message: "Internal server error",
    });
  }
};

const acceptInviteByToken = async (req, res) => {
  try {
    const { token } = req.body;

    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });

    const workspace = await Workspace.findById(decoded.workspaceId);

    if (!workspace) {
      return res.status(404).json({
        message: "Workspace not found",
      });
    }

    if (decoded.purpose !== "workspace-join" && !decoded.user) {
      // not an email invite and not a link invite — e.g. a session token
      return res.status(401).json({ message: "Unauthorized" });
    }

    const targetUserId =
      decoded.purpose === "workspace-join" ? req.user._id : decoded.user;

    const isMember = workspace.members.some(
      (member) => member.user.toString() === targetUserId.toString()
    );

    if (isMember) {
      return res.status(400).json({
        message: "You are already a member of this workspace",
      });
    }

    const inviteInfo = await WorkspaceInvite.findOne(
      decoded.purpose === "workspace-join"
        ? { workspaceId: workspace._id, token, type: "link" }
        : { user: decoded.user, workspaceId: workspace._id }
    );

    if (!inviteInfo) {
      return res.status(404).json({
        message: "Invitation not found",
      });
    }

    if (inviteInfo.expiresAt < new Date()) {
      return res.status(400).json({
        message: "Invitation has expired",
      });
    }

    workspace.members.push({
      user: targetUserId,
      // legacy invite tokens minted before the role merge may carry
      // role "viewer" — downgrade those to plain "member"
      role: ["admin", "member"].includes(decoded.role) ? decoded.role : "member",
      joinedAt: new Date(),
    });

    await workspace.save();

    // email invites are single-use; link invites stay valid until expiry
    if (decoded.purpose !== "workspace-join") {
      await WorkspaceInvite.deleteOne({ _id: inviteInfo._id });
    }

    recordActivity(
      targetUserId,
      "joined_workspace",
      "Workspace",
      workspace._id,
      { method: "token" }
    );

    res.status(200).json({
      message: "Invitation accepted successfully",
    });
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({ message: "Invitation has expired" });
    }
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    res.status(500).json({
      message: "Internal server error",
    });
  }
};

const updateWorkspace = async (req, res) => {
  try {
    const { workspaceId } = req.params;
    const { name, description, color } = req.body;

    const workspace = await Workspace.findById(workspaceId);

    if (!workspace) {
      return res.status(404).json({ message: "Workspace not found" });
    }

    const userMemberInfo = workspace.members.find(
      (member) => member.user.toString() === req.user._id.toString()
    );

    if (!userMemberInfo || !["admin", "owner"].includes(userMemberInfo.role)) {
      return res.status(403).json({
        message: "You are not authorized to update this workspace",
      });
    }

    workspace.name = name || workspace.name;
    workspace.description = description !== undefined ? description : workspace.description;
    workspace.color = color || workspace.color;

    await workspace.save();

    recordActivity(
      req.user._id,
      "updated_workspace",
      "Workspace",
      workspace._id,
      { name }
    );

    res.status(200).json(workspace);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const deleteWorkspace = async (req, res) => {
  try {
    const { workspaceId } = req.params;

    const workspace = await Workspace.findById(workspaceId);

    if (!workspace) {
      return res.status(404).json({ message: "Workspace not found" });
    }

    if (workspace.owner.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        message: "Only workspace owner can delete this workspace",
      });
    }

    // B2 cascade: workspace → projects → tasks → comments, plus every
    // activity row whose resource was any of them (children first, parent
    // last; no transaction — see deleteProject).
    const projectIds = await Project.find({ workspace: workspaceId }).distinct("_id");
    const taskIds = projectIds.length
      ? await Task.find({ project: { $in: projectIds } }).distinct("_id")
      : [];
    const commentIds = taskIds.length
      ? await Comment.find({ task: { $in: taskIds } }).distinct("_id")
      : [];

    if (taskIds.length) {
      await Task.deleteMany({ project: { $in: projectIds } });
    }
    if (commentIds.length) {
      await Comment.deleteMany({ task: { $in: taskIds } });
    }
    await ActivityLog.deleteMany({
      resourceId: { $in: [workspaceId, ...projectIds, ...taskIds, ...commentIds] },
    });
    if (projectIds.length) {
      await Project.deleteMany({ workspace: workspaceId });
    }

    await Workspace.findByIdAndDelete(workspaceId);

    res.status(200).json({ message: "Workspace deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

export {
  createWorkspace,
  getWorkspaces,
  getWorkspaceDetails,
  getWorkspaceProjects,
  getWorkspaceStats,
  inviteUserToWorkspace,
  createInviteLink,
  acceptGenerateInvite,
  acceptInviteByToken,
  updateWorkspace,
  deleteWorkspace,
};
