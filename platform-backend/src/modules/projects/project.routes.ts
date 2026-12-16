import { Router } from "express";
import { createProject, getProjects, getProjectById, getProjectTeamMembers, inviteTeamMemberToProject } from "./project.controller";

const router = Router();

router.get("/", getProjects);
router.post("/", createProject);
router.get("/:projectId", getProjectById);
router.get("/:projectId/team-members", getProjectTeamMembers);
router.post("/:projectId/invite-team-member", inviteTeamMemberToProject);

export default router;