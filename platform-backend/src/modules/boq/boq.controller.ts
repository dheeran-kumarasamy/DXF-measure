import { Request, Response } from "express";
import * as service from "./boq.service";
import path from "path";

export async function parseBOQ(req: Request, res: Response) {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const result = await service.parseBOQFile(req.file.buffer, req.file.mimetype, undefined, req.file.originalname);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function checkBOQ(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }

    if (!projectId) {
      return res.status(400).json({ error: "Project ID is required" });
    }

    const boq = await service.checkExistingBOQ(projectId);
    res.json({ existing: !!boq, boq });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function uploadBOQ(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    const user = (req as any).user || {};
    const userId = user.userId || user.id || user.sub;

    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }

    if (!projectId) {
      return res.status(400).json({ error: "Project ID is required" });
    }

    if (!userId) {
      return res.status(401).json({ error: "Unauthorized user" });
    }

    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const allowedTypes = [
      "application/pdf",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "text/csv",
      "application/octet-stream",
    ];

    const allowedExtensions = new Set([".pdf", ".csv", ".xls", ".xlsx"]);
    const fileExtension = path.extname(req.file.originalname || "").toLowerCase();

    const isAllowedType = allowedTypes.includes(req.file.mimetype);
    const isAllowedExtension = allowedExtensions.has(fileExtension);

    if (!isAllowedType && !isAllowedExtension) {
      return res.status(400).json({
        error: "Invalid file type. Only PDF, Excel, and CSV files are allowed",
      });
    }

    let columnMapping: Record<string, string> | undefined;
    const rawMapping = req.body.columnMapping ?? req.body.mapping;
    if (rawMapping) {
      try {
        const parsed = typeof rawMapping === "string" ? JSON.parse(rawMapping) : rawMapping;
        if (parsed && typeof parsed === "object") {
          columnMapping = parsed as Record<string, string>;
        }
      } catch {
        columnMapping = undefined;
      }
    }

    const result = await service.uploadBOQ(projectId, userId, req.file, columnMapping);
    res.json(result);
  } catch (err: any) {
    const message = String(err?.message || "Upload failed");
    const isClientError =
      /required|invalid file type|no file uploaded|unauthorized/i.test(message);

    res.status(isClientError ? 400 : 500).json({
      error: message,
      code: err?.code || null,
    });
  }
}

export async function getBOQ(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }

    const rawVersion = req.query.version;
    const versionNumber = (() => {
      if (typeof rawVersion !== "string" || !rawVersion.trim()) return undefined;
      const n = Number.parseInt(rawVersion, 10);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    })();

    const result = await service.getBOQByProject(projectId, versionNumber);

    if (!result) {
      return res.status(404).json({ error: "BOQ not found" });
    }

    let items: any[] = Array.isArray(result.parsed_data) ? result.parsed_data : [];
    try {
      if (items.length === 0 && result.file_path && result.column_mapping) {
        const mapping = typeof result.column_mapping === 'string' 
          ? JSON.parse(result.column_mapping) 
          : result.column_mapping;
        const parsed = await service.parseStoredBOQFile(result.file_path, mapping);
        items = parsed.items || [];
      }
    } catch (parseErr) {
      console.error("Error parsing BOQ file:", parseErr);
      items = [];
    }

    res.json({
      ...result,
      items,
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function submitBOQItems(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    const user = (req as any).user || {};
    const userId = user.userId || user.id || user.sub;

    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }

    if (!projectId) {
      return res.status(400).json({ error: "Project ID is required" });
    }

    if (!userId) {
      return res.status(401).json({ error: "Unauthorized user" });
    }

    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = rawItems
      .map((row: any) => ({
        item: String(row?.item || "").trim(),
        qty: row?.qty,
        uom: String(row?.uom || "").trim(),
        source: String(row?.source || "architect_standard").trim().toLowerCase(),
          stageName: String(row?.stageName || row?.stage_name || "").trim() || null,
          heading1: String(row?.heading1 || row?.heading_1 || "").trim() || null,
          heading2: String(row?.heading2 || row?.heading_2 || "").trim() || null,
      }))
      .filter((row: { item: string; qty: number | string; uom: string; source: string }) =>
        row.item && row.uom && String(row.qty).trim()
      )
      .map((row: { item: string; qty: number | string; uom: string; source: string }) => ({
        ...row,
        source:
          row.source === "architect_additional" ||
          row.source === "architect_standard" ||
          row.source === "builder_additional"
            ? row.source
            : "architect_standard",
      }));

    if (!items.length) {
      return res.status(400).json({ error: "At least one BOQ item with quantity is required" });
    }

    const guidanceProvided =
      req.body &&
      (Object.prototype.hasOwnProperty.call(req.body, "materialSpecification") ||
        Object.prototype.hasOwnProperty.call(req.body, "brandGuidance") ||
        Object.prototype.hasOwnProperty.call(req.body, "specDocumentUrl"));

    const guidance = guidanceProvided
      ? {
          materialSpecification: String(req.body?.materialSpecification || ""),
          brandGuidance: String(req.body?.brandGuidance || ""),
          specDocumentUrl: String(req.body?.specDocumentUrl || ""),
        }
      : undefined;

    const result = await service.saveJsonBOQ(projectId, userId, items, guidance);
    res.json({
      message: "BOQ submitted successfully",
      boq: result,
    });
  } catch (err: any) {
    console.error("submitBOQItems error:", err);
    res.status(500).json({ error: err.message || "Failed to submit BOQ" });
  }
}

export async function updateBOQItems(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    const user = (req as any).user || {};
    const userId = user.userId || user.id || user.sub;

    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }

    if (!projectId) {
      return res.status(400).json({ error: "Project ID is required" });
    }

    if (!userId) {
      return res.status(401).json({ error: "Unauthorized user" });
    }

    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = rawItems
      .map((row: any) => ({
        item: String(row?.item || "").trim(),
        qty: row?.qty,
        uom: String(row?.uom || "").trim(),
        source: String(row?.source || "architect_standard").trim().toLowerCase(),
      }))
      .filter((row: { item: string; qty: number | string; uom: string; source: string }) => row.item && row.uom && String(row.qty).trim())
      .map((row: { item: string; qty: number | string; uom: string; source: string }) => ({
        ...row,
        source:
          row.source === "architect_additional" ||
          row.source === "architect_standard" ||
          row.source === "builder_additional"
            ? row.source
            : "architect_standard",
      }));

    if (!items.length) {
      return res.status(400).json({ error: "At least one BOQ item is required" });
    }

    // Optional: which version to overwrite. If absent, service falls back to latest.
    const rawVersion = req.body?.boqVersionNumber;
    let versionNumber: number | null = null;
    if (rawVersion !== undefined && rawVersion !== null && rawVersion !== "") {
      const n = Number.parseInt(String(rawVersion), 10);
      if (!Number.isFinite(n) || n <= 0) {
        return res.status(400).json({ error: "boqVersionNumber must be a positive integer" });
      }
      versionNumber = n;
    }

    const guidanceProvided =
      req.body &&
      (Object.prototype.hasOwnProperty.call(req.body, "materialSpecification") ||
        Object.prototype.hasOwnProperty.call(req.body, "brandGuidance") ||
        Object.prototype.hasOwnProperty.call(req.body, "specDocumentUrl"));

    const guidance = guidanceProvided
      ? {
          materialSpecification: String(req.body?.materialSpecification || ""),
          brandGuidance: String(req.body?.brandGuidance || ""),
          specDocumentUrl: String(req.body?.specDocumentUrl || ""),
        }
      : undefined;

    const result = await service.updateBOQItems(projectId, userId, items, versionNumber, guidance);
    res.json({
      message: "BOQ updated successfully",
      boq: result,
      items,
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function downloadBOQ(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }
    const boq = await service.getBOQByProject(projectId);

    if (!boq) {
      return res.status(404).json({ error: "BOQ not found" });
    }

    res.download(boq.file_path, boq.file_name);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function deleteBOQ(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }
    const result = await service.deleteBOQ(projectId);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function getBOQVersions(req: Request, res: Response) {
  try {
    let { projectId } = req.params;
    if (Array.isArray(projectId)) {
      projectId = projectId[0];
    }

    if (!projectId) {
      return res.status(400).json({ error: "Project ID is required" });
    }

    const result = await service.getBOQVersions(projectId);
    res.json(result);
  } catch (err: any) {
    console.error("Get BOQ versions error:", err);
    res.status(400).json({ error: err.message });
  }
}
