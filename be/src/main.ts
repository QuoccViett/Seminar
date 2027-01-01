import "dotenv/config";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module.js";
import { ConfigService } from "@nestjs/config";
import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter.js";
import { createApiValidationPipe } from "./common/pipes/api-validation.pipe.js";
import { ApiSerializationInterceptor } from "./common/interceptors/api-serialization.interceptor.js";
import helmet from "helmet";
import express from "express";
import { installBurstProbe } from "./common/middleware/burst-probe.js";
import { installHttpSecurity, redisRateLimitStore } from "./common/middleware/http-security.js";
import { REDIS } from "./common/redis/redis.module.js";
import type { Redis } from "ioredis";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

/** Khởi động ứng dụng, đăng ký lớp bảo vệ HTTP và mở cổng đã cấu hình
 * Cố định múi giờ tiến trình trước khi kết nối DB để dữ liệu timestamp được diễn giải nhất quán
 * Nếu cấu hình hoặc DB lỗi thì dừng khởi động và không in thông tin nhạy cảm
 */
async function bootstrap(): Promise<void> {
  process.env.TZ = "UTC";
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  const config = app.get(ConfigService);
  const redis = app.get<Redis | null>(REDIS);

  if (process.env.NODE_ENV === "test" && process.env.LOAD_PROBE_RUN) installBurstProbe(app, process.env.LOAD_PROBE_RUN);
  // CSP chặt cho API; Swagger chỉ được nới script ở đúng đường tài liệu ngoài production.
  app.use(
    helmet({
      strictTransportSecurity: {
        maxAge: 63072000,
        includeSubDomains: true,
        preload: config.get<boolean>("HSTS_PRELOAD", false),
      },
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          "script-src": ["'self'"],
          "frame-ancestors": ["'none'"],
          "upgrade-insecure-requests": config.get("NODE_ENV") === "production" ? [] : null,
        },
      },
    }),
  );
  if (config.get<boolean>("SWAGGER_ENABLED", true)) {
    app.use("/api/docs", helmet.contentSecurityPolicy({ directives: { "script-src": ["'self'", "'unsafe-inline'"], "upgrade-insecure-requests": null } }));
  }
  app.use(express.json({ limit: "1mb" }));
  installHttpSecurity(app.getHttpAdapter().getInstance(), {
    trustProxy: config.get<string>("TRUST_PROXY") || false,
    rateLimit: config.get<boolean>("RATE_LIMIT_ENABLED", true),
  }, redis ? redisRateLimitStore(redis) : undefined);
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ApiSerializationInterceptor());
  // Giới hạn parser được cài trước bộ lọc và pipe để lỗi đầu vào vẫn theo contract
  app.useGlobalPipes(createApiValidationPipe());

  const allowedOrigins = (
    config.get<string>("CORS_ORIGINS") ??
    config.get<string>("WEB_ORIGINS") ??
    "http://localhost:5173"
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => Boolean(origin) && origin !== "*");
  if (allowedOrigins.length === 0) {
    throw new Error(
      "Cần cấu hình ít nhất một origin cụ thể trong CORS_ORIGINS hoặc WEB_ORIGINS",
    );
  }
  // Idempotency-Key là header riêng của upload preview; cho phép preflight cùng token và Content-Type
  app.enableCors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Authorization", "Content-Type", "Idempotency-Key", "X-Browser-Session"],
    credentials: true,
  });

  // Không dùng addSecurityRequirements() toàn cục: login/refresh là public.
  // Các endpoint cần token đã có @ApiBearerAuth("access-token") ở controller.
  const swaggerConfig = new DocumentBuilder()
    .setTitle("Seminar Evaluation API")
    .setDescription("API documentation for the Seminar evaluation application.")
    .setVersion("1.0")
    .addBearerAuth(
      {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description:
          "Dán accessToken nhận được từ POST /api/v1/auth/login (không cần gõ chữ Bearer).",
      },
      "access-token",
    )
    .build();

  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
  swaggerDocument.components ??= {};
  swaggerDocument.components.schemas ??= {};
  swaggerDocument.components.schemas.ApiError = {
    type: "object",
    required: ["statusCode", "code", "message", "details"],
    properties: {
      statusCode: { type: "integer", example: 400 },
      code: { type: "string", example: "VALIDATION_ERROR" },
      message: { type: "string", example: "Dữ liệu gửi lên không hợp lệ." },
      details: {
        type: "array",
        items: { type: "object" },
        example: [{ field: "username", messages: ["Tên đăng nhập là bắt buộc."] }],
      },
    },
  };
  for (const pathItem of Object.values(swaggerDocument.paths)) {
    for (const operation of Object.values(pathItem)) {
      if (operation && typeof operation === "object" && "responses" in operation) {
        const responses = operation.responses as Record<string, { description?: string }>;
        for (const status of ["400", "401", "403", "404", "409", "500", "503", "504"]) {
          if (responses[status]) {
            responses[status] = {
              ...responses[status],
              content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
            } as (typeof responses)[string];
          }
        }
      }
    }
  }

  if (config.get<boolean>("SWAGGER_ENABLED", true)) SwaggerModule.setup("api/docs", app, swaggerDocument, {
    jsonDocumentUrl: "api/docs-json",
    swaggerOptions: { persistAuthorization: true },
  });

  // Chỉ xuất tệp khi có đích được chỉ định để không ghi đè tài liệu sẵn có lúc khởi động
  const outputFile = config.get<string>("OPENAPI_OUTPUT_FILE");
  if (outputFile) {
    try {
      const outputPath = resolve(outputFile);
      await mkdir(resolve(outputPath, ".."), { recursive: true });
      await writeFile(outputPath, JSON.stringify(swaggerDocument, null, 2), "utf8");
    } catch {
      console.warn("Không ghi được tài liệu OpenAPI");
    }
  }

  app.enableShutdownHooks();
  await app.listen(config.get<number>("PORT", 3000), process.env.NODE_ENV === "test" && process.env.LOOPBACK_ONLY === "true" ? "127.0.0.1" : "0.0.0.0");
}

bootstrap().catch(() => {
  console.error("Không thể khởi động ứng dụng NestJS.");
  process.exitCode = 1;
});
