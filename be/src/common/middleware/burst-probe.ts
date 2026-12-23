import type { INestApplication } from "@nestjs/common";
import type { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";
import { finalize } from "rxjs";

// Only installed in an isolated test process. No request content, URL or identity is logged.
export function installBurstProbe(app: INestApplication, run: string) {
  const samples = new WeakMap<Request, { business?: number; done?: number }>();
  const now = () => performance.timeOrigin + performance.now();
  app.use((req: Request & { requestId?: string }, res: Response, next: NextFunction) => {
    if (req.method === "GET" && req.path === "/api/v1/health") res.setHeader("X-Test-Process", run);
    const probe = req.get("X-Test-Probe");
    if (req.get("X-Test-Run") !== run || !probe || !/^[a-f0-9-]{36}$/.test(probe)) return next();
    const enter = now(),
      requestId = randomUUID();
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    const sample = {};
    samples.set(req, sample);
    let ended = false;
    const close = () => {
      if (ended) return;
      ended = true;
      console.log(
        "BURST " +
          JSON.stringify({
            run,
            probe,
            requestId,
            enter,
            end: now(),
            ...sample,
            status: res.statusCode,
            aborted: !res.writableFinished,
          }),
      );
    };
    res.once("finish", close);
    res.once("close", close);
    next();
  });
  app.useGlobalInterceptors({
    intercept(ctx, next) {
      const sample = samples.get(ctx.switchToHttp().getRequest());
      if (!sample) return next.handle();
      sample.business = now();
      return next.handle().pipe(
        finalize(() => {
          sample.done = now();
        }),
      );
    },
  });
}
