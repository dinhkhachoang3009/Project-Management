import { fetchData, postData, updateData } from "@/lib/fetch-util";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export const useRequestJoinProjectMutation = (projectId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      // no body fields — the target project goes in the URL
      postData(`/projects/${projectId}/join-request`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["project", projectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["join-request-status", projectId],
      });
    },
  });
};

export const useGetJoinRequestsQuery = (
  projectId: string,
  enabled: boolean
) => {
  return useQuery({
    queryKey: ["join-requests", projectId],
    queryFn: async () => fetchData(`/projects/${projectId}/join-requests`),
    enabled,
  });
};

export const useMyJoinRequestStatusQuery = (projectId: string) => {
  return useQuery({
    queryKey: ["join-request-status", projectId],
    queryFn: async () => fetchData(`/projects/${projectId}/join-request/status`),
  });
};

export const useResolveJoinRequestMutation = (projectId: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      requestId: string;
      action: "accept" | "reject";
    }) =>
      // body-only fields: requestId goes in the URL
      updateData(`/projects/join-requests/${input.requestId}`, {
        action: input.action,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["project", projectId],
      });
      // the project-details page consumes ["project-tasks", projectId]
      // (use-task.ts); ["project"] has no consumers — without this
      // invalidation a just-accepted member is dropped on the next edit-save.
      queryClient.invalidateQueries({
        queryKey: ["project-tasks", projectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["join-requests", projectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["join-request-status", projectId],
      });
    },
  });
};
