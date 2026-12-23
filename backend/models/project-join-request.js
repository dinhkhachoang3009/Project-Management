import mongoose from "mongoose";

const projectJoinRequestSchema = new mongoose.Schema(
  {
    project: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Project",
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    resolvedAt: {
      type: Date,
    },
  },
  { timestamps: true }
);

// serves status/latest lookups: filter by (project, user, status) and
// sort by createdAt for the manager queue + the user's own latest status
projectJoinRequestSchema.index({ project: 1, user: 1, status: 1 });

// a user may hold at most ONE pending request per project; the partial
// filter exempts approved/rejected history rows (comment debt from T11)
projectJoinRequestSchema.index(
  { project: 1, user: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending" },
  }
);

const ProjectJoinRequest = mongoose.model(
  "ProjectJoinRequest",
  projectJoinRequestSchema
);

export default ProjectJoinRequest;
