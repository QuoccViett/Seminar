import type { ConfigService } from "@nestjs/config";

/** Chỉ dùng queue khi có Redis; cờ tác vụ nền chỉ điều khiển timer dự phòng. */
export function queueMode(config?: ConfigService): boolean {
  return Boolean(config?.get<string>("REDIS_URL")) && config?.get<boolean>("BACKGROUND_QUEUE_ENABLED") !== false;
}

/** Áp cùng quy tắc cho cả sáu bộ đếm nghiệp vụ của chế độ không Redis. */
export function legacyJobsEnabled(config?: ConfigService): boolean {
  return !queueMode(config) && config?.get<boolean>("BACKGROUND_JOBS_ENABLED") !== false;
}
