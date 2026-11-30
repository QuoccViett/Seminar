import { ForbiddenException, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, Response, CookieOptions } from "express";

/** Cookie chỉ dùng cho trình duyệt; API client tiếp tục dùng refresh token trong body.
 * Header riêng buộc trình duyệt preflight; Origin allowlist bảo vệ cả login/refresh/logout khỏi CSRF.
 * Cookie không có Domain, không được trả refresh token vào JavaScript trong chế độ này.
 */
@Injectable()
export class BrowserSessionService {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  isBrowser(request?: Request): boolean { return request?.headers["x-browser-session"] === "1"; }

  assertTrusted(request: Request): void {
    const origins = String(this.config.get("CORS_ORIGINS") ?? this.config.get("WEB_ORIGINS") ?? "").split(",").map(value => value.trim());
    if (!this.isBrowser(request) || !request.headers.origin || !origins.includes(request.headers.origin)) {
      throw new ForbiddenException({ code: "CSRF_REJECTED", message: "Nguồn yêu cầu xác thực không được phép.", details: [] });
    }
  }

  private get secure(): boolean { return this.config.get("NODE_ENV") === "production"; }
  private get name(): string { return this.secure ? "__Host-seminar-refresh" : "seminar-refresh"; }
  private get options(): CookieOptions {
    return { httpOnly: true, secure: this.secure, sameSite: this.config.get<"lax" | "strict" | "none">("BROWSER_COOKIE_SAME_SITE") ?? "lax", path: "/" };
  }

  refreshBody(body: { refreshToken?: unknown } | undefined, request?: Request): { refreshToken?: unknown } | undefined {
    if (!this.isBrowser(request)) return body;
    this.assertTrusted(request!);
    const cookies = (request!.headers.cookie ?? "").split(";").map(value => value.trim()).filter(value => value.startsWith(`${this.name}=`));
    const token = cookies.length === 1 ? cookies[0]!.slice(this.name.length + 1) : "";
    if (!/^(?:mfa-off\.)?[A-Za-z0-9_-]{64}$/.test(token)) throw new UnauthorizedException({ code: "INVALID_REFRESH_TOKEN", message: "Phiên làm mới không hợp lệ hoặc đã hết hạn.", details: [] });
    return { refreshToken: token };
  }

  send<T extends { refreshToken: string }>(pair: T, request?: Request, response?: Response): T | (Omit<T, "refreshToken"> & { refreshCookie: true }) {
    if (!this.isBrowser(request)) return pair;
    this.assertTrusted(request!);
    if (!response) throw new Error("Thiếu phản hồi HTTP cho cookie phiên");
    response.cookie(this.name, pair.refreshToken, { ...this.options, maxAge: Number(this.config.get("JWT_REFRESH_TTL_SECONDS") ?? 604800) * 1000 });
    const { refreshToken: _refreshToken, ...safe } = pair;
    void _refreshToken;
    return { ...safe, refreshCookie: true };
  }

  clear(response?: Response): void { response?.clearCookie(this.name, this.options); }
}
