import { Request, Response } from "express";
import * as oauthService from "./oauth.service";

export async function googleOAuthCallback(req: Request, res: Response) {
  try {
    const idToken = String(req.body?.credential || req.body?.idToken || "").trim();
    const role = req.body?.role;

    if (!idToken) {
      return res.status(400).json({
        error: "Signed Google credential token is required; unverified profile payloads are rejected",
      });
    }

    if (!role || !["architect", "builder", "dealer"].includes(role)) {
      return res.status(400).json({ error: "role must be architect, builder, or dealer" });
    }

    const result = await oauthService.handleGoogleOAuthCallback(idToken, role);
    res.json(result);
  } catch (err: any) {
    console.error("Google OAuth callback error:", err.message);
    const status = /not configured/i.test(String(err?.message || "")) ? 503 : 401;
    return res.status(status).json({ error: err.message || "OAuth callback failed" });
  }
}

export async function validateToken(req: Request, res: Response) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "No token provided" });
    }

    const token = authHeader.slice(7);
    const decoded = oauthService.verifyToken(token);

    res.json({ valid: true, decoded });
  } catch (err: any) {
    return res.status(401).json({ error: err.message || "Invalid token" });
  }
}
