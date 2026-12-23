// D2 (decided 2026-10-21): mirrors the backend gate in
// project-controller.js resolveProjectLifecycleRole — the project manager
// OR the workspace owner/admin can manage (edit/delete) a project; an
// owner/admin does not need to be a project member.
export const canManageProject = (
  projectRole: string | null | undefined,
  workspaceRole: string | null | undefined
): boolean => {
  if (projectRole === "manager") return true;
  return workspaceRole === "owner" || workspaceRole === "admin";
};

// Permission Model v2 (Task 5): mirrors the backend comment read gate in
// libs/permissions.js canViewComments — a project manager/contributor can
// always view comments; a workspace admin/owner can view them even without a
// project role. Everyone else (e.g. a plain workspace member not in the
// project) gets 403 from the backend, so the FE must not render the section.
export const canViewComments = (
  projectRole: string | null | undefined,
  workspaceRole: string | null | undefined
): boolean =>
  ["manager", "contributor"].includes(projectRole ?? "") ||
  ["admin", "owner"].includes(workspaceRole ?? "");

// Permission Model v2 Phase 2 (R2): mirrors the backend gate that allows only
// workspace owners/admins to create projects — a plain member must not even
// see the Create Project trigger in the UI.
export const canManageWorkspace = (
  workspaceRole: string | null | undefined
): boolean => workspaceRole === "owner" || workspaceRole === "admin";

interface ProjectLike {
  members?: { user: string | { _id: string }; role: string }[];
}

const getUserIdFromMember = (user: string | { _id: string }): string =>
  typeof user === "string" ? user : user._id;

// D2 delete listing (Settings): the projects a user may delete — every
// project when they are a workspace owner/admin, else only the ones they
// manage. Mirrors the backend deleteProject gate.
export const getManageableProjects = <P extends ProjectLike>(
  projects: P[],
  userId: string | undefined,
  workspaceRole: string | null | undefined
): P[] =>
  projects.filter((project) => {
    const memberRole = project.members?.find(
      (m) => getUserIdFromMember(m.user) === userId?.toString()
    )?.role;
    return canManageProject(memberRole, workspaceRole);
  });
