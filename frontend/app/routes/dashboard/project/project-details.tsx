import { BackButton } from "@/components/back-button";
import { Loader } from "@/components/loader";
import { EditProjectDialog } from "@/components/project/edit-project-dialog";
import { JoinRequestsDialog } from "@/components/project/join-requests-dialog";
import { CreateTaskDialog } from "@/components/task/create-task-dialog";
import { TaskCard } from "@/components/task/task-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useProjectTasksQuery } from "@/hooks/use-task";
import {
  useGetJoinRequestsQuery,
  useMyJoinRequestStatusQuery,
  useRequestJoinProjectMutation,
} from "@/hooks/use-join-request";
import { useUserProjectRole, useUserWorkspaceRole } from "@/hooks/use-project";
import { useGetWorkspaceDetailsQuery } from "@/hooks/use-workspace";
import { canManageProject } from "@/lib/permissions";
import { getProjectProgress } from "@/lib";
import { NoDataFound } from "@/components/no-data-found";
import type { Project, Task, TaskStatus, Workspace } from "@/types";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import { toast } from "sonner";

const ProjectDetails = () => {
  const { projectId, workspaceId } = useParams<{
    projectId: string;
    workspaceId: string;
  }>();

  const [isCreateTask, setIsCreateTask] = useState(false);
  const [isEditProject, setIsEditProject] = useState(false);
  const [isJoinRequestsOpen, setIsJoinRequestsOpen] = useState(false);
  const [taskFilter, setTaskFilter] = useState<TaskStatus | "All">("All");

  const { data, isLoading } = useProjectTasksQuery(projectId!) as {
    data: {
      tasks: Task[];
      project: Project;
    };
    isLoading: boolean;
  };

  const userProjectRole = useUserProjectRole(data?.project);
  const canCreateTask =
    userProjectRole === "manager" || userProjectRole === "contributor";

  // C3 (D2): edit gating = project manager OR workspace owner/admin.
  // Same details query the edit dialog uses — shared cache, one fetch.
  const { data: workspaceDetails } = useGetWorkspaceDetailsQuery(
    workspaceId || ""
  ) as { data?: Workspace | null };
  const workspaceRole = useUserWorkspaceRole(workspaceDetails);
  const canManage = canManageProject(userProjectRole, workspaceRole);

  // Permission Model v2 Phase 3 (Task 14): request-to-join.
  // Approvers (project manager or ws admin/owner) see the pending queue.
  const { data: joinRequestsData } = useGetJoinRequestsQuery(
    projectId!,
    canManage
  ) as { data?: { requests?: unknown[]; count?: number } };
  const pendingRequestCount = joinRequestsData?.count ?? 0;

  // Joiners: a workspace member who is not (yet) a project member.
  // Narrower than R6 on purpose: ws admins/owners approve via Edit-dialog self-service, so no join button for them.
  // The button gates on ACTUAL membership (isJoiner), NOT on the join-request status: a member accepted
  // via request and later removed via the Edit dialog keeps an old "approved" request record forever,
  // and the backend accepts a fresh request from them (only a PENDING request blocks). Such users must
  // see the rejoin affordance, so an "approved" status no longer hides the button — a pending request
  // disables it as "Requested" instead.
  // Accepted trade-off: a just-accepted user may briefly see the button until the project query
  // refetches; a click in that window gets the backend 400 "already a member" toast — harmless,
  // self-correcting.
  const isJoiner = workspaceRole === "member" && userProjectRole === null;
  const { data: myRequestData } = useMyJoinRequestStatusQuery(projectId!) as {
    data?: { status?: "none" | "pending" | "approved" | "rejected" };
  };
  const myRequestStatus = myRequestData?.status ?? "none";
  const { mutate: requestJoin, isPending: isRequestingJoin } =
    useRequestJoinProjectMutation(projectId!);

  const handleRequestJoin = () => {
    requestJoin(undefined, {
      onSuccess: () => {
        toast.success("Join request sent — waiting for approval");
      },
      onError: (error: any) => {
        toast.error(
          error?.response?.data?.message || "Failed to send join request"
        );
      },
    });
  };

  if (isLoading) {
    return (
      <div>
        <Loader />
      </div>
    );
  }

  if (!data) {
    return (
      <NoDataFound
        title="Project not found"
        description="The project may have been deleted, or you may not have access."
      />
    );
  }

  const { project, tasks } = data;
  const projectProgress = getProjectProgress(tasks);

  const filteredTasks =
    taskFilter === "All" ? tasks : tasks.filter((t) => t.status === taskFilter);

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <BackButton />
          <div className="flex items-center gap-3">
            <h1 className="text-xl md:text-2xl font-bold">{project.title}</h1>
          </div>
          {project.description && (
            <p className="text-sm text-muted-foreground">{project.description}</p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex items-center gap-2 min-w-32">
            <div className="text-sm text-muted-foreground">Progress:</div>
            <div className="flex-1">
              <Progress value={projectProgress} className="h-2" />
            </div>
            <span className="text-sm text-muted-foreground">
              {projectProgress}%
            </span>
          </div>

          {canCreateTask && (
            <Button onClick={() => setIsCreateTask(true)}>Add Task</Button>
          )}

          {canManage && (
            <Button
              variant="outline"
              onClick={() => setIsEditProject(true)}
              aria-label="Edit project"
            >
              <Pencil className="size-4 mr-2" />
              Edit
            </Button>
          )}

          {canManage && (
            <Button
              variant="outline"
              className="relative"
              onClick={() => setIsJoinRequestsOpen(true)}
              aria-label={
                pendingRequestCount > 0
                  ? `Requests (${pendingRequestCount} pending)`
                  : "Requests"
              }
            >
              Requests
              {pendingRequestCount > 0 && (
                <span
                  data-testid="requests-dot"
                  aria-hidden="true"
                  className="absolute -top-1 -right-1 size-2.5 rounded-full bg-red-500"
                />
              )}
            </Button>
          )}

          {isJoiner && (
            <>
              <Button
                variant="outline"
                onClick={handleRequestJoin}
                disabled={myRequestStatus === "pending" || isRequestingJoin}
              >
                {myRequestStatus === "pending" ? "Requested" : "Request to join"}
              </Button>
              {myRequestStatus === "rejected" && (
                <p className="text-xs text-muted-foreground self-center">
                  Your previous request was declined
                </p>
              )}
            </>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between">
        <Tabs defaultValue="all" className="w-full">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <TabsList>
              <TabsTrigger value="all" onClick={() => setTaskFilter("All")}>
                All Tasks
              </TabsTrigger>
              <TabsTrigger value="todo" onClick={() => setTaskFilter("To Do")}>
                To Do
              </TabsTrigger>
              <TabsTrigger
                value="in-progress"
                onClick={() => setTaskFilter("In Progress")}
              >
                In Progress
              </TabsTrigger>
              <TabsTrigger value="done" onClick={() => setTaskFilter("Done")}>
                Done
              </TabsTrigger>
            </TabsList>

            <div className="flex items-center text-sm gap-2">
              <span className="text-muted-foreground">Status:</span>
              <Badge variant="outline" className="bg-background">
                {tasks.filter((task) => task.status === "To Do").length} To Do
              </Badge>
              <Badge variant="outline" className="bg-background">
                {tasks.filter((task) => task.status === "In Progress").length}{" "}
                In Progress
              </Badge>
              <Badge variant="outline" className="bg-background">
                {tasks.filter((task) => task.status === "Done").length} Done
              </Badge>
            </div>
          </div>

          <TabsContent value="all" className="m-0">
            {/* Batch 3 Task A mirror: status buttons are gated per-task
                (manager, or contributor-assignee) — pass the viewer's project
                role down so each card can combine it with its own assignees. */}
            <TaskBoard
              tasks={filteredTasks}
              readOnly={!canCreateTask}
              projectRole={userProjectRole}
            />
          </TabsContent>
          <TabsContent value="todo" className="m-0">
            <TaskColumn
              title="To Do"
              tasks={filteredTasks}
              readOnly={!canCreateTask}
              projectRole={userProjectRole}
            />
          </TabsContent>
          <TabsContent value="in-progress" className="m-0">
            <TaskColumn
              title="In Progress"
              tasks={filteredTasks}
              readOnly={!canCreateTask}
              projectRole={userProjectRole}
            />
          </TabsContent>
          <TabsContent value="done" className="m-0">
            <TaskColumn
              title="Done"
              tasks={filteredTasks}
              readOnly={!canCreateTask}
              projectRole={userProjectRole}
            />
          </TabsContent>
        </Tabs>
      </div>

      <CreateTaskDialog
        open={isCreateTask}
        onOpenChange={setIsCreateTask}
        projectId={projectId!}
      />

      {data.project && workspaceId && (
        <EditProjectDialog
          project={data.project}
          workspaceId={workspaceId}
          isOpen={isEditProject}
          onOpenChange={setIsEditProject}
        />
      )}

      {canManage && (
        <JoinRequestsDialog
          projectId={projectId!}
          isOpen={isJoinRequestsOpen}
          onOpenChange={setIsJoinRequestsOpen}
        />
      )}
    </div>
  );
};

const TaskBoard = ({
  tasks,
  readOnly,
  projectRole,
}: {
  tasks: Task[];
  readOnly?: boolean;
  projectRole?: string | null;
}) => {
  const todoTasks = tasks.filter((t) => t.status === "To Do");
  const inProgressTasks = tasks.filter((t) => t.status === "In Progress");
  const doneTasks = tasks.filter((t) => t.status === "Done");

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <TaskColumn title="To Do" tasks={todoTasks} readOnly={readOnly} projectRole={projectRole} />
      <TaskColumn title="In Progress" tasks={inProgressTasks} readOnly={readOnly} projectRole={projectRole} />
      <TaskColumn title="Done" tasks={doneTasks} readOnly={readOnly} projectRole={projectRole} />
    </div>
  );
};

const TaskColumn = ({
  title,
  tasks,
  readOnly,
  projectRole,
}: {
  title: string;
  tasks: Task[];
  readOnly?: boolean;
  projectRole?: string | null;
}) => {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{title}</h3>
        <Badge variant="outline">{tasks.length}</Badge>
      </div>

      <div className="space-y-3">
        {tasks.length === 0 ? (
          <div className="text-center text-sm text-muted-foreground py-8">
            No tasks yet
          </div>
        ) : (
          tasks.map((task) => (
            <TaskCard
              key={task._id}
              task={task}
              readOnly={readOnly}
              projectRole={projectRole}
            />
          ))
        )}
      </div>
    </div>
  );
};

export default ProjectDetails;
