import express from "express";
import cors, { CorsOptions } from "cors";
import path from "path";
import authRoutes from "./modules/auth/auth.routes";
import projectRoutes from "./modules/projects/project.routes";
import boqRoutes from "./modules/boq/boq.routes";
import estimateRoutes from "./modules/estimates/estimate.routes";
import { authenticate } from "./modules/auth/auth.middleware";
import comparisonRoutes from "./modules/comparison/comparison.routes";
import basePricingRoutes from "./modules/base-pricing/base-pricing.routes";
import builderRoutes from "./modules/builder/builder.routes";
import pricesRoutes from "./modules/prices/prices.routes";
import notificationsRoutes from "./modules/notifications/notifications.routes";
import adminRoutes from "./modules/admin/admin.routes";
import estimationRoutes from "./modules/estimation/estimation.routes";
import { startSchemaHealthCheckOnce } from "./config/db";
import { getEmailDeliveryHealth } from "./services/email";

export const app = express();

startSchemaHealthCheckOnce();

const normalizeOrigin = (origin: unknown) =>
  String(origin || "").trim().replace(/\/+$/, "");

const configuredOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map(normalizeOrigin)
  .filter(Boolean);

const defaultAllowedOrigins = [
  "https://planohub.in",
  "https://www.planohub.in",
  process.env.FRONTEND_URL,
  process.env.VITE_FRONTEND_URL,
]
  .map(normalizeOrigin)
  .filter(Boolean);

const allowVercelPreviews =
  String(process.env.CORS_ALLOW_VERCEL_PREVIEWS || "false").trim().toLowerCase() === "true";

const corsOptions: CorsOptions = {
  origin(origin, callback) {
    if (!origin) {
      callback(null, true);
      return;
    }

    const normalized = normalizeOrigin(origin);
    const isLocalOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized);
    const isPlanohubSubdomain = /^https:\/\/([a-z0-9-]+\.)*planohub\.in$/i.test(normalized);
    const isHostedVercelPreview = allowVercelPreviews && /^https:\/\/.*\.vercel\.app$/i.test(normalized);
    const isExplicitlyAllowedOrigin = defaultAllowedOrigins.includes(normalized);
    const isConfiguredOrigin = configuredOrigins.includes(normalized);

    if (
      isLocalOrigin ||
      isPlanohubSubdomain ||
      isHostedVercelPreview ||
      isConfiguredOrigin ||
      isExplicitlyAllowedOrigin
    ) {
      callback(null, true);
      return;
    }

    console.warn(`CORS origin not allowed: ${origin}`);
    callback(null, false);
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  optionsSuccessStatus: 200,
};

app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));
app.use(express.json());

const uploadRoot = process.env.UPLOAD_ROOT || path.join(process.cwd(), "uploads");
app.use("/uploads", express.static(uploadRoot));

app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: Date.now() });
});

app.get("/health/email", (_req, res) => {
  const health = getEmailDeliveryHealth();
  res.json({
    status: health.strategy === "unconfigured" ? "degraded" : "ok",
    timestamp: Date.now(),
    email: health,
  });
});

app.get(["/favicon.ico", "/favicon.png"], (_req, res) => {
  res.status(204).end();
});

app.use("/auth", authRoutes);
app.use("/projects", authenticate, projectRoutes);
app.use("/api/projects", authenticate, projectRoutes);
app.use("/projects", authenticate, boqRoutes);

app.use("/api/boq", boqRoutes);
app.use("/api/base-pricing", authenticate, basePricingRoutes);
app.use("/api/builder", authenticate, builderRoutes);
app.use("/api/prices", pricesRoutes);
app.use("/api/notifications", notificationsRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/estimation", estimationRoutes);

app.use("/", authenticate, estimateRoutes);
app.use("/", authenticate, comparisonRoutes);
