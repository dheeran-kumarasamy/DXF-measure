import cron from "node-cron";
import { ScraperManager } from "./ScraperManager";
import { LabourScraper } from "./LabourScraper";
import { AllMaterialsScraper } from "./AllMaterialsScraper";

const manager = new ScraperManager();
const labourScraper = new LabourScraper();
const allMaterialsScraper = new AllMaterialsScraper();
const CRON_TIMEZONE = process.env.CRON_TIMEZONE || "Asia/Kolkata";

const DAILY_INDIAMART_CRON = process.env.SCRAPER_DAILY_INDIAMART_CRON || "0 2 * * *";
const DAILY_AGGREGATOR_CRON = process.env.SCRAPER_DAILY_AGGREGATOR_CRON || "10 2 * * *";
const DAILY_PWD_CRON = process.env.SCRAPER_DAILY_PWD_CRON || "20 2 * * *";
const DAILY_LABOUR_CRON = process.env.SCRAPER_DAILY_LABOUR_CRON || "30 2 * * *";
const DAILY_ALL_MATERIALS_CRON = process.env.SCRAPER_DAILY_ALL_MATERIALS_CRON || "40 2 * * *";

function envEnabled(name: string, defaultValue = true) {
  const raw = String(process.env[name] || "").trim().toLowerCase();
  if (!raw) return defaultValue;
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export async function runScrapers(source?: "indiamart" | "pwd" | "aggregator") {
  return manager.run(source);
}

export async function runLabourScraper() {
  return labourScraper.run();
}

export async function runAllMaterialsScraper() {
  return allMaterialsScraper.run();
}

export function startScraperScheduler() {
  const runningKeys = new Set<string>();

  const scheduleTask = (
    name: string,
    expression: string,
    lockKey: string,
    run: () => Promise<void>
  ) => {
    cron.schedule(
      expression,
      async () => {
        if (runningKeys.has(lockKey)) {
          console.warn(`[scheduler] ${name} skipped because ${lockKey} is already running.`);
          return;
        }

        runningKeys.add(lockKey);
        const startedAt = Date.now();
        try {
          await run();
        } catch (error) {
          console.error(`[scheduler] ${name} failed`, error);
        } finally {
          runningKeys.delete(lockKey);
          const elapsedMs = Date.now() - startedAt;
          console.log(`[scheduler] ${name} completed in ${elapsedMs}ms`);
        }
      },
      {
        timezone: CRON_TIMEZONE,
        noOverlap: true,
      }
    );
  };

  // Offset heavy jobs away from :00 to reduce missed execution during hourly load spikes.
  scheduleTask("indiamart", "5 */6 * * *", "indiamart", async () => {
    await manager.run("indiamart");
  });

  scheduleTask("pwd", "10 3 * * 1", "pwd", async () => {
    await manager.run("pwd");
  });

  scheduleTask("aggregator", "15 2 * * *", "aggregator", async () => {
    await manager.run("aggregator");
  });

  // Weekly comprehensive materials scraper: runs on Sunday at 4:00 AM
  // Scrapes ALL materials from multiple sources with brand name enrichment
  scheduleTask("all-materials-weekly", "0 4 * * 0", "all-materials", async () => {
    const result = await allMaterialsScraper.run();
    console.log(
      `[all-materials-weekly] completed: inserted=${result.inserted}, ` +
      `districts=${result.districtsWithData}/${result.targets}, ` +
      `sources=${result.sourcesUsed.join(",")}`
    );
  });

  if (envEnabled("SCRAPER_DAILY_INDIAMART_ENABLED", true)) {
    scheduleTask("indiamart-daily", DAILY_INDIAMART_CRON, "indiamart", async () => {
      await manager.run("indiamart");
    });
  }

  if (envEnabled("SCRAPER_DAILY_AGGREGATOR_ENABLED", true)) {
    scheduleTask("aggregator-daily", DAILY_AGGREGATOR_CRON, "aggregator", async () => {
      await manager.run("aggregator");
    });
  }

  if (envEnabled("SCRAPER_DAILY_PWD_ENABLED", true)) {
    scheduleTask("pwd-daily", DAILY_PWD_CRON, "pwd", async () => {
      await manager.run("pwd");
    });
  }

  if (envEnabled("SCRAPER_DAILY_LABOUR_ENABLED", true)) {
    scheduleTask("labour-daily", DAILY_LABOUR_CRON, "labour", async () => {
      const result = await labourScraper.run();
      console.log(
        `[labour-daily] completed: inserted=${result.inserted}, ` +
        `districts=${result.districtsWithData}/${result.targets}`
      );
    });
  }

  if (envEnabled("SCRAPER_DAILY_ALL_MATERIALS_ENABLED", true)) {
    scheduleTask("all-materials-daily", DAILY_ALL_MATERIALS_CRON, "all-materials", async () => {
      const result = await allMaterialsScraper.run();
      console.log(
        `[all-materials-daily] completed: inserted=${result.inserted}, ` +
        `districts=${result.districtsWithData}/${result.targets}, ` +
        `sources=${result.sourcesUsed.join(",")}`
      );
    });
  }

  console.log(`✅ Price scraper schedules initialized (timezone: ${CRON_TIMEZONE})`);
}
