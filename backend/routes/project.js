import express from "express";
import authMiddleware from "../middleware/auth-middleware.js";
import { validateRequest } from "../libs/request-validation.js";
import {
  projectSchema,
  joinRequestActionSchema,
} from "../libs/validate-schema.js";
import { z } from "zod";
import {
  createProject,
  deleteProject,
  getProjectDetails,
  updateProject,
} from "../controllers/project-controller.js";
import {
  createJoinRequest,
  getJoinRequests,
  getMyJoinRequestStatus,
  resolveJoinRequest,
} from "../controllers/join-request-controller.js";

const router = express.Router();

// R6 (v2 Phase 3) — join-request routes. Registered BEFORE PUT /:projectId:
// Express matches PUT /:projectId for ANY two-segment path, so
// PUT /join-requests/:requestId would be captured as projectId="join-requests"
// if it were registered after it. The three project-scoped routes below are
// segment-distinct from the existing routes but kept here for readability.
router.post(
  "/:projectId/join-request",
  authMiddleware,
  validateRequest({
    params: z.object({ projectId: z.string() }),
  }),
  createJoinRequest
);

router.get(
  "/:projectId/join-requests",
  authMiddleware,
  validateRequest({
    params: z.object({ projectId: z.string() }),
  }),
  getJoinRequests
);

router.get(
  "/:projectId/join-request/status",
  authMiddleware,
  validateRequest({
    params: z.object({ projectId: z.string() }),
  }),
  getMyJoinRequestStatus
);

router.put(
  "/join-requests/:requestId",
  authMiddleware,
  validateRequest({
    params: z.object({ requestId: z.string() }),
    body: joinRequestActionSchema,
  }),
  resolveJoinRequest
);

router.post(
  "/:workspaceId/create-project",
  authMiddleware,
  validateRequest({
    params: z.object({
      workspaceId: z.string(),
    }),
    body: projectSchema,
  }),
  createProject
);

router.get(
  "/:projectId",
  authMiddleware,
  validateRequest({
    params: z.object({ projectId: z.string() }),
  }),
  getProjectDetails
);

router.put(
  "/:projectId",
  authMiddleware,
  validateRequest({
    params: z.object({ projectId: z.string() }),
    body: projectSchema.partial(),
  }),
  updateProject
);

router.delete(
  "/:projectId",
  authMiddleware,
  validateRequest({
    params: z.object({ projectId: z.string() }),
  }),
  deleteProject
);

export default router;
