import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor } from "@nestjs/common";
import { defer, firstValueFrom, Observable } from "rxjs";
import { RuntimeCache } from "../../common/services/runtime-cache.service.js";
import { serializeApiValue } from "../../common/interceptors/api-serialization.interceptor.js";

/** Guards chạy trước interceptor; chỉ dùng cho các snapshot dashboard ADMIN. */
@Injectable()
export class DashboardCacheInterceptor implements NestInterceptor {
  constructor(@Inject(RuntimeCache) private readonly cache: RuntimeCache) {}
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{ originalUrl: string }>();
    const url = new URL(request.originalUrl, "http://localhost");
    url.searchParams.sort();
    const day = url.pathname.endsWith("/progress-trend") ? Math.floor((Date.now() + 25200000) / 86400000) : "";
    // Interceptor controller nằm trong serializer toàn cục: chuẩn hóa trước khi lưu L1/L2.
    return defer(() => this.cache.remember(`dashboard:${day}:${url.pathname}${url.search}`, this.cache.ttl("dashboard"), async () => serializeApiValue(await firstValueFrom(next.handle()))));
  }
}
