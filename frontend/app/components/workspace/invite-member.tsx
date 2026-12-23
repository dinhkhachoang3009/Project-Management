import type { z } from "zod";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { inviteMemberSchema } from "@/lib/schema";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEffect, useState } from "react";
import { Form, FormControl, FormField, FormItem, FormLabel } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Check, Copy, Mail } from "lucide-react";
import { Label } from "@/components/ui/label";
import { useInviteMemberMutation, useGenerateInviteLinkMutation } from "@/hooks/use-workspace";
import { toast } from "sonner";
import { useId } from "react";

interface InviteMemberDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
}
export type InviteMemberFormData = z.infer<typeof inviteMemberSchema>;

const ROLES = ["admin", "member"] as const;

export const InviteMemberDialog = ({
  isOpen,
  onOpenChange,
  workspaceId,
}: InviteMemberDialogProps) => {
  const [inviteTab, setInviteTab] = useState("email");
  const [linkCopied, setLinkCopied] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const roleGroupId = useId();

  const form = useForm<InviteMemberFormData>({
    resolver: zodResolver(inviteMemberSchema),
    defaultValues: {
      email: "",
      role: "member",
    },
  });

  const { mutate, isPending } = useInviteMemberMutation();
  const {
    mutate: generateInviteLink,
    isPending: isGeneratingLink,
  } = useGenerateInviteLinkMutation();

  // fresh link state when the dialog is bound to a different workspace
  useEffect(() => {
    setInviteLink(null);
  }, [workspaceId]);

  // generate the token-gated link when the Share Link tab is first viewed.
  // The backend reuses the active link until it expires, so an admin can
  // re-open the dialog anywhere without silently revoking a shared link.
  // The backend invite-link schema is strict: no role field — link joiners
  // are always members (Permission Model v2 Phase 2).
  useEffect(() => {
    if (inviteTab === "link" && isOpen && !inviteLink && workspaceId) {
      generateInviteLink(
        { workspaceId },
        {
          onSuccess: (res: any) => setInviteLink(res.link),
          onError: (error: any) => {
            toast.error(
              error?.response?.data?.message ??
                "Failed to create invite link",
            );
            setInviteTab("email");
          },
        },
      );
    }
    // deps intentionally limited: regenerate only when the tab/dialog opens
    // for a fresh workspace (see comment above)
  }, [inviteTab, isOpen, inviteLink, workspaceId]);

  const handleRegenerateLink = () => {
    if (!workspaceId) return;

    generateInviteLink(
      { workspaceId, regenerate: true },
      {
        onSuccess: (res: any) => {
          setInviteLink(res.link);
          toast.info(
            "New link generated — the previous link no longer works."
          );
        },
        onError: (error: any) => {
          toast.error(
            error?.response?.data?.message ?? "Failed to create invite link",
          );
        },
      },
    );
  };

  const onSubmit = async (data: InviteMemberFormData) => {
    if (!workspaceId) return;

    mutate(
      {
        workspaceId,
        ...data,
      },
      {
        onSuccess: () => {
          toast.success("Invite sent successfully");
          form.reset();
          setInviteTab("email");
          onOpenChange(false);
        },
        onError: (error: any) => {
          toast.error(error.response.data.message);
          console.log(error);
        },
      }
    );
  };

  const handleCopyInviteLink = async () => {
    if (!inviteLink) return;

    await navigator.clipboard.writeText(inviteLink);
    setLinkCopied(true);

    setTimeout(() => {
      setLinkCopied(false);
    }, 3000);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite to Workspace</DialogTitle>
        </DialogHeader>

        <Tabs
          defaultValue="email"
          value={inviteTab}
          onValueChange={setInviteTab}
        >
          <TabsList>
            <TabsTrigger value="email" disabled={isPending}>
              Send Email
            </TabsTrigger>
            <TabsTrigger value="link" disabled={isPending}>
              Share Link
            </TabsTrigger>
          </TabsList>

          <TabsContent value="email">
            <div className="grid gap-4">
              <div className="grid gap-2">
                <Form {...form}>
                  <form onSubmit={form.handleSubmit(onSubmit)}>
                    <div className="flex flex-col space-y-6 w-full">
                      <FormField
                        control={form.control}
                        name="email"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Email Address</FormLabel>
                            <FormControl>
                              <Input {...field} placeholder="Enter email" />
                            </FormControl>
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="role"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Select Role</FormLabel>
                            <FormControl>
                              <div className="flex gap-3 flex-wrap">
                                {ROLES.map((role) => (
                                  <label
                                    key={role}
                                    className="flex items-center cursor-pointer gap-2"
                                  >
                                    <input
                                      type="radio"
                                      name={`invite-role-${roleGroupId}`}
                                      value={role}
                                      className="peer sr-only"
                                      checked={field.value === role}
                                      onChange={() => field.onChange(role)}
                                    />
                                    <span
                                      className={cn(
                                        "w-7 h-7 rounded-full  border-2 border-blue-300 flex items-center justify-center transition-all duration-300 hover:shadow-lg bg-blue-600 dark:bg-blue-500 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2",
                                        field.value === role &&
                                          "ring-2 ring-blue-500 ring-offset-2 "
                                      )}
                                    >
                                      {field.value === role && (
                                        <span className="w-3 h-3 rounded-full bg-white" />
                                      )}
                                    </span>
                                    <span className="capitalize">{role}</span>
                                  </label>
                                ))}
                              </div>
                            </FormControl>
                          </FormItem>
                        )}
                      />
                    </div>

                    <Button
                      className="mt-6 w-full"
                      size={"lg"}
                      disabled={isPending}
                    >
                      <Mail className="w-4 h-4 mr-2" />
                      Send
                    </Button>
                  </form>
                </Form>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="link">
            <div className="grid gap-4">
              <div className="grid gap-2">
                <Label>Share this link to invite people</Label>
                <div className="flex items-center space-x-2">
                  <Input
                    readOnly
                    value={inviteLink ?? "Generating link..."}
                  />
                  <Button
                    onClick={handleCopyInviteLink}
                    disabled={isGeneratingLink || !inviteLink}
                  >
                    {linkCopied ? (
                      <>
                        <Check className="mr-2 h-4 w-4" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="mr-2 h-4 w-4" />
                        Copy
                      </>
                    )}
                  </Button>
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                Link is valid for 7 days and can be reused until it expires.
                Regenerate only if you want to expire the current link.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={handleRegenerateLink}
                disabled={isGeneratingLink || !inviteLink}
              >
                Regenerate link
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};
