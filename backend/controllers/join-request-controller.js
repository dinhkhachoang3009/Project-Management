import Workspace from "../models/workspace.js";
import Project from "../models/project.js";
import ProjectJoinRequest from "../models/project-join-request.js";
import { recordActivity } from "../libs/index.js";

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

    await ProjectJoinRequest.create({
      project: project._id,
      user: req.user._id,
    });

    recordActivity(
      req.user._id,
      "requested_project_join",
      "Project",
      project._id,
      { title: project.title }
    );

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

    if (joinRequest.status !== "pending") {
      return res.status(400).json({ message: "Request already resolved" });
    }

    joinRequest.status = action === "accept" ? "approved" : "rejected";
    joinRequest.resolvedBy = req.user._id;
    joinRequest.resolvedAt = new Date();
    await joinRequest.save();

    if (action === "accept") {
      // guard: another path (e.g. email invite) may have added the user in
      // the meantime — never create a duplicate membership
      const alreadyMember = project.members.some(
        (member) => member.user.toString() === joinRequest.user.toString()
      );
      if (!alreadyMember) {
        await Project.findByIdAndUpdate(project._id, {
          $push: { members: { user: joinRequest.user, role: "contributor" } },
        });
      }

      recordActivity(
        joinRequest.user,
        "joined_project",
        "Project",
        project._id,
        { title: project.title }
      );
    }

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
