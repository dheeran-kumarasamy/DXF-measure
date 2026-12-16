import { Request, Response } from "express";
import * as service from "./project.service";

export async function createProject(req: Request, res: Response) {
  try {
    const {
      name,
      blockName,
      description,
      siteAddress,
      latitude,
      longitude,
      startDate,
      durationMonths,
      buildingType,
      floorsAboveGround,
      floorsBelowGround,
      currencyCode,
      clientOrgId,
    } = req.body || {};
    const authUser = (req as any).user || {};
    const userId = authUser.userId || authUser.id || authUser.sub || null;
    const allowedBuildingTypes = ["Residential", "Commercial", "Industrial", "Multistory"];

    const normalizedFloorsAboveGround = Number(floorsAboveGround);
    const normalizedFloorsBelowGround = Number(floorsBelowGround);
    const normalizedLatitude = Number(latitude);
    const normalizedLongitude = Number(longitude);
    const normalizedCurrencyCode = String(currencyCode || "INR").trim().toUpperCase();
    const normalizedBlockName = String(blockName || "").trim();

    if (!name || !normalizedBlockName || !siteAddress || !startDate || !durationMonths || !buildingType || latitude == null || longitude == null) {
      return res.status(400).json({ error: "Missing required project fields" });
    }

    if (!["INR", "USD"].includes(normalizedCurrencyCode)) {
      return res.status(400).json({ error: "Invalid currency code" });
    }

    if (!allowedBuildingTypes.includes(String(buildingType))) {
      return res.status(400).json({ error: "Invalid building type" });
    }

    if (!Number.isInteger(normalizedFloorsAboveGround) || normalizedFloorsAboveGround < 1) {
      return res.status(400).json({ error: "Floors above natural ground level must be at least 1" });
    }

    if (!Number.isInteger(normalizedFloorsBelowGround) || normalizedFloorsBelowGround < 0) {
      return res.status(400).json({ error: "Floors below natural ground level must be 0 or more" });
    }

    if (!Number.isFinite(normalizedLatitude) || !Number.isFinite(normalizedLongitude)) {
      return res.status(400).json({ error: "Valid latitude and longitude are required" });
    }

    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const result = await service.createProjectWithRevision({
      name,
      blockName: normalizedBlockName,
      description,
      siteAddress,
      latitude: normalizedLatitude,
      longitude: normalizedLongitude,
      startDate,
      durationMonths,
      buildingType,
      floorsAboveGround: normalizedFloorsAboveGround,
      floorsBelowGround: normalizedFloorsBelowGround,
      currencyCode: normalizedCurrencyCode,
      userId,
    });

    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function getProjects(req: Request, res: Response) {
  try {
    const authUser = (req as any).user || {};
    const userId = authUser.userId || authUser.id || authUser.sub || null;
    const result = await service.getProjects(userId);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function getProjectById(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    const authUser = (req as any).user || {};
    const userId = authUser.userId || authUser.id || authUser.sub || null;

    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }

    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    if (!projectId) {
      return res.status(400).json({ error: "Project ID is required" });
    }

    const result = await service.getProjectById(projectId, userId);
    res.json(result);
  } catch (err: any) {
    if (err.message.includes("access denied")) {
      return res.status(403).json({ error: err.message });
    }
    res.status(400).json({ error: err.message });
  }
}

export async function getProjectTeamMembers(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    const authUser = (req as any).user || {};
    const userId = authUser.userId || authUser.id || authUser.sub || null;

    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }

    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    if (!projectId) {
      return res.status(400).json({ error: "Project ID is required" });
    }

    const result = await service.getProjectTeamMembers(projectId, userId);
    res.json(result);
  } catch (err: any) {
    console.error("Get project team members error:", err);
    res.status(400).json({ error: err.message });
  }
}

export async function inviteTeamMemberToProject(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    const { email } = req.body || {};
    const authUser = (req as any).user || {};
    const userId = authUser.userId || authUser.id || authUser.sub || null;

    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }

    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    if (!projectId) {
      return res.status(400).json({ error: "Project ID is required" });
    }

    if (!email || typeof email !== "string" || !email.trim()) {
      return res.status(400).json({ error: "Email is required" });
    }

    const result = await service.inviteTeamMemberToProject(projectId, userId, email.trim());
    res.json(result);
  } catch (err: any) {
    console.error("Invite team member error:", err);
    if (err.message.includes("Unauthorized") || err.message.includes("only Architect Head")) {
      return res.status(403).json({ error: err.message });
    }
    res.status(400).json({ error: err.message });
  }
}