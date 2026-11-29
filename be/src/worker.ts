import "dotenv/config";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { WorkerModule } from "./worker/worker.module.js";

/** Khởi động tiến trình nền riêng và để Nest xử lý SIGTERM/SIGINT an toàn. */
async function bootstrap(): Promise<void> {
  process.env.TZ = "UTC";
  const app = await NestFactory.createApplicationContext(WorkerModule, { abortOnError: false });
  app.enableShutdownHooks();
}

bootstrap().catch(() => {
  console.error("Không thể khởi động worker; hãy kiểm tra cấu hình và kết nối dịch vụ.");
  process.exit(1);
});
