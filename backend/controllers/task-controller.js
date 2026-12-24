import Project from "../models/project.js";
import Task from "../models/task.js";
import User from "../models/user.js";
import Workspace from "../models/workspace.js";
import ActivityLog from "../models/activity.js";
import { recordActivity } from "../libs/index.js";
import { createNotifications } from "../libs/notify.js";
import { resolveTaskAccess, resolveTaskMember } from "../libs/permissions.js";

// B3b (D4): assignees must be existing users who are members of the task's
// project — manager or contributor. Invalid ids → 400 before any mutation.
const validateTaskAssignees = async (assignees, project) => {
  const ids = [...new Set(assignees.map((a) => a?.toString()).filter(Boolean))];
  if (ids.length === 0) return { error: null, status: null };

  const existing = await User.find({ _id: { $in: ids } }, "_id");
  const existingIds = new Set(existing.map((u) => u._id.toString()));
  const memberIds = new Set(project.members.map((m) => m.user.toString()));

  for (const id of ids) {
    if (!existingIds.has(id) || !memberIds.has(id)) {
      return {
        error: "Assignees must be members of this project",
        status: 400,
      };
    }
  }

  return { error: null };
};

const checkTaskPermission = async (taskId, userId, allowedRoles) => {
  const { task, project, error, status } = await resolveTaskMember(
    taskId,
    userId
  );
  if (error) return { error, status };

  const userRole = project.members.find(
    (member) => member.user.toString() === userId.toString()
  )?.role;

  if (allowedRoles && !allowedRoles.includes(userRole)) {
    return {
      error: "You do not have permission to perform this action",
      status: 403,
    };
  }

  return { task, project, role: userRole, error: null };
};

const createTask = async (req, res) => {
  try {
    const { projectId } = req.params;
    const { title, description, status, priority, dueDate, assignees } = req.body;

    const project = await Project.findById(projectId);

    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }

    const userRole = project.members.find(
      (member) => member.user.toString() === req.user._id.toString()
    )?.role;

    if (!userRole) {
      return res.status(403).json({
        message: "You are not a member of this project",
      });
    }

    // Batch 3 Task A: only managers may pick assignees at creation — any
    // other creator gets their requested list stripped down to just
    // themselves (creator auto-add now applies to managers only).
    let taskAssignees =
      userRole === "manager" ? assignees || [] : [req.user._id];
    if (userRole === "manager") {
      const currentUserId = req.user._id.toString();
      const isCurrentUserInAssignees = taskAssignees.some(
        (id) => id === currentUserId || (id && id.toString() === currentUserId)
      );
      if (!isCurrentUserInAssignees) {
        taskAssignees.push(req.user._id);
      }
    }

    const { error: assigneeError, status: assigneeStatus } =
      await validateTaskAssignees(taskAssignees, project);
    if (assigneeError) {
      return res
        .status(assigneeStatus)
        .json({ message: assigneeError });
    }

    const newTask = await Task.create({
      title,
      description,
      status: status || "To Do",
      priority: priority || "Medium",
      dueDate,
      project: projectId,
      assignees: taskAssignees,
      createdBy: req.user._id,
    });

    await Project.findByIdAndUpdate(projectId, {
      $push: { tasks: newTask._id },
    });

    recordActivity(
      req.user._id,
      "created_task",
      "Task",
      newTask._id,
      { title }
    );

    // Batch 3 Task E: task_assigned fires for every fresh assignee — the
    // helper dedupes and skips the actor, so a manager creating for themself
    // gets no row, and a contributor's stripped [self] list resolves to zero.
    await createNotifications({
      recipients: newTask.assignees,
      actorId: req.user._id,
      type: "task_assigned",
      refs: {
        task: newTask._id,
        project: newTask.project,
        workspace: project.workspace,
      },
      data: { taskTitle: newTask.title },
    });

    res.status(201).json(newTask);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const getProjectTasks = async (req, res) => {
  try {
    const { projectId } = req.params;

    const project = await Project.findById(projectId).populate(
      "members.user",
      "name email profilePicture"
    );

    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }

    // Fix wave C1: the project board read is gated on workspace membership
    // (same pattern as getProjectDetails) — every ws member of any role can
    // read; only non-ws users are 403'd. Project membership no longer gates
    // the read.
    const workspace = await Workspace.findById(project.workspace, "members");

    const isWsMember = workspace?.members.some(
      (member) => member.user.toString() === req.user._id.toString()
    );

    if (!isWsMember) {
      return res.status(403).json({
        message: "You are not a member of this workspace",
      });
    }

    const tasks = await Task.find({
      project: projectId,
      isArchived: false,
    })
      .populate("assignees", "name profilePicture")
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json({ project, tasks });
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const getTaskById = async (req, res) => {
  try {
    const { taskId } = req.params;

    // D1: task detail is readable by ANY workspace member — project
    // membership no longer gates the read
    const { task, project, wsRole, error, status } = await resolveTaskAccess(
      taskId,
      req.user._id
    );
    if (error) return res.status(status).json({ message: error });

    if (!wsRole) {
      return res.status(403).json({
        message: "You are not a member of this workspace",
      });
    }

    await Task.populate(task, [
      { path: "assignees", select: "name email profilePicture" },
      { path: "watchers", select: "name email profilePicture" },
      { path: "createdBy", select: "name email profilePicture" },
    ]);
    await Project.populate(project, {
      path: "members.user",
      select: "name email profilePicture",
    });

    res.status(200).json({ task, project });
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const updateTaskTitle = async (req, res) => {
  try {
    const { taskId } = req.params;
    const { title } = req.body;

    const { task, error, status } = await checkTaskPermission(
      taskId,
      req.user._id,
      ["manager", "contributor"]
    );
    if (error) return res.status(status).json({ message: error });

    task.title = title;
    await task.save();

    recordActivity(
      req.user._id,
      "updated_task",
      "Task",
      task._id,
      { field: "title", title }
    );

    res.status(200).json(task);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const updateTaskDescription = async (req, res) => {
  try {
    const { taskId } = req.params;
    const { description } = req.body;

    const { task, error, status } = await checkTaskPermission(
      taskId,
      req.user._id,
      ["manager", "contributor"]
    );
    if (error) return res.status(status).json({ message: error });

    task.description = description;
    await task.save();

    recordActivity(
      req.user._id,
      "updated_task",
      "Task",
      task._id,
      { field: "description" }
    );

    res.status(200).json(task);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const updateTaskStatus = async (req, res) => {
  try {
    const { taskId } = req.params;
    const { status } = req.body;

    // Batch 3 Task A: status changes are manager-only, or contributor IF
    // assignee. Other task edits (title/description/priority) keep the v2
    // contributor-write rule — only this and assignees were tightened.
    const { task, role, error, status: statusCode } = await checkTaskPermission(
      taskId,
      req.user._id
    );
    if (error) return res.status(statusCode).json({ message: error });

    const isAssignee = task.assignees.some(
      (a) => a.toString() === req.user._id.toString()
    );
    const canChangeStatus =
      role === "manager" || (role === "contributor" && isAssignee);
    if (!canChangeStatus) {
      return res
        .status(403)
        .json({ message: "You do not have permission to perform this action" });
    }

    task.status = status;
    await task.save();

    const action = status === "Done" ? "completed_task" : "updated_task";
    recordActivity(
      req.user._id,
      action,
      "Task",
      task._id,
      { field: "status", status }
    );

    res.status(200).json(task);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const updateTaskPriority = async (req, res) => {
  try {
    const { taskId } = req.params;
    const { priority } = req.body;

    const { task, error, status } = await checkTaskPermission(
      taskId,
      req.user._id,
      ["manager", "contributor"]
    );
    if (error) return res.status(status).json({ message: error });

    task.priority = priority;
    await task.save();

    recordActivity(
      req.user._id,
      "updated_task",
      "Task",
      task._id,
      { field: "priority", priority }
    );

    res.status(200).json(task);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const updateTaskAssignees = async (req, res) => {
  try {
    const { taskId } = req.params;
    const { assignees } = req.body;

    // Batch 3 Task A: assignee-list edits are manager-only.
    const { task, project, error, status } = await checkTaskPermission(
      taskId,
      req.user._id,
      ["manager"]
    );
    if (error) return res.status(status).json({ message: error });

    const { error: assigneeError, status: assigneeStatus } =
      await validateTaskAssignees(assignees || [], project);
    if (assigneeError) {
      return res.status(assigneeStatus).json({ message: assigneeError });
    }

    // Batch 3 Task E: diff BEFORE the save overwrites task.assignees —
    // only freshly added users are notified, removals stay silent.
    const previousIds = new Set(task.assignees.map((a) => a.toString()));
    const addedIds = [
      ...new Set(
        (assignees ?? [])
          .map((a) => a?.toString())
          .filter((id) => id && !previousIds.has(id))
      ),
    ];

    task.assignees = assignees;
    await task.save();

    recordActivity(
      req.user._id,
      "updated_task",
      "Task",
      task._id,
      { field: "assignees" }
    );

    if (addedIds.length > 0) {
      await createNotifications({
        recipients: addedIds,
        actorId: req.user._id,
        type: "task_assigned",
        refs: {
          task: task._id,
          project: task.project,
          workspace: project.workspace,
        },
        data: { taskTitle: task.title },
      });
    }

    res.status(200).json(task);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const watchTask = async (req, res) => {
  try {
    const { taskId } = req.params;

    const { task, error, status } = await checkTaskPermission(
      taskId,
      req.user._id
    );
    if (error) return res.status(status).json({ message: error });

    const isWatching = task.watchers.some(
      (w) => w.toString() === req.user._id.toString()
    );

    if (isWatching) {
      task.watchers = task.watchers.filter(
        (w) => w.toString() !== req.user._id.toString()
      );
    } else {
      task.watchers.push(req.user._id);
    }

    await task.save();

    res.status(200).json({ message: isWatching ? "Unwatched" : "Watching" });
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const achieveTask = async (req, res) => {
  try {
    const { taskId } = req.params;

    const { task, error, status } = await checkTaskPermission(
      taskId,
      req.user._id,
      ["manager", "contributor"]
    );
    if (error) return res.status(status).json({ message: error });

    task.isArchived = !task.isArchived;
    await task.save();

    recordActivity(
      req.user._id,
      "updated_task",
      "Task",
      task._id,
      { field: "isArchived", isArchived: task.isArchived }
    );

    res.status(200).json({
      message: task.isArchived ? "Task archived" : "Task unarchived",
      task,
    });
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const getMyTasks = async (req, res) => {
  try {
    const tasks = await Task.find({
      assignees: req.user._id,
    })
      .populate("project", "title workspace")
      .populate("assignees", "name profilePicture")
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json(tasks);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const addSubTask = async (req, res) => {
  try {
    const { taskId } = req.params;
    const { title } = req.body;

    const { task, error, status } = await checkTaskPermission(
      taskId,
      req.user._id,
      ["manager", "contributor"]
    );
    if (error) return res.status(status).json({ message: error });

    const subtask = { title, completed: false };
    task.subtasks.push(subtask);
    await task.save();

    const addedSubtask = task.subtasks[task.subtasks.length - 1];

    recordActivity(
      req.user._id,
      "created_subtask",
      "Task",
      task._id,
      { subtaskId: addedSubtask._id, title }
    );

    res.status(201).json(addedSubtask);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const updateSubTask = async (req, res) => {
  try {
    const { taskId, subTaskId } = req.params;
    const { completed } = req.body;

    const { task, error, status } = await checkTaskPermission(
      taskId,
      req.user._id,
      ["manager", "contributor"]
    );
    if (error) return res.status(status).json({ message: error });

    const subtask = task.subtasks.id(subTaskId);
    if (!subtask) return res.status(404).json({ message: "Subtask not found" });

    subtask.completed = completed;
    await task.save();

    const action = completed ? "updated_subtask" : "updated_subtask";
    recordActivity(
      req.user._id,
      action,
      "Task",
      task._id,
      { subtaskId: subTaskId, completed }
    );

    res.status(200).json(subtask);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

const getActivityByResourceId = async (req, res) => {
  try {
    const { resourceId } = req.params;

    // D1: activity is readable by ANY workspace member
    const { wsRole, error, status } = await resolveTaskAccess(
      resourceId,
      req.user._id
    );
    if (error) return res.status(status).json({ message: error });

    if (!wsRole) {
      return res.status(403).json({
        message: "You are not a member of this workspace",
      });
    }

    const activities = await ActivityLog.find({ resourceId })
      .populate("user", "name email profilePicture")
      .sort({ createdAt: -1 });

    res.status(200).json(activities);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
};

export {
  createTask,
  getProjectTasks,
  getTaskById,
  updateTaskTitle,
  updateTaskDescription,
  updateTaskStatus,
  updateTaskPriority,
  updateTaskAssignees,
  watchTask,
  achieveTask,
  getMyTasks,
  addSubTask,
  updateSubTask,
  getActivityByResourceId,
};
