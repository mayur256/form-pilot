import "dotenv/config";
import { loadConfig } from "../config";
import { openDb } from "./client";

const config = loadConfig();
const db = openDb(config.dataDir); // opening applies pending migrations
db.$client.close();
console.log(`Migrations applied in ${config.dataDir}`);
