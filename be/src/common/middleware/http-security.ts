import { createHash } from "node:crypto";
import type { Express, RequestHandler } from "express";
import { rateLimit, type Options, type Store } from "express-rate-limit";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import type { Redis } from "ioredis";

type HttpSecurityOptions = { trustProxy: string | false; rateLimit: boolean; windowMs?: number; loginLimit?: number; loginFailIpLimit?: number; loginFailWindowMs?: number };

export type RateLimitStoreFactory = (prefix: string) => Store;

/** Mỗi limiter giữ prefix riêng; lỗi kết nối chỉ mang thông báo cố định, không lộ secret. */
export function redisRateLimitStore(redis: Redis): RateLimitStoreFactory {
  return prefix => new RedisStore({ prefix, sendCommand: async (...args) => {
    try { return await redis.call(args[0]!, ...args.slice(1)) as RedisReply; }
    catch { throw new Error("Kho giới hạn yêu cầu tạm thời không khả dụng."); }
  } });
}

/** Redis chia sẻ hạn mức giữa replica; thiếu Redis dùng store bộ nhớ cho một replica. */
export function installHttpSecurity(server: Express, options: HttpSecurityOptions, store?: RateLimitStoreFactory): void {
  server.disable("x-powered-by");
  server.set("trust proxy", options.trustProxy);
  server.use((req, res, next) => {
    if (req.path.startsWith("/api/") || req.path === "/metrics") res.setHeader("Cache-Control", "no-store");
    next();
  });
  if (!options.rateLimit) return;
  const limiter = (prefix: string, limit: number, keyGenerator?: Options["keyGenerator"], extra?: Partial<Options>): RequestHandler => {
    const middleware = rateLimit({
      windowMs: extra?.windowMs ?? options.windowMs ?? 60_000, limit, standardHeaders: "draft-8", legacyHeaders: false,
      ...(keyGenerator ? { keyGenerator } : {}),
      ...(store ? { store: store(prefix), passOnStoreError: false } : {}),
      ...extra,
      handler: (_req, res) => res.status(429).json({ statusCode: 429, code: "RATE_LIMITED", message: "Bạn thao tác quá nhanh. Vui lòng thử lại sau thời gian chờ.", details: [] }),
    });
    return (req, res, next) => middleware(req, res, error => {
      if (!error) return next();
      res.status(503).json({ statusCode: 503, code: "RATE_LIMIT_STORE_UNAVAILABLE", message: "Không thể kiểm tra giới hạn yêu cầu. Vui lòng thử lại sau.", details: [] });
    });
  };
  const failLimit = options.loginFailIpLimit ?? Math.max((options.loginLimit ?? 5) * 2, 10);
  const failWindowMs = options.loginFailWindowMs ?? (options.windowMs ? options.windowMs * 5 : 15 * 60_000);
  const failOnly: Partial<Options> = { windowMs: failWindowMs, skipSuccessfulRequests: true, requestWasSuccessful: (_req, res) => res.statusCode < 400 };
  server.use(
    "/api/v1/auth/login",
    limiter("rl:login-ip:", (options.loginLimit ?? 5) * 4),
    limiter("rl:login-fail-ip:", failLimit, undefined, failOnly),
    limiter("rl:login-user:", options.loginLimit ?? 5, (req) =>
      createHash("sha256").update(typeof req.body?.challengeToken === "string" ? `challenge:${req.body.challengeToken}` : String(req.body?.username ?? "").trim().toLowerCase()).digest("hex")),
  );
  server.use(
    "/api/v1/auth/vneid/mock-login",
    limiter("rl:vneid-ip:", (options.loginLimit ?? 5) * 4),
    limiter("rl:vneid-fail-ip:", failLimit, undefined, failOnly),
    limiter("rl:vneid-subject:", options.loginLimit ?? 5, (req) =>
      createHash("sha256").update(String(req.body?.subject ?? "").trim().toLowerCase()).digest("hex")),
  );
  server.use("/api/v1/auth/refresh", limiter("rl:refresh:", 30));
  server.use(
    "/api/v1/auth/change-password",
    limiter("rl:password:", 10),
    limiter("rl:password-user:", 5, (req) => createHash("sha256").update(String(req.headers.authorization ?? "anonymous")).digest("hex")),
  );
  server.use("/api/v1/auth/mfa", limiter("rl:mfa:", 10));
  server.use("/api/v1/auth/logout", limiter("rl:logout:", 30));
  server.use("/api/v1/onboarding", limiter("rl:onboarding:", 10));
  server.use("/api/v1/users/import", limiter("rl:import:", 20));
  const upload = limiter("rl:upload:", 60); const retry = limiter("rl:retry:", 10);
  server.use((req, res, next) => {
    if ((/\/evidences(?:\/|$)|^\/api\/v1\/storage\/uploads\//.test(req.path)) && req.method !== "GET") return upload(req, res, next);
    if (/\/credential-deliveries\/retry$|\/reset-password$/.test(req.path)) return retry(req, res, next);
    next();
  });
}
