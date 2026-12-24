import { useAuth } from "@/provider/auth-context";
import type { Task, Workspace } from "@/types";
import { Button } from "@/components/ui/button";
import { Bell, ChevronDown, PlusCircle } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  useUnreadCount,
} from "@/hooks/use-notification";
import type { NotificationItem } from "@/hooks/use-notification";
import { buildTaskDetailUrl } from "@/lib/task-url";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuItem,
  DropdownMenuGroup,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Link, useLoaderData, useLocation, useNavigate } from "react-router";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { WorkspaceAvatar } from "../workspace/workspace-avatar";

// Bell popover helpers (Batch 3 Task F): the label map consumes exactly the
// data keys Task E pinned on the backend triggers.
const notificationLabel = (notification: NotificationItem): string => {
  switch (notification.type) {
    case "task_assigned":
      return "assigned you a task";
    case "join_request_approved":
      return "approved your join request";
    case "join_request_rejected":
      return "rejected your join request";
    case "join_request_created":
      return `requested to join ${notification.data?.projectName ?? "a project"}`;
    case "workspace_invited":
      return `invited you to ${notification.data?.workspaceName ?? "a workspace"}`;
    default:
      return "sent you a notification";
  }
};

// Click-through target per type: task_assigned reuses buildTaskDetailUrl
// (returns null when a ref is missing, matching its non-link contract);
// join_request_* goes to the project page; workspace_invited opens the
// workspaces dashboard. Notifications carry raw ObjectId strings, so the
// synthetic task shape mirrors what getMyTasks populates.
const notificationTarget = (notification: NotificationItem): string | null => {
  switch (notification.type) {
    case "task_assigned":
      return buildTaskDetailUrl({
        _id: notification.task ?? "",
        project: {
          _id: notification.project ?? "",
          workspace: notification.workspace ?? "",
        },
      } as unknown as Pick<Task, "_id" | "project">);
    case "join_request_created":
    case "join_request_approved":
    case "join_request_rejected":
      if (!notification.project || !notification.workspace) return null;
      return `/workspaces/${notification.workspace}/projects/${notification.project}`;
    case "workspace_invited":
      return "/workspaces";
    default:
      return null;
  }
};

interface HeaderProps {
  onWorkspaceSelected: (workspace: Workspace) => void;
  selectedWorkspace: Workspace | null;
  onCreateWorkspace: () => void;
}

export const Header = ({
  onWorkspaceSelected,
  selectedWorkspace,
  onCreateWorkspace,
}: HeaderProps) => {
  const navigate = useNavigate();

  const { user, logout } = useAuth();
  const loaderData = useLoaderData() as { workspaces: Workspace[] } | undefined;
  const workspaces = loaderData?.workspaces || [];
  const isOnWorkspacePage = useLocation().pathname.includes("/workspace");

  // Notification bell (Batch 3 Task F): no polling — refetch-on-focus plus
  // mutation invalidation keep the feed and the badge fresh.
  const { data: notifications = [] } = useNotifications();
  const { data: unreadCountData } = useUnreadCount();
  const { mutate: markNotificationRead } = useMarkNotificationRead();
  const { mutate: markAllNotificationsRead } = useMarkAllNotificationsRead();
  const unreadCount = unreadCountData?.count ?? 0;

  const handleNotificationClick = (notification: NotificationItem) => {
    // already-read rows only navigate; unread rows flip isRead first
    if (!notification.isRead) {
      markNotificationRead(notification._id);
    }
    const target = notificationTarget(notification);
    if (target) {
      navigate(target);
    }
  };

  const handleOnClick = (workspace: Workspace) => {
    onWorkspaceSelected(workspace);
    const location = window.location;

    if (isOnWorkspacePage) {
      navigate(`/workspaces/${workspace._id}`);
    } else {
      const basePath = location.pathname;

      navigate(`${basePath}?workspaceId=${workspace._id}`);
    }
  };

  return (
    <div className="bg-background border-b">
      <div className="flex h-14 items-center justify-between px-4 sm:px-6 lg:px-8 py-4">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant={"outline"}>
              {selectedWorkspace ? (
                <>
                  {selectedWorkspace.color && (
                    <WorkspaceAvatar
                      color={selectedWorkspace.color}
                      name={selectedWorkspace.name}
                    />
                  )}
                  <span className="font-medium max-w-48 truncate inline-block">
                    {selectedWorkspace?.name}
                  </span>
                </>
              ) : (
                <span className="font-medium">Select Workspace</span>
              )}
            </Button>
          </DropdownMenuTrigger>

          <DropdownMenuContent>
            <DropdownMenuLabel>Workspace</DropdownMenuLabel>
            <DropdownMenuSeparator />

            <DropdownMenuGroup>
              {workspaces.map((ws) => (
                <DropdownMenuItem
                  key={ws._id}
                  onClick={() => handleOnClick(ws)}
                >
                  {ws.color && (
                    <WorkspaceAvatar color={ws.color} name={ws.name} />
                  )}
                  <span className="ml-2">{ws.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>

            <DropdownMenuGroup>
              <DropdownMenuItem onClick={onCreateWorkspace}>
                <PlusCircle className="w-4 h-4 mr-2" />
                Create Workspace
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="flex items-center gap-2">
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="relative"
                aria-label={
                  unreadCount > 0
                    ? `Notifications (${unreadCount} unread)`
                    : "Notifications"
                }
              >
                <Bell />
                {unreadCount > 0 && (
                  <span
                    data-testid="notification-badge"
                    className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold text-white"
                  >
                    {unreadCount}
                  </span>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-0">
              <div className="flex items-center justify-between border-b px-3 py-2">
                <p className="text-sm font-medium">Notifications</p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => markAllNotificationsRead()}
                >
                  Mark all read
                </Button>
              </div>
              <div className="max-h-80 overflow-y-auto">
                {notifications.length === 0 ? (
                  <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                    No notifications
                  </p>
                ) : (
                  notifications.map((notification) => (
                    <button
                      key={notification._id}
                      data-testid="notification-item"
                      data-unread={notification.isRead ? undefined : "true"}
                      onClick={() => handleNotificationClick(notification)}
                      className={cn(
                        "w-full border-b px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-accent",
                        !notification.isRead && "bg-muted/60 font-semibold"
                      )}
                    >
                      <p className="text-sm">
                        {notification.actor?.name ?? "Someone"}{" "}
                        {notificationLabel(notification)}
                      </p>
                      {notification.type === "task_assigned" &&
                        notification.data?.taskTitle && (
                          <p className="text-xs text-muted-foreground truncate">
                            {notification.data.taskTitle}
                          </p>
                        )}
                      <p className="text-xs text-muted-foreground">
                        {formatDistanceToNow(
                          new Date(notification.createdAt),
                          { addSuffix: true }
                        )}
                      </p>
                    </button>
                  ))
                )}
              </div>
            </PopoverContent>
          </Popover>

          <DropdownMenu>
            <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <button
                  className="rounded-full border h-9 min-w-9 flex items-center justify-center gap-1.5 px-2"
                  aria-label="Account menu"
                >
                  <Avatar className="w-8 h-8">
                    <AvatarImage src={user?.profilePicture} alt={user?.name} />
                    <AvatarFallback className="bg-primary text-primary-foreground">
                      {user?.name?.charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden sm:inline text-sm font-medium max-w-32 truncate">
                    {user?.name}
                  </span>
                  <ChevronDown className="hidden sm:inline size-4 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{user?.name}</TooltipContent>
          </Tooltip>

            <DropdownMenuContent align="end">
              <DropdownMenuLabel className="font-normal">
                <div className="text-sm font-medium">{user?.name}</div>
                <div className="text-xs text-muted-foreground truncate max-w-48">
                  {user?.email}
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/user/profile">Profile</Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={logout}>Log Out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  );
};
