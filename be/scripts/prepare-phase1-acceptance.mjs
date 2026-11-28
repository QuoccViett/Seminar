import { randomBytes } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import { resolve } from "node:path";
import process from "node:process";
import console from "node:console";

/** Tạo cấu hình private cho compose nghiệm thu mới, không ghi đè cấu hình hay dữ liệu cũ. */
const dir = resolve(process.env.PHASE1_OUTPUT_DIR ?? fileURLToPath(new URL("../.tmp/phase1-acceptance", import.meta.url)));
const files = ["private.json", "compose.env", "compose.override.yml"];
for (const name of files) {
  let exists = false;
  try { await access(resolve(dir, name)); exists = true; } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (exists) throw new Error("Cấu hình nghiệm thu đã tồn tại; cần thư mục mới, không ghi đè lượt cũ.");
}
const random = () => randomBytes(24).toString("hex");
const config = { owner: random(), app: random(), redis: random(), jwt: random(), metrics: random(), password: random(), port: 3006, frontend: 5186, pgPort: 5556, redisPort: 6386, project: "seminar-phase1-acceptance" };
const env = {
  POSTGRES_PASSWORD: config.owner, DB_APP_PASSWORD: config.app, REDIS_PASSWORD: config.redis,
  JWT_SECRET: config.jwt, METRICS_TOKEN: config.metrics, INITIAL_ACCOUNT_PASSWORD: config.password,
  RELEASE_TAG: "phase1-acceptance", RUNTIME_ENV: "test", PUBLIC_APP_URL: "https://localhost:8446",
  HTTP_BIND: "127.0.0.1:8086", HTTPS_BIND: "127.0.0.1:8446", METRICS_ENABLED: "true",
  SESSION_TTL_SECONDS: "60", RATE_LIMIT_ENABLED: "true", EMAIL_ENABLED: "false",
};
await mkdir(dir, { recursive: true });
await writeFile(resolve(dir, "private.json"), JSON.stringify(config), { flag: "wx", mode: 0o600 });
await writeFile(resolve(dir, "compose.env"), Object.entries(env).map(([key, value]) => `${key}=${value}`).join("\n"), { flag: "wx", mode: 0o600 });
await writeFile(resolve(dir, "compose.override.yml"), `services:
  postgres:
    ports: ["127.0.0.1:${config.pgPort}:5432"]
    command: [postgres, -c, shared_preload_libraries=pg_stat_statements]
  redis:
    ports: ["127.0.0.1:${config.redisPort}:6379"]
  backend:
    ports: ["127.0.0.1:${config.port}:3000"]
  frontend:
    ports: ["127.0.0.1:${config.frontend}:8080"]
`, { flag: "wx" });
console.log("Đã tạo cấu hình private cho compose nghiệm thu Phase 1; không chia sẻ hoặc commit cấu hình này.");
