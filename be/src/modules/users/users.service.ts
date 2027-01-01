import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../prisma/prisma.service.js";
import { ERROR_CODES } from "../../common/constants/error-codes.js";
import { AuditService } from "../../common/services/audit.service.js";
import type { CurrentUser } from "../../common/decorators/current-user.js";
import type { CreateUserDto } from "./dto/create-user.dto.js";
import type { UpdateUserDto } from "./dto/update-user.dto.js";
import { CredentialDispatchService } from "../notifications/credential-dispatch.service.js";
import { RuntimeCache } from "../../common/services/runtime-cache.service.js";
import { temporaryPassword as createTemporaryPassword } from "../../common/security/temporary-password.js";
import { VneidProvider } from "../auth/vneid.provider.js";
import { MfaService } from "../auth/mfa.service.js";
import {
  INPUT_LIMITS,
  isSafeIdentifierText,
  PHONE_REGEX,
  USERNAME_REGEX,
} from "../../common/validators/input-rules.js";

const BCRYPT_ROUNDS = 12;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const USER_SELECT = {
  id: true,
  username: true,
  fullName: true,
  email: true,
  phone: true,
  role: true,
  unitId: true,
  isActive: true,
  vneidSubject: true,
  vneidCitizenId: true,
  vneidFullName: true,
  vneidLevel: true,
  vneidLinkedAt: true,
  mustChangePassword: true,
  credentialsSentAt: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** Chỉ báo email đã xếp hàng khi có địa chỉ, kênh bật và payload đã được lưu. */
function credentialEmailStatus(email: string | null | undefined, queued: boolean, config?: ConfigService) {
  if (!email) return "NOT_REQUESTED" as const;
  return queued && config?.get<boolean>("EMAIL_ENABLED") === true ? "QUEUED" as const : "NOT_CONFIGURED" as const;
}

function badRequest(field: string, message: string) {
  return new BadRequestException({
    statusCode: 400,
    code: "VALIDATION_ERROR",
    message: "Dữ liệu gửi lên không hợp lệ.",
    details: [{ field, messages: [message] }],
  });
}

function userNotFound() {
  return new NotFoundException({
    statusCode: 404,
    code: "USER_NOT_FOUND",
    message: "Không tìm thấy tài khoản.",
    details: [],
  });
}

function unitAccountExists(message = "Đơn vị đã có tài khoản UNIT đang hoạt động.") {
  return new ConflictException({
    statusCode: 409,
    code: "UNIT_ACCOUNT_EXISTS",
    message,
    details: [],
  });
}

function vneidTaken() {
  return new ConflictException({
    statusCode: 409,
    code: "VNEID_ALREADY_LINKED",
    message: "Tài khoản VNeID này đã được liên kết với một tài khoản khác.",
    details: [],
  });
}

function userAlreadyExists() {
  return new ConflictException({
    statusCode: 409,
    code: ERROR_CODES.CONFLICT,
    message: "Username, email hoặc đơn vị đã được sử dụng.",
    details: [],
  });
}

function usernameTaken() {
  return new ConflictException({
    statusCode: 409,
    code: ERROR_CODES.USERNAME_TAKEN,
    message: "Tên đăng nhập đã được sử dụng.",
    details: [],
  });
}

function emailTaken() {
  return new ConflictException({
    statusCode: 409,
    code: ERROR_CODES.CONFLICT,
    message: "Email đã được sử dụng.",
    details: [],
  });
}

function selfModification() {
  return new UnprocessableEntityException({
    statusCode: 422,
    code: ERROR_CODES.BUSINESS_RULE_VIOLATION,
    message: "Không thể tự khóa tài khoản hoặc tự hạ quyền chính mình.",
    details: [],
  });
}

/** Báo lỗi khi thao tác sẽ làm hệ thống không còn ADMIN đang hoạt động
 * Mã kỹ thuật ổn định để FE phân biệt với lỗi xác thực hoặc dữ liệu trường
 */
function lastAdmin() {
  return new UnprocessableEntityException({ statusCode: 422, code: "LAST_ADMIN", message: "Phải giữ ít nhất một quản trị viên đang hoạt động.", details: [] });
}

function isUniqueError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

/** Chuyển tham số phân trang thành số nguyên trong giới hạn để tránh truy vấn quá lớn
 * Thiếu tham số dùng trang 1 và 20 dòng, giá trị sai trả lỗi trường tiếng Việt
 */
function parsePagination(pageValue?: string, sizeValue?: string) {
  const page = pageValue === undefined ? 1 : Number(pageValue);
  const pageSize = sizeValue === undefined ? 20 : Number(sizeValue);

  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    throw badRequest("pagination", "page phải từ 1; pageSize từ 1 đến 100.");
  }

  return { page, pageSize };
}

/** Lọc các thuộc tính có giá trị để DTO chưa được gửi không bị xem là yêu cầu sửa
 * Đầu ra là tên trường phục vụ allowlist theo vai trò
 */
function suppliedKeys(dto: object): string[] {
  return Object.entries(dto)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(ConfigService) private readonly config?: ConfigService,
    @Optional() @Inject(AuditService) private readonly audit?: AuditService,
    @Optional() @Inject(CredentialDispatchService) private readonly credentials?: CredentialDispatchService,
    @Optional() @Inject(RuntimeCache) private readonly cache?: RuntimeCache,
    @Optional() @Inject(VneidProvider) private readonly vneid?: VneidProvider,
    @Optional() @Inject(MfaService) private readonly mfa?: MfaService,
  ) {}

  /** Liệt kê tài khoản với bộ lọc được xác thực và thứ tự ổn định có ID
   * Chỉ ADMIN được gọi route; kết quả chọn hồ sơ công khai và tên đơn vị để FE hiển thị
   */
  async findAll(query: {
    page?: string;
    pageSize?: string;
    role?: string;
    unitId?: string;
    isActive?: string;
    q?: string;
  }) {
    const { page, pageSize } = parsePagination(query.page, query.pageSize);

    if (query.role && !["ADMIN", "UNIT"].includes(query.role)) {
      throw badRequest("role", "Role chỉ được là ADMIN hoặc UNIT.");
    }

    // Kiểm UUID trước truy vấn để tránh phản hồi lỗi cơ sở dữ liệu cho đầu vào sai
    if (query.unitId && !UUID_PATTERN.test(query.unitId)) {
      throw badRequest("unitId", "unitId phải là UUID hợp lệ.");
    }
    const q = query.q?.trim();
    if (q && q.length > 100) throw badRequest("q", "Từ khóa tìm kiếm tối đa 100 ký tự.");

    let isActive: boolean | undefined;
    if (query.isActive !== undefined) {
      if (!["true", "false"].includes(query.isActive)) {
        throw badRequest("isActive", "isActive chỉ được là true hoặc false.");
      }
      isActive = query.isActive === "true";
    }

    const where = {
      ...(query.role ? { role: query.role } : {}),
      ...(query.unitId ? { unitId: query.unitId } : {}),
      ...(isActive !== undefined ? { isActive } : {}),
      ...(q ? { OR: [{ username: { contains: q, mode: "insensitive" as const } }, { fullName: { contains: q, mode: "insensitive" as const } }, { email: { contains: q, mode: "insensitive" as const } }] } : {}),
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          ...USER_SELECT,
          unit: {
            select: { id: true, code: true, name: true, unitType: true },
          },
        },
      }),
    ]);

    return { items, page, pageSize, total };
  }

  /** Trả hồ sơ của bất kỳ tài khoản cho ADMIN hoặc chính mình cho UNIT
   * ID ngoài quyền được trả 404, phản hồi không chứa hash hay phiên bản xác thực
   */
  async findOne(id: string, currentUser: CurrentUser) {
    if (currentUser.role !== "ADMIN" && currentUser.id !== id) {
      throw userNotFound();
    }

    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        ...USER_SELECT,
        unit: {
          select: {
            id: true,
            code: true,
            name: true,
            unitType: true,
            isActive: true,
          },
        },
      },
    });

    if (!user) throw userNotFound();
    return user;
  }

  /** Tạo tài khoản, băm mật khẩu ban đầu và xếp email trong cùng giao dịch
   * Tài khoản mới luôn phải đổi mật khẩu; API chỉ trả hồ sơ và trạng thái gửi
   */
  async create(dto: CreateUserDto, actorId?: string) {
    const rawUsername = typeof dto.username === "string" ? dto.username.toLowerCase() : "";
    const fullName = dto.fullName?.trim();

    if (!rawUsername || !USERNAME_REGEX.test(rawUsername)) {
      throw badRequest("username", "Tên đăng nhập phải có 3–64 ký tự chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang và không có dấu cách.");
    }
    const username = rawUsername;
    if (!fullName || [...fullName].length < INPUT_LIMITS.FULL_NAME_MIN || [...fullName].length > INPUT_LIMITS.FULL_NAME_MAX || !isSafeIdentifierText(fullName)) {
      throw badRequest("fullName", "Họ và tên phải có từ 2 đến 100 ký tự và không chứa thẻ HTML hoặc biểu tượng cảm xúc.");
    }
    const rawPhone = dto.phone ?? null;
    if (rawPhone !== null && rawPhone !== "" && !PHONE_REGEX.test(rawPhone)) {
      throw badRequest("phone", "Số điện thoại phải gồm đúng 10 chữ số và không được toàn số 0.");
    }
    if (!["ADMIN", "UNIT"].includes(dto.role)) {
      throw badRequest("role", "Role chỉ được là ADMIN hoặc UNIT.");
    }

    if (dto.role === "ADMIN" && dto.unitId) {
      throw badRequest("unitId", "Tài khoản ADMIN không được gắn đơn vị.");
    }

    const unitId = dto.role === "ADMIN" ? null : (dto.unitId ?? null);

    if (dto.role === "UNIT" && !unitId) {
      throw badRequest("unitId", "Tài khoản UNIT phải có unitId.");
    }

    if (unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId },
        select: { id: true, isActive: true },
      });

      if (!unit || !unit.isActive) {
        throw badRequest("unitId", "Đơn vị không tồn tại hoặc đang bị khóa.");
      }

      const assignedUser = await this.prisma.user.findFirst({
        where: { unitId, isActive: true },
        select: { id: true },
      });

      if (assignedUser) throw unitAccountExists();
    }

    // Kiểm tra trước để trả mã lỗi rõ ràng khi driver không kèm tên cột
    const sameUsername = await this.prisma.user.findUnique({
      where: { username },
      select: { id: true },
    });
    if (sameUsername) throw usernameTaken();
    const legacyUsername = await this.prisma.user.findFirst({ where: { username: { equals: username, mode: "insensitive" } }, select: { id: true } });
    if (legacyUsername) throw usernameTaken();

    const email = dto.email?.trim().toLowerCase() || null;
    if (email) {
      const sameEmail = await this.prisma.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (sameEmail) throw emailTaken();
      const legacyEmail = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
      if (legacyEmail) throw emailTaken();
    }

    const vneidSubject = dto.vneidSubject?.trim() || null;
    const vneidProfile = vneidSubject ? this.vneid?.verifyDemoIdentity(vneidSubject) ?? null : null;
    if (vneidSubject && !vneidProfile) {
      throw badRequest("vneidSubject", "Tài khoản VNeID mô phỏng không hợp lệ hoặc cổng VNeID đang tắt.");
    }
    if (vneidProfile) {
      const sameVneid = await this.prisma.user.findFirst({
        where: { OR: [{ vneidSubject: vneidProfile.subject }, { vneidCitizenId: vneidProfile.citizenId }] },
        select: { id: true },
      });
      if (sameVneid) throw vneidTaken();
    }

    const temporaryPassword = createTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_ROUNDS);
    const now = new Date();

    try {
      const { user, credentialQueued } = await this.prisma.$transaction(async (tx) => {
        if (unitId) {
          // Khóa dòng đơn vị rồi kiểm lại trạng thái để không cấp tài khoản vào đơn vị vừa bị khóa
          await tx.$executeRaw`SELECT 1 FROM "units" WHERE "id" = ${unitId}::uuid FOR UPDATE`;
          const currentUnit = await tx.unit.findUnique({ where: { id: unitId }, select: { isActive: true } });
          if (!currentUnit?.isActive) throw badRequest("unitId", "Đơn vị không tồn tại hoặc đang bị khóa.");
        }
        const created = await tx.user.create({
        data: {
          id: randomUUID(),
          username,
          passwordHash,
          mustChangePassword: true,
          fullName,
          email,
          phone: dto.phone?.trim() || null,
          role: dto.role,
          unitId,
          isActive: true,
          ...(vneidProfile
            ? {
                vneidSubject: vneidProfile.subject,
                vneidCitizenId: vneidProfile.citizenId,
                vneidFullName: vneidProfile.fullName,
                vneidLevel: vneidProfile.level,
                vneidLinkedAt: now,
              }
            : {}),
          createdAt: now,
          updatedAt: now,
        },
        select: USER_SELECT,
        });
        // Tạo payload mã hóa và hàng đợi cùng giao dịch user; lỗi DB phải hoàn tác cả hai phía
        const credentialQueued = await this.credentials?.enqueue(tx, { userId: created.id, version: 0, username, password: temporaryPassword, email });
        await this.audit?.record({ actorId: actorId ?? null, action: "USER_CREATED", entity: "User", entityId: created.id, after: created }, tx);
        return { user: created, credentialQueued: !!credentialQueued };
      });

      await this.cache?.invalidateUser(user.id);
      return { ...user, credentialsSentAt: null, credentialEmailStatus: credentialEmailStatus(email, credentialQueued, this.config) };
    } catch (error) {
      if (isUniqueError(error)) throw userAlreadyExists();
      throw error;
    }
  }

  /** Sửa thông tin liên hệ; vai trò và đơn vị không được thay đổi sau khi tạo.
   * UNIT chỉ sửa chính mình, mọi cập nhật vẫn khóa tài khoản và ghi audit.
   */
  async update(id: string, currentUser: CurrentUser, dto: UpdateUserDto) {
    const isAdmin = currentUser.role === "ADMIN";

    if (!isAdmin && currentUser.id !== id) throw userNotFound();

    const allowedFields = ["fullName", "email", "phone"];

    const supplied = suppliedKeys(dto);

    if (
      !isAdmin &&
      supplied.some((field) => ["role", "unitId", "isActive"].includes(field))
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        code: "FORBIDDEN",
        message: "Bạn không được tự thay đổi quyền hoặc đơn vị",
        details: [],
      });
    }

    if (
      supplied.length === 0 ||
      supplied.some((field) => !allowedFields.includes(field))
    ) {
      throw badRequest("body", "Không có dữ liệu hợp lệ để cập nhật.");
    }

    if (dto.fullName !== undefined) {
      const trimmedName = dto.fullName.trim();
      if (!trimmedName || [...trimmedName].length < INPUT_LIMITS.FULL_NAME_MIN || [...trimmedName].length > INPUT_LIMITS.FULL_NAME_MAX || !isSafeIdentifierText(trimmedName)) {
        throw badRequest("fullName", "Họ và tên phải có từ 2 đến 100 ký tự và không chứa thẻ HTML hoặc biểu tượng cảm xúc.");
      }
    }
    if (dto.phone !== undefined && dto.phone !== null && dto.phone !== "" && !PHONE_REGEX.test(dto.phone)) {
      throw badRequest("phone", "Số điện thoại phải gồm đúng 10 chữ số và không được toàn số 0.");
    }

    const existing = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, role: true, unitId: true },
    });

    if (!existing) throw userNotFound();

    const data: {
      fullName?: string;
      email?: string | null;
      phone?: string | null;
      updatedAt: Date;
    } = { updatedAt: new Date() };

    if (dto.fullName !== undefined) data.fullName = dto.fullName.trim();
    if (dto.email !== undefined) {
      const email = dto.email?.trim().toLowerCase() || null;
      if (email) {
        const sameEmail = await this.prisma.user.findUnique({
          where: { email },
          select: { id: true },
        });
        if (sameEmail && sameEmail.id !== id) throw emailTaken();
        const legacyEmail = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" }, NOT: { id } }, select: { id: true } });
        if (legacyEmail) throw emailTaken();
      }
      data.email = email;
    }
    if (dto.phone !== undefined) data.phone = dto.phone?.trim() || null;

    // Trạng thái chỉ đi qua route riêng để cùng lúc thu hồi phiên và ghi audit
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "users" WHERE "id" = ${id}::uuid FOR UPDATE`;
        const before = await tx.user.findUnique({ where: { id }, select: USER_SELECT });
        if (!before) throw userNotFound();
        const updated = await tx.user.update({
          where: { id }, data, select: USER_SELECT,
        });
        // Email mới hoặc trạng thái khóa khiến payload cấp trước đó không còn đúng người nhận
        if (data.email !== undefined && data.email !== before.email) await this.credentials?.cancelForUser(tx, id, data.updatedAt);
        await this.audit?.record({ actorId: currentUser.id, action: "USER_UPDATED", entity: "User", entityId: id, before, after: updated }, tx);
        return updated;
      }).then(async result => { await this.cache?.invalidateUser(id); return result; });
    } catch (error) {
      if (isUniqueError(error)) throw userAlreadyExists();
      throw error;
    }
  }

  /** Đặt lại mật khẩu ban đầu, thu hồi refresh và tăng phiên bản access trong giao dịch
   * Tài khoản không tồn tại trả lỗi, tài khoản thành công phải đổi mật khẩu khi đăng nhập lại
   * id là tài khoản đích và actorId dùng audit; phản hồi không chứa mật khẩu hoặc bản băm
   * Chờ cùng khóa user với worker gửi credential, giữ ngân sách 30 giây lớn hơn lượt gửi tối đa 20 giây
   * Reset thắng thì hủy claim cũ, gửi đã bắt đầu thì reset chỉ tăng phiên bản sau khi worker nhả khóa
   */
  async resetPassword(id: string, actorId?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!user) throw userNotFound();

    const temporaryPassword = createTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_ROUNDS);
    const now = new Date();

    const delivery = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "users" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const before = await tx.user.findUnique({ where: { id }, select: USER_SELECT });
      if (!before) throw userNotFound();
      const versionRow = await tx.user.findUnique({ where: { id }, select: { credentialVersion: true } });
      await this.credentials?.cancelForUser(tx, id, now);
      const updated = await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          mustChangePassword: true,
          credentialsSentAt: null,
          // Tăng phiên bản để access token phát trước khi đặt lại bị từ chối ngay
          credentialVersion: { increment: 1 },
          passwordChangedAt: now,
          updatedAt: now,
        },
        select: USER_SELECT,
      });

      await tx.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.webPushSubscription.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } });
      const credentialQueued = await this.credentials?.enqueue(tx, { userId: id, version: (versionRow?.credentialVersion ?? 0) + 1, username: before.username, password: temporaryPassword, email: before.email });
      await this.audit?.record({ actorId: actorId ?? null, action: "USER_PASSWORD_RESET", entity: "User", entityId: id, before, after: updated }, tx);
      return { username: before.username, email: before.email, credentialQueued: !!credentialQueued };
    }, { timeout: 30_000, maxWait: 10_000 });

    await this.cache?.invalidateUser(id);
    return { userId: id, username: delivery.username, email: delivery.email, mustChangePassword: true, credentialsSentAt: null,
      credentialEmailStatus: credentialEmailStatus(delivery.email, delivery.credentialQueued, this.config) };
  }

  /** Đổi trạng thái tài khoản dưới khóa chung cho ADMIN và thu hồi toàn bộ phiên khi khóa
   * Khóa subscription sau khi khóa tài khoản; mở lại không khôi phục phiên hay thiết bị cũ
   */
  async updateStatus(id: string, isActive: boolean, currentUser: CurrentUser) {
    if (typeof isActive !== "boolean") {
      throw badRequest("isActive", "isActive phải là true hoặc false.");
    }

    if (currentUser.id === id && !isActive) throw selfModification();

    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!user) throw userNotFound();

    const now = new Date();

    // Tăng thời gian chờ để request cạnh tranh có thể tuần tự hóa qua khóa PostgreSQL và nhận đúng lỗi LAST_ADMIN
    // Nếu dùng timeout mặc định, transaction thứ hai có thể bị Prisma hủy trước khi kiểm tra được số ADMIN còn hoạt động
    return this.prisma.$transaction(async (tx) => {
      if (!isActive) await tx.$executeRaw`SELECT pg_advisory_xact_lock(417004)`;
      await tx.$executeRaw`SELECT 1 FROM "users" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const before = await tx.user.findUnique({ where: { id }, select: USER_SELECT });
      if (!before) throw userNotFound();
      if (!isActive && before.role === "ADMIN" && before.isActive) {
        const activeAdmins = await tx.user.count({ where: { role: "ADMIN", isActive: true } });
        if (activeAdmins <= 1) throw lastAdmin();
      }
      if (isActive && !before.isActive && before.role === "UNIT" && before.unitId) {
        await tx.$executeRaw`SELECT 1 FROM "units" WHERE "id" = ${before.unitId}::uuid FOR UPDATE`;
        const activePeer = await tx.user.findFirst({
          where: { unitId: before.unitId, isActive: true, NOT: { id } },
          select: { id: true },
        });
        if (activePeer) {
          throw unitAccountExists("Đơn vị này đang có người phụ trách khác hoạt động. Hãy dùng chức năng Bàn giao người phụ trách để chuyển đổi.");
        }
      }
      const updated = await tx.user.update({
        where: { id },
        data: { isActive, updatedAt: now, ...(!isActive && before.isActive ? { credentialVersion: { increment: 1 } } : {}) },
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          unitId: true,
          isActive: true,
          updatedAt: true,
        },
      });

      if (!isActive) {
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.webPushSubscription.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } });
        await this.credentials?.cancelForUser(tx, id, now);
      }
      await this.audit?.record({ actorId: currentUser.id, action: isActive ? "USER_ACTIVATED" : "USER_DEACTIVATED", entity: "User", entityId: id, before, after: updated }, tx);
      return updated;
    }, { timeout: 10000 }).then(async result => { await this.cache?.invalidateUser(id); return result; });
  }

  /** Liên kết hoặc gỡ liên kết tài khoản VNeID mô phỏng vào một tài khoản hệ thống.
   * Mỗi hồ sơ VNeID chỉ được gắn cho duy nhất một tài khoản tại cùng thời điểm.
   * Tài khoản đang hoàn tất khởi tạo lần đầu chỉ được tự liên kết cho chính mình; khi chính sách bắt buộc VNeID,
   * người dùng đơn vị sau khi đã liên kết không tự gỡ hoặc tự đổi sang VNeID khác (chỉ ADMIN mới đổi/gỡ).
   */
  async linkVneid(id: string, currentUser: CurrentUser, subject: string | null) {
    if (currentUser.role !== "ADMIN" && currentUser.id !== id) throw userNotFound();
    if (currentUser.id !== id) {
      const actor = await this.prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { id: true, role: true, mustChangePassword: true, vneidSubject: true },
      });
      if (actor) {
        if (actor.mustChangePassword) {
          throw new ForbiddenException({ statusCode: 403, code: "PASSWORD_CHANGE_REQUIRED", message: "Bạn phải đổi mật khẩu trước khi tiếp tục.", details: [] });
        }
        this.vneid?.assertAuthorized(actor, false);
        await this.mfa?.assertAuthorized({ id: actor.id, role: actor.role }, false, true);
      }
    }
    const normalized = subject?.trim() || null;
    const profile = normalized ? this.vneid?.verifyDemoIdentity(normalized) ?? null : null;
    if (normalized && !profile) {
      throw badRequest("subject", "Tài khoản VNeID mô phỏng không hợp lệ hoặc cổng VNeID đang tắt.");
    }
    const now = new Date();
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "users" WHERE "id" = ${id}::uuid FOR UPDATE`;
        const before = await tx.user.findUnique({ where: { id }, select: USER_SELECT });
        if (!before) throw userNotFound();
        if (currentUser.role !== "ADMIN" && this.vneid?.isRequiredForRole(currentUser.role)) {
          if (!profile) {
            throw new ForbiddenException({ statusCode: 403, code: "VNEID_UNLINK_ADMIN_ONLY", message: "Chính sách yêu cầu tài khoản luôn duy trì liên kết VNeID cá nhân. Liên hệ quản trị viên nếu cần thay đổi.", details: [] });
          }
          if (before.vneidSubject && before.vneidSubject !== profile.subject) {
            throw new ForbiddenException({ statusCode: 403, code: "VNEID_CHANGE_ADMIN_ONLY", message: "Tài khoản đã gắn định danh VNeID cá nhân. Liên hệ quản trị viên nếu cần thay đổi.", details: [] });
          }
        }
        if (profile) {
          const conflict = await tx.user.findFirst({
            where: {
              OR: [{ vneidSubject: profile.subject }, { vneidCitizenId: profile.citizenId }],
              NOT: { id },
            },
            select: { id: true },
          });
          if (conflict) throw vneidTaken();
        }
        const after = await tx.user.update({
          where: { id },
          data: profile
            ? {
                vneidSubject: profile.subject,
                vneidCitizenId: profile.citizenId,
                vneidFullName: profile.fullName,
                vneidLevel: profile.level,
                vneidLinkedAt: now,
                updatedAt: now,
              }
            : {
                vneidSubject: null,
                vneidCitizenId: null,
                vneidFullName: null,
                vneidLevel: null,
                vneidLinkedAt: null,
                updatedAt: now,
              },
          select: USER_SELECT,
        });
        await this.audit?.record({
          actorId: currentUser.id,
          action: profile ? "VNEID_LINKED" : "VNEID_UNLINKED",
          entity: "User",
          entityId: id,
          before: { vneidSubject: before.vneidSubject, vneidCitizenId: before.vneidCitizenId, vneidFullName: before.vneidFullName },
          after: { vneidSubject: after.vneidSubject, vneidCitizenId: after.vneidCitizenId, vneidFullName: after.vneidFullName, vneidLevel: after.vneidLevel },
        }, tx);
        return after;
      });
      await this.cache?.invalidateUser(id);
      return updated;
    } catch (error) {
      if (isUniqueError(error)) throw vneidTaken();
      throw error;
    }
  }
}
