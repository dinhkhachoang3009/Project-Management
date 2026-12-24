import { fetchData, updateData } from "@/lib/fetch-util";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

// Matches the backend notification document (models/notification.js): actor
// is populated with "name profilePicture"; task/project/workspace stay as raw
// ObjectIds; data is the per-type payload (Task E).
export interface NotificationActor {
  _id: string;
  name: string;
  profilePicture?: string;
}

export type NotificationType =
  | "task_assigned"
  | "join_request_approved"
  | "join_request_rejected"
  | "join_request_created"
  | "workspace_invited";

export interface NotificationItem {
  _id: string;
  recipient: string;
  actor: NotificationActor | null;
  type: NotificationType;
  task?: string | null;
  project?: string | null;
  workspace?: string | null;
  data?: {
    taskTitle?: string;
    projectName?: string;
    workspaceName?: string;
  } | null;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
}

export const useNotifications = () => {
  return useQuery({
    queryKey: ["notifications"],
    queryFn: async () => fetchData<NotificationItem[]>("/notifications"),
  });
};

export const useUnreadCount = () => {
  return useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: async () => fetchData<{ count: number }>("/notifications/unread-count"),
  });
};

export const useMarkNotificationRead = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (notificationId: string) =>
      updateData<NotificationItem>(`/notifications/${notificationId}/read`, {}),
    onSuccess: () => {
      // the bell reads both the list and the badge count
      queryClient.invalidateQueries({
        queryKey: ["notifications"],
      });
      queryClient.invalidateQueries({
        queryKey: ["notifications", "unread-count"],
      });
    },
  });
};

export const useMarkAllNotificationsRead = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      updateData<{ message: string }>("/notifications/read-all", {}),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["notifications"],
      });
      queryClient.invalidateQueries({
        queryKey: ["notifications", "unread-count"],
      });
    },
  });
};
