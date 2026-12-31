import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Reflector } from "@nestjs/core";
import { PrismaService } from "../../prisma/prisma.service.js";
import type { CurrentUser, UserRole } from "../decorators/current-user.js";
import { AUTHORIZED_ROLES } from "../decorators/roles.decorator.js";
import { ERROR_CODES } from "../constants/error-codes.js";
import { SessionService } from "../session/session.service.js";
import { RuntimeCache } from "../services/runtime-cache.service.js";
import { REQUIRE_FRESH_USER } from "../decorators/require-fresh-user.decorator.js";
import { MfaService } from "../../modules/auth/mfa.service.js";
import { VneidProvider } from "../../modules/auth/vneid.provider.js";

interface AuthenticatedRequest {
  method?: string;
  originalUrl?: string;
  headers: {
    authorization?: string;
  };
  user?: CurrentUser;
}

interface AccessTokenPayload {
  sub?: unknown;
  sid?: unknown;
  tokenUse?: unknown;
  ver?: unknown;
  exp?: unknown;
  mfaVerified?: unknown;
}

function unauthorized(): UnauthorizedException {
  return new UnauthorizedException({
    statusCode: 401,
    code: ERROR_CODES.UNAUTHORIZED,
    message: "Đăng nhập hoặc access token hợp lệ là bắt buộc.",

  });
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(RuntimeCache) private readonly cache?: RuntimeCache,
    @Inject(SessionService) private readonly sessions?: SessionService,
    @Inject(MfaService) private readonly mfa?: MfaService,
    @Optional() @Inject(VneidProvider) private readonly vneid?: VneidProvider,
  ) {}

  /** Xác minh chữ ký và trạng thái tài khoản trước khi kiểm tra quyền đổi mật khẩu
   * Chỉ các handler được đánh dấu rõ mới cho phép phiên bắt buộc đổi mật khẩu tiếp tục
   * Phiên bản thiếu hoặc khác cơ sở dữ liệu bị từ chối để vô hiệu hóa access token cũ
   */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const [scheme, token, extra] = authorization?.trim().split(/\s+/) ?? [];

    if (scheme?.toLowerCase() !== "bearer" || !token || extra) {
      throw unauthorized();
    }

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<AccessTokenPayload>(token);
    } catch {
      throw unauthorized();
    }

    if (
      typeof payload.sub !== "string" || typeof payload.sid !== "string" || !payload.sid ||
      payload.tokenUse !== "access" ||
      !Number.isInteger(payload.ver) || typeof payload.exp !== "number"
    ) {
      throw unauthorized();
    }

    const userId = payload.sub;
    await this.sessions?.check(userId, payload.sid);
    if (Reflect.getMetadata("auth:heartbeat", context.getHandler())) return true;
    const readUser = () => this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        unitId: true,
        isActive: true,
        mustChangePassword: true,
        credentialVersion: true,
        vneidSubject: true,
        unit: { select: { isActive: true } },
      },
    });
    const controller = context.getClass();
    const freshUser = Reflect.getMetadata(REQUIRE_FRESH_USER, context.getHandler()) === true
      || (typeof controller === "function" && Reflect.getMetadata(REQUIRE_FRESH_USER, controller) === true);
    // Hook sau commit xóa quyền theo version dùng chung, kể cả ở replica khác.
    const cacheable = !freshUser && !/\/auth(?:\/|$)/.test(request.originalUrl ?? "");
    const user = cacheable && this.cache
      ? await this.cache.remember(`auth:${payload.sub}`, this.cache.ttl("auth"), readUser)
      : await readUser();

    if (!user?.isActive || user.credentialVersion !== payload.ver) {
      throw unauthorized();
    }

    const allowPasswordChange = Reflect.getMetadata("auth:allow-password-change", context.getHandler()) === true;
    const allowVneidLink = Reflect.getMetadata("auth:allow-vneid-link", context.getHandler()) === true;
    const allowMfaEnrollment = Reflect.getMetadata("auth:allow-mfa-enrollment", context.getHandler()) === true;

    if (user.mustChangePassword && !allowPasswordChange) {
      throw new ForbiddenException({ statusCode: 403, code: "PASSWORD_CHANGE_REQUIRED", message: "Bạn phải đổi mật khẩu trước khi tiếp tục." });
    }

    this.vneid?.assertAuthorized(user, allowVneidLink || allowPasswordChange || allowMfaEnrollment);

    await this.mfa?.assertAuthorized(user, allowMfaEnrollment || allowPasswordChange, payload.mfaVerified);

    if (user.role === "ADMIN" && user.unitId === null) {
      request.user = { id: user.id, role: "ADMIN", unitId: null, sid: payload.sid as string };
      return true;
    }

    if (
      user.role === "UNIT" &&
      user.unitId !== null &&
      user.unit?.isActive
    ) {
      request.user = { id: user.id, role: "UNIT", unitId: user.unitId, sid: payload.sid as string };
      return true;
    }

    throw unauthorized();
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      AUTHORIZED_ROLES,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles?.length) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.user && requiredRoles.includes(request.user.role)) {
      return true;
    }

    throw new ForbiddenException({
      statusCode: 403,
      code: ERROR_CODES.FORBIDDEN,
      message: "Bạn không có quyền thực hiện thao tác này.",

    });
  }
}
