import Task from "../models/task.js";
import Project from "../models/project.js";
import Workspace from "../models/workspace.js";

// Single canonical task -> project -> membership chain. Returns
// { task, project, error, status }: on success error is null and task/project
// are the unpopulated docs (callers populate what they need).
const resolveTaskMember = async (taskId, userId) => {
  const task = await Task.findById(taskId);
  if (!task) {
    return { error: "Task not found", status: 404 };
  }

  const project = await Project.findById(task.project);
  if (!project) {
    return { error: "Project not found", status: 404 };
  }

  const isMember = project.members.some(
    (member) => member.user.toString() === userId.toString()
  );

  if (!isMember) {
    return {
      error: "You are not a member of this project",
      status: 403,
    };
  }

  return { task, project, error: null };
};

// Read-path resolution: walks task -> project -> workspace membership without
// enforcing access (NO 403 — callers decide from the returned roles). The 404
// chain covers task/project/workspace existence only. wsRole is the user's
// role in workspace.members, projectRole in project.members; either is null
// when absent.
const resolveTaskAccess = async (taskId, userId) => {
  const task = await Task.findById(taskId);
  if (!task) {
    return { error: "Task not found", status: 404 };
  }

  const project = await Project.findById(task.project);
  if (!project) {
    return { error: "Project not found", status: 404 };
  }

  const workspace = await Workspace.findById(project.workspace, "members");
  if (!workspace) {
    return { error: "Workspace not found", status: 404 };
  }

  const wsMember = workspace.members.find(
    (member) => member.user.toString() === userId.toString()
  );
  const projectMember = project.members.find(
    (member) => member.user.toString() === userId.toString()
  );

  return {
    task,
    project,
    wsRole: wsMember ? wsMember.role : null,
    projectRole: projectMember ? projectMember.role : null,
    error: null,
  };
};

// Comment read visibility: project managers/contributors always qualify; a
// workspace admin/owner qualifies without a project role. Everyone else
// (e.g. plain workspace member not in the project) cannot view comments.
const canViewComments = (projectRole, wsRole) =>
  ["manager", "contributor"].includes(projectRole) ||
  ["admin", "owner"].includes(wsRole);

export { resolveTaskMember, resolveTaskAccess, canViewComments };
