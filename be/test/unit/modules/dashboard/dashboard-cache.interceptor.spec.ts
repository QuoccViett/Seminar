import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { firstValueFrom, of } from "rxjs";
import { Prisma } from "../../../../src/generated/prisma/client.js";
import { RuntimeCache } from "../../../../src/common/services/runtime-cache.service.js";
import { DashboardCacheInterceptor } from "../../../../src/modules/dashboard/dashboard-cache.interceptor.js";

test("dashboard sắp tham số và cache JSON công khai giống từng byte qua hit/miss", async () => {
  const cache = new RuntimeCache(new ConfigService());
  const interceptor = new DashboardCacheInterceptor(cache);
  const context = (url: string) => ({ switchToHttp: () => ({ getRequest: () => ({ originalUrl: url }) }) }) as never;
  let reads = 0;
  const next = { handle: () => { reads++; return of({ amount: new Prisma.Decimal("12.345"), createdAt: new Date("2026-11-29T00:00:00Z") }); } };
  const miss = await firstValueFrom(interceptor.intercept(context("/dashboard?periodId=p&limit=5"), next));
  const hit = await firstValueFrom(interceptor.intercept(context("/dashboard?limit=5&periodId=p"), next));
  assert.equal(reads, 1);
  assert.equal(JSON.stringify(hit), JSON.stringify(miss));
  assert.equal(JSON.stringify(hit), '{"amount":12.35,"createdAt":"2026-11-29T00:00:00.000Z"}');
  await cache.invalidateBusiness();
  await firstValueFrom(interceptor.intercept(context("/dashboard?limit=5&periodId=p"), next));
  assert.equal(reads, 2);
});
