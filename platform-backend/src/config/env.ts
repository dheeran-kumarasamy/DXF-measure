import fs from "fs";
import path from "path";
import dotenv from "dotenv";

let loaded = false;

/** Load the first existing `.env` file from dev or compiled runtime locations. */
export function loadEnvOnce(): void {
  if (loaded) {
    return;
  }
  loaded = true;

  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(__dirname, "../.env"),
    path.resolve(__dirname, "../../.env"),
  ];

  const envPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (envPath) {
    dotenv.config({ path: envPath });
  }
}
