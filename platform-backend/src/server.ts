import { app } from "./app";
import { loadEnvOnce } from "./config/env";
import { testDbConnection } from "./config/db";
import { getJwtSecret } from "./config/jwt";
import { startScraperScheduler } from "./services/scrapers";

loadEnvOnce();

const port = Number(process.env.PORT || 4000);
const allowStartWithoutDb = String(process.env.ALLOW_START_WITHOUT_DB || "").trim().toLowerCase() === "true";
const enableScraperCron = String(process.env.ENABLE_SCRAPER_CRON || "false").trim().toLowerCase() === "true";

async function startServer() {
  try {
    // Fail fast in production if JWT_SECRET is missing
    getJwtSecret();

    let dbReady = true;

    try {
      await testDbConnection();
      if (enableScraperCron) {
        startScraperScheduler();
      } else {
        console.log("[scheduler] Price scraper cron disabled (set ENABLE_SCRAPER_CRON=true to enable)");
      }
    } catch (dbErr) {
      dbReady = false;
      if (!allowStartWithoutDb) {
        throw dbErr;
      }

      console.warn("⚠️ Database connection failed at startup. Running API in degraded mode because ALLOW_START_WITHOUT_DB=true.");
      console.warn("⚠️ Endpoints that require DB access will return errors until DB connectivity is restored.");
    }

    app.listen(port, "0.0.0.0", () => {
      console.log(`🚀 Platform API running on http://0.0.0.0:${port}`);
      if (!dbReady) {
        console.log("⚠️ Server started without DB connection (degraded mode).");
      }
    });
  } catch (err) {
    console.error("❌ Failed to start server:", err);
    process.exit(1);
  }
}

startServer();
