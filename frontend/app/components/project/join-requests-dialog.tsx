import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/loader";
import { useGetJoinRequestsQuery, useResolveJoinRequestMutation } from "@/hooks/use-join-request";
import { toast } from "sonner";

interface JoinRequest {
  _id: string;
  user: {
    name: string;
    email: string;
    profilePicture?: string;
  };
  status: string;
  createdAt: string;
}

interface JoinRequestsDialogProps {
  projectId: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}

const getInitials = (name: string): string =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

export const JoinRequestsDialog = ({
  projectId,
  isOpen,
  onOpenChange,
}: JoinRequestsDialogProps) => {
  // fetch only while the dialog is open
  const { data, isLoading } = useGetJoinRequestsQuery(projectId, isOpen) as {
    data?: { requests?: JoinRequest[]; count?: number };
    isLoading: boolean;
  };
  const { mutate, isPending } = useResolveJoinRequestMutation(projectId);

  const requests = data?.requests ?? [];

  const resolveRequest = (requestId: string, action: "accept" | "reject") => {
    mutate(
      { requestId, action },
      {
        onSuccess: () => {
          toast.success(
            action === "accept"
              ? "Join request accepted"
              : "Join request rejected"
          );
        },
        onError: (error: any) => {
          toast.error(
            error?.response?.data?.message || "Failed to resolve join request"
          );
        },
      }
    );
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Join Requests</DialogTitle>
        </DialogHeader>

        {isLoading ? (
          <Loader />
        ) : requests.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center">
            No pending requests
          </p>
        ) : (
          <ul className="max-h-[60vh] overflow-y-auto">
            {requests.map((request) => (
              <li
                key={request._id}
                data-testid="join-request-row"
                className="flex items-center gap-3 py-3 border-b last:border-b-0"
              >
                <Avatar className="size-9">
                  {request.user.profilePicture && (
                    <AvatarImage
                      src={request.user.profilePicture}
                      alt={request.user.name}
                    />
                  )}
                  <AvatarFallback>
                    {getInitials(request.user.name) || "?"}
                  </AvatarFallback>
                </Avatar>

                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">
                    {request.user.name}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    {request.user.email}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => resolveRequest(request._id, "accept")}
                    disabled={isPending}
                  >
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => resolveRequest(request._id, "reject")}
                    disabled={isPending}
                  >
                    Reject
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
};
