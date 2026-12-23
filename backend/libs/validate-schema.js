import { z } from "zod";

const registerSchema = z.object({
  name: z.string().min(3, "Name is required"),
  email: z.string().email("Invalid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(72, "Password must be at most 72 characters long"),
});

const verifyEmailSchema = z.object({
  token: z.string().min(1, "Verification token is required"),
});

const emailSchema = z.object({
  email: z.string().email("Invalid email address"),
});

const resetPasswordSchema = z.object({
  token: z.string().min(1, "Token is required"),
  newPassword: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(72, "Password must be at most 72 characters long"),
  confirmPassword: z.string().min(1, "Confirm password is required"),
});

// Deliberately NO .max(72) on loginSchema: bcrypt truncates to 72 bytes, so an
// existing >72-char password still matches on login; bounding login would
// lock such a user out with a 400 instead of logging them in.
const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters long"),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(72, "Password must be at most 72 characters long"),
  confirmPassword: z.string().min(1, "Confirm password is required"),
});

const workspaceSchema = z.object({
  name: z.string().min(3, "Name must be at least 3 characters"),
  color: z.string().min(3, "Color must be at least 3 characters"),
  description: z.string().optional(),
});

// Permission Model v2 role merge: "viewer" is gone — email invites are
// admin/member only.
const inviteMemberSchema = z.object({
  email: z.string().email(),
  role: z.enum(["admin", "member"]),
});

const tokenSchema = z.object({
  token: z.string().min(1, "Token is required"),
});

// Link joiners are always plain "member": the role field is gone
// (Permission Model v2 role merge). .strict() pins that contract — any body
// carrying a role (e.g. { role: "viewer" }) is rejected with 400 instead of
// being silently stripped by zod's default key filtering.
const inviteLinkSchema = z
  .object({
    regenerate: z.boolean().optional(),
  })
  .strict();

const projectSchema = z.object({
  title: z.string().min(3, "Title must be at least 3 characters"),
  description: z.string().optional(),
  status: z.enum(["Planning", "In Progress", "On Hold", "Completed", "Cancelled"]),
  startDate: z.string().min(10, "Start date is required"),
  dueDate: z.string().min(10, "Due date is required"),
  members: z
    .array(
      z.object({
        user: z.string(),
        role: z.enum(["manager", "contributor"]),
      })
    )
    .optional(),
  tags: z.string().optional(),
});

// R6 (v2 Phase 3): resolving a project join request accepts or rejects it —
// the action enum is the whole body contract. .strict() matches the
// Phase-2 inviteLinkSchema precedent: extra body keys are rejected with 400
// instead of being silently stripped.
const joinRequestActionSchema = z
  .object({
    action: z.enum(["accept", "reject"]),
  })
  .strict();

export {
  registerSchema,
  loginSchema,
  verifyEmailSchema,
  emailSchema,
  resetPasswordSchema,
  changePasswordSchema,
  workspaceSchema,
  inviteMemberSchema,
  inviteLinkSchema,
  tokenSchema,
  projectSchema,
  joinRequestActionSchema,
};
