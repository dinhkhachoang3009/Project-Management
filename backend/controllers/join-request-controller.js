import Workspace from "../models/workspace.js";
import Project from "../models/project.js";
import ProjectJoinRequest from "../models/project-join-request.js";
import { recordActivity } from "../libs/index.js";
import { createNotifications } from "../libs/notify.js";

// R6 (v2 Phase 3): who can view/resolve join requests — the project manager
// OR a workspace owner/admin (an owner/admin does not need to be a project
// member, mirroring resolveProjectLifecycleRole in project-controller.js).
const canApproveJoinRequests = (projectRole, wsRole) =>
  projectRole === "manager" || ["admin", "owner"].includes(wsRole);

// Shared lookup: the user's project role + workspace role for a project.
// wsRole is undefined when the user is not a workspace member; projectRole
// is undefined when they are not a project member.
const resolveRoles = async (project, userId) => {
  const projectRole = project.members.find(
    (member) => member.user.toString() === userId.toString()
  )?.role;

  const workspace = await Workspace.findById(project.workspace, "members");
  const wsRole = workspace?.members.find(
    (member) => member.user.toString() === userId.toString()
  )?.role;

  return { projectRole, wsRole };
};

const createJoinRequest = async (req, res) => {
  try {
    const { projectId } = req.params;

    const project = await Project.findById(projectId);
    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }

    const { wsRole } = await resolveRoles(project, req.user._id);
    if (!wsRole) {
      return res.status(403).json({
        message: "You are not a member of this workspace",
      });
    }

    const alreadyMember = project.members.some(
      (member) => member.user.toString() === req.user._id.toString()
    );
    if (alreadyMember) {
      return res.status(400).json({
        message: "You are already a member of this project",
      });
    }

    const pending = await ProjectJoinRequest.findOne({
      project: project._id,
      user: req.user._id,
      status: "pending",
    });
    if (pending) {
      return res.status(400).json({
        message: "You already have a pending request",
      });
    }

    // The friendly dup-guard above stays; this inner catch covers the race
    // where a duplicate slipped past the query and hit the unique partial
    // index (Mongo duplicate key → 11000). Any other error still bubbles
    // to the outer 500.
    try {
      await ProjectJoinRequest.create({
        project: project._id,
        user: req.user._id,
      });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(400).json({
          message: "You already have a pending request",
        });
      }
      throw error;
    }

    recordActivity(
      req.user._id,
      "requested_project_join",
      "Project",
      project._id,
      { title: project.title }
    );

    // Batch 3 Task E: every project manager learns about the new request
    await createNotifications({
      recipients: project.members
        .filter((member) => member.role === "manager")
        .map((member) => member.user),
      actorId: req.user._id,
      type: "join_request_created",
      refs: { project: project._id, workspace: project.workspace },
      data: { projectName: project.title },
    });

    return res.status(201).json({ message: "Request sent" });
  } catch {
    return res.status(500).json({ message: "Internal server error" });
  }
};

const getJoinRequests = async (req, res) => {
  try {
    const { projectId } = req.params;

    const project = await Project.findById(projectId);
    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }

    const { projectRole, wsRole } = await resolveRoles(project, req.user._id);
    if (!canApproveJoinRequests(projectRole, wsRole)) {
      return res.status(403).json({
        message:
          "Only a project manager or workspace owner/admin can view join requests",
      });
    }

    const requests = await ProjectJoinRequest.find({
      project: project._id,
      status: "pending",
    })
      .populate("user", "name email profilePicture")
      .sort({ createdAt: -1 });

    return res.status(200).json({ requests, count: requests.length });
  } catch {
    return res.status(500).json({ message: "Internal server error" });
  }
};

const getMyJoinRequestStatus = async (req, res) => {
  try {
    const { projectId } = req.params;

    const project = await Project.findById(projectId);
    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }

    const { wsRole } = await resolveRoles(project, req.user._id);
    if (!wsRole) {
      return res.status(403).json({
        message: "You are not a member of this workspace",
      });
    }

    const latest = await ProjectJoinRequest.findOne({
      project: project._id,
      user: req.user._id,
    }).sort({ createdAt: -1 });

    return res.status(200).json({ status: latest?.status ?? "none" });
  } catch {
    return res.status(500).json({ message: "Internal server error" });
  }
};

const resolveJoinRequest = async (req, res) => {
  try {
    const { requestId } = req.params;
    const { action } = req.body;

    const joinRequest = await ProjectJoinRequest.findById(requestId);
    if (!joinRequest) {
      return res.status(404).json({ message: "Join request not found" });
    }

    const project = await Project.findById(joinRequest.project);
    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }

    const { projectRole, wsRole } = await resolveRoles(
      project,
      req.user._id
    );
    if (!canApproveJoinRequests(projectRole, wsRole)) {
      return res.status(403).json({
        message:
          "Only a project manager or workspace owner/admin can resolve join requests",
      });
    }

    // Atomic claim: whoever flips pending → terminal status first wins.
    // The loser's findOneAndUpdate matches nothing (status no longer
    // "pending") and gets null → the same 400 as a sequential
    // double-resolve. Closes the check-then-save race window.
    const nextStatus = action === "accept" ? "approved" : "rejected";
    const claimed = await ProjectJoinRequest.findOneAndUpdate(
      { _id: joinRequest._id, status: "pending" },
      { status: nextStatus, resolvedBy: req.user._id, resolvedAt: new Date() },
      { new: true }
    );
    if (!claimed) {
      return res.status(400).json({ message: "Request already resolved" });
    }

    if (action === "accept") {
      // guard: another path (e.g. email invite) may have added the user in
      // the meantime — never create a duplicate membership
      const alreadyMember = project.members.some(
        (member) => member.user.toString() === claimed.user.toString()
      );
      if (!alreadyMember) {
        await Project.findByIdAndUpdate(project._id, {
          $push: { members: { user: claimed.user, role: "contributor" } },
        });
      }

      recordActivity(
        claimed.user,
        "joined_project",
        "Project",
        project._id,
        { title: project.title }
      );
    }

    // Batch 3 Task E: notify only on a successful atomic claim — the
    // double-resolve loser got null above and never reaches this dispatch,
    // so a request always yields exactly one resolution notification.
    await createNotifications({
      recipients: [claimed.user],
      actorId: req.user._id,
      type:
        action === "accept"
          ? "join_request_approved"
          : "join_request_rejected",
      refs: { project: claimed.project, workspace: project.workspace },
      data: { projectName: project.title },
    });

    return res.status(200).json({
      message: action === "accept" ? "Join request accepted" : "Join request rejected",
    });
  } catch {
    return res.status(500).json({ message: "Internal server error" });
  }
};

export {
  createJoinRequest,
  getJoinRequests,
  getMyJoinRequestStatus,
  resolveJoinRequest,
};
