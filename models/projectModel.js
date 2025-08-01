import mongoose from "mongoose";

const projectSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true }, 
    companyName: { type: String, required: true },
    problem: { type: String, default: "" },
    solution: { type: String, default: "" },
    usp: { type: String, default: "" },
    pitch: {
      oneLiner: { type: String, default: "" },
      detailed: { type: String, default: "" },
    },
  },
  { timestamps: true }
);

export default mongoose.model("Project", projectSchema);
