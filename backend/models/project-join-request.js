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

projectJoinRequestSchema.index({ project: 1, user: 1, status: 1 });

const ProjectJoinRequest = mongoose.model(
  "ProjectJoinRequest",
  projectJoinRequestSchema
);

export default ProjectJoinRequest;
