import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import connectDB from "./db.js";
import supabase from "./supabase.js";
import { createClient } from "@supabase/supabase-js";
import Project from "./models/projectModel.js";
import OpenAI from "openai";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// --- DB connection ---
connectDB();

// --- Supabase admin client (for verifying JWTs) ---
// Use the SERVICE ROLE key only on the server
const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// --- OpenAI client ---
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// --- Convenience envs for n8n ---
const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL; // e.g. http://localhost:5678/webhook-test/pitch-created (Test) or /webhook/pitch-created (Prod)
const N8N_SHARED_SECRET = process.env.N8N_SHARED_SECRET || ""; // optional

// --- Auth middleware ---
const verifyUser = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "No token provided" });

    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data?.user) {
      return res.status(401).json({ error: "Invalid or expired token" });
    }

    req.user = data.user;
    next();
  } catch (err) {
    console.error("Auth error:", err);
    res.status(500).json({ error: "Auth check failed" });
  }
};

// --- Health check ---
app.get("/", (req, res) => {
  res.send("Backend is working!");
});

// =============== AUTH ROUTES ===============
app.post("/auth/signup", async (req, res) => {
  const { email, password } = req.body;
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return res.status(400).json({ error: error.message });
  res.json(data);
});

app.post("/auth/login", async (req, res) => {
  const { email, password } = req.body;
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  if (error) return res.status(400).json({ error: error.message });
  res.json(data);
});

// =============== PROJECT ROUTES ===============

// Create new project - Protected
app.post("/projects", verifyUser, async (req, res) => {
  try {
    const { companyName, problem, solution, usp, pitch } = req.body;
    if (!companyName) {
      return res.status(400).json({ error: "companyName is required" });
    }

    const project = await Project.create({
      userId: req.user.id,
      companyName,
      problem: problem || "",
      solution: solution || "",
      usp: usp || "",
      pitch: pitch
        ? {
            oneLiner: pitch.oneLiner || "",
            detailed: pitch.detailed || "",
          }
        : { oneLiner: "", detailed: "" },
    });

    res.json(project);
  } catch (err) {
    console.error("Create project error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Get all projects - Protected
app.get("/projects", verifyUser, async (req, res) => {
  try {
    const projects = await Project.find({ userId: req.user.id }).sort({
      createdAt: -1,
    });
    res.json(projects);
  } catch (err) {
    console.error("Get projects error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Get project by ID - Protected
app.get("/projects/:id", verifyUser, async (req, res) => {
  try {
    const project = await Project.findOne({
      _id: req.params.id,
      userId: req.user.id,
    });
    if (!project) return res.status(404).json({ error: "Project not found" });
    res.json(project);
  } catch (err) {
    console.error("Get project error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Update project by ID - Protected
app.put("/projects/:id", verifyUser, async (req, res) => {
  try {
    const { companyName, problem, solution, usp, pitch } = req.body;
    const update = {};
    if (companyName !== undefined) update.companyName = companyName;
    if (problem !== undefined) update.problem = problem;
    if (solution !== undefined) update.solution = solution;
    if (usp !== undefined) update.usp = usp;
    if (pitch) {
      update.pitch = {
        oneLiner: pitch.oneLiner || "",
        detailed: pitch.detailed || "",
      };
    }

    const project = await Project.findOneAndUpdate(
      { _id: req.params.id, userId: req.user.id },
      update,
      { new: true }
    );

    if (!project) return res.status(404).json({ error: "Project not found" });
    res.json(project);
  } catch (err) {
    console.error("Update project error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Delete project by ID - Protected
app.delete("/projects/:id", verifyUser, async (req, res) => {
  try {
    const project = await Project.findOneAndDelete({
      _id: req.params.id,
      userId: req.user.id,
    });
    if (!project) return res.status(404).json({ error: "Project not found" });
    res.json({ message: "Project deleted successfully" });
  } catch (err) {
    console.error("Delete project error:", err);
    res.status(500).json({ error: err.message });
  }
});

// =============== AI ROUTES ===============

// Generate one-liner + detailed pitch & trigger n8n - Protected
app.post("/ai/generate-pitch", verifyUser, async (req, res) => {
  try {
    const { projectId, companyName, problem, solution, usp } = req.body;

    if (!companyName || !problem || !solution || !usp) {
      return res
        .status(400)
        .json({ error: "companyName, problem, solution, usp are required" });
    }

    const oneLinerPrompt = `
Write a single-line pitch (max 25 words) for the following startup:
Company Name: ${companyName}
Problem: ${problem}
Solution: ${solution}
Unique Selling Point: ${usp}
    `.trim();

    const detailedPrompt = `
Write a detailed investor-ready pitch (150-200 words) for the following startup:
Company Name: ${companyName}
Problem: ${problem}
Solution: ${solution}
Unique Selling Point: ${usp}
Focus on clarity, traction potential, and why this is a strong investment opportunity.
    `.trim();

    const [oneLinerRes, detailedRes] = await Promise.all([
      openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: oneLinerPrompt }],
      }),
      openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: detailedPrompt }],
      }),
    ]);

    const oneLiner = oneLinerRes.choices?.[0]?.message?.content?.trim() || "";
    const detailed = detailedRes.choices?.[0]?.message?.content?.trim() || "";

    let updatedProject = null;
    if (projectId) {
      updatedProject = await Project.findOneAndUpdate(
        { _id: projectId, userId: req.user.id },
        { pitch: { oneLiner, detailed } },
        { new: true }
      );
    }

    // ---- Trigger n8n webhook (non-blocking + timeout + shared secret)
    if (N8N_WEBHOOK_URL) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000); // 4s

        await fetch(N8N_WEBHOOK_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-n8n-signature": N8N_SHARED_SECRET,
          },
          body: JSON.stringify({
            userId: req.user.id,
            projectId: projectId || null,
            companyName,
            problem,
            solution,
            usp,
            oneLiner,
            detailed,
            createdAt: new Date().toISOString(),
            source: "express-openai",
          }),
          signal: controller.signal,
        });

        clearTimeout(timeout);
      } catch (err) {
        console.warn("n8n webhook failed:", err.message);
      }
    }

    res.json({
      oneLiner,
      detailed,
      savedToProject: !!updatedProject,
      project: updatedProject || null,
    });
  } catch (err) {
    console.error("AI generation error:", err);
    res.status(500).json({ error: "AI pitch generation failed" });
  }
});

// Create project + auto-generate pitch in 1 call - Protected
app.post("/projects/create-with-pitch", verifyUser, async (req, res) => {
  try {
    const { companyName, problem, solution, usp } = req.body;

    if (!companyName || !problem || !solution || !usp) {
      return res
        .status(400)
        .json({ error: "companyName, problem, solution, usp are required" });
    }

    const oneLinerPrompt = `
Write a single-line pitch (max 25 words) for the following startup:
Company Name: ${companyName}
Problem: ${problem}
Solution: ${solution}
Unique Selling Point: ${usp}
    `.trim();

    const detailedPrompt = `
Write a detailed investor-ready pitch (150-200 words) for the following startup:
Company Name: ${companyName}
Problem: ${problem}
Solution: ${solution}
Unique Selling Point: ${usp}
Focus on clarity, traction potential, and why this is a strong investment opportunity.
    `.trim();

    const [oneLinerRes, detailedRes] = await Promise.all([
      openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: oneLinerPrompt }],
      }),
      openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: detailedPrompt }],
      }),
    ]);

    const oneLiner = oneLinerRes.choices?.[0]?.message?.content?.trim() || "";
    const detailed = detailedRes.choices?.[0]?.message?.content?.trim() || "";

    const project = await Project.create({
      userId: req.user.id,
      companyName,
      problem,
      solution,
      usp,
      pitch: { oneLiner, detailed },
    });

    res.json(project);
  } catch (err) {
    console.error("Create-with-pitch error:", err);
    res.status(500).json({ error: "Failed to create project with pitch" });
  }
});

// --- Start server ---
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
