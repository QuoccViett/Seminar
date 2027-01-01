import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../prisma/prisma.service.js";
import { RuntimeCache } from "../../common/services/runtime-cache.service.js";
import { ERROR_CODES } from "../../common/constants/error-codes.js";
import { AuditService } from "../../common/services/audit.service.js";
import { temporaryPassword as createTemporaryPassword } from "../../common/security/temporary-password.js";
import { CredentialDispatchService } from "../notifications/credential-dispatch.service.js";
import { VneidProvider } from "../auth/vneid.provider.js";
import { UNIT_TYPES, UNIT_TYPE_MESSAGE } from "./unit-types.js";
import type { CurrentUser } from "../../common/decorators/current-user.js";
import type { CreateUnitDto } from "./dto/create-unit.dto.js";
import type { UpdateUnitDto } from "./dto/update-unit.dto.js";
import type { HandoverUnitDto } from "./dto/handover-unit.dto.js";
import {
  INPUT_LIMITS,
  isSafeIdentifierText,
  PHONE_REGEX,
  UNIT_CODE_REGEX,
  USERNAME_REGEX,
} from "../../common/validators/input-rules.js";

const BCRYPT_ROUNDS = 12;

const ACTIVE_USER_SUMMARY_SELECT = {
  id: true,
  username: true,
  fullName: true,
  email: true,
  phone: true,
  isActive: true,
  vneidSubject: true,
  vneidCitizenId: true,
  vneidFullName: true,
  vneidLevel: true,
  vneidLinkedAt: true,
} as const;

const UNIT_SELECT = {
  id: true,
  code: true,
  name: true,
  unitType: true,
  sortOrder: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

function badRequest(field: string, message: string) {
  return new BadRequestException({
    statusCode: 400,
    code: "VALIDATION_ERROR",
    message: "Dữ liệu gửi lên không hợp lệ.",
    details: [{ field, messages: [message] }],
  });
}

function notFound() {
  return new NotFoundException({
    statusCode: 404,
    code: "UNIT_NOT_FOUND",
    message: "Không tìm thấy đơn vị.",
    details: [],
  });
}

function codeTaken() {
  return new ConflictException({
    statusCode: 409,
    code: ERROR_CODES.UNIT_CODE_TAKEN,
    message: "Mã đơn vị đã tồn tại.",
    details: [],
  });
}

function isUniqueError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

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

/** Kiểm tra loại đơn vị trước khi chạm ràng buộc SQL để trả lỗi trường bằng tiếng Việt
 * Giá trị rỗng biểu thị loại chưa được gán; giá trị khác phải khớp đúng CHECK của PostgreSQL
 */
function assertUnitType(value: string | null | undefined): void {
  if (value === undefined || value === null) return;
  if (!(UNIT_TYPES as readonly string[]).includes(value)) {
    throw badRequest("unitType", UNIT_TYPE_MESSAGE);
  }
}

/** Lấy các trường thật sự được gửi để DTO có thuộc tính undefined không bị xem là yêu cầu sửa
 * Đầu vào là DTO đã qua validation, đầu ra là danh sách khóa dùng để áp allowlist
 */
function suppliedKeys(dto: object): string[] {
  return Object.entries(dto)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
}

@Injectable()
export class UnitsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(AuditService) private readonly audit?: AuditService,
    @Optional() @Inject(RuntimeCache) private readonly cache?: RuntimeCache,
    @Optional() @Inject(ConfigService) private readonly config?: ConfigService,
    @Optional() @Inject(CredentialDispatchService) private readonly credentials?: CredentialDispatchService,
    @Optional() @Inject(VneidProvider) private readonly vneid?: VneidProvider,
  ) {}

  /** Liệt kê đơn vị theo quyền và bộ lọc, đồng thời phân trang bằng thứ tự có ID phân giải trùng
   * UNIT chỉ nhận đơn vị của mình; ADMIN có thể tìm mã hoặc tên và lọc trạng thái hay loại
   */
  async findAll(
    currentUser: CurrentUser,
    query: {
      page?: string;
      pageSize?: string;
      unitType?: string;
      isActive?: string;
      q?: string;
    },
  ) {
    if (currentUser.role === "UNIT") {
      if (!currentUser.unitId) throw notFound();
      const unit = await this.prisma.unit.findUnique({
        where: { id: currentUser.unitId },
        select: UNIT_SELECT,
      });
      if (!unit) throw notFound();
      return { items: [unit], page: 1, pageSize: 1, total: 1 };
    }

    const { page, pageSize } = parsePagination(query.page, query.pageSize);
    assertUnitType(query.unitType || undefined);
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
      ...(query.unitType ? { unitType: query.unitType } : {}),
      ...(isActive !== undefined ? { isActive } : {}),
      ...(q ? { OR: [{ code: { contains: q, mode: "insensitive" as const } }, { name: { contains: q, mode: "insensitive" as const } }] } : {}),
    };

    const [total, rawItems] = await this.prisma.$transaction([
      this.prisma.unit.count({ where }),
      this.prisma.unit.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
        select: {
          ...UNIT_SELECT,
          users: {
            where: { isActive: true },
            take: 1,
            select: ACTIVE_USER_SUMMARY_SELECT,
          },
          _count: { select: { users: true } },
        },
      }),
    ]);

    const items = rawItems.map(({ users, _count, ...unit }) => ({
      ...unit,
      ...(users !== undefined ? { activeUser: users[0] ?? null } : {}),
      ...(_count !== undefined ? { accountCount: _count.users } : {}),
    }));

    return { items, page, pageSize, total };
  }

  /** Trả chi tiết đơn vị khi người gọi là ADMIN hoặc UNIT của chính đơn vị đó
   * Trả 404 cho đơn vị khác để không tiết lộ sự tồn tại của dữ liệu ngoài quyền
   */
  async findOne(id: string, currentUser: CurrentUser) {
    if (currentUser.role === "UNIT" && currentUser.unitId !== id) {
      throw notFound();
    }

    const unit = await this.prisma.unit.findUnique({
      where: { id },
      select: UNIT_SELECT,
    });

    if (!unit) throw notFound();
    return unit;
  }

  /** Tạo đơn vị đã chuẩn hóa và ghi audit trong cùng giao dịch
   * Trùng mã kể cả khi hai request chạy đồng thời được ánh xạ thành lỗi 409 an toàn
   */
  async create(dto: CreateUnitDto, actorId?: string) {
    const code = typeof dto.code === "string" ? dto.code : "";
    const name = dto.name?.trim();

    if (!code || !UNIT_CODE_REGEX.test(code)) {
      throw badRequest("code", "Mã đơn vị chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang, tối đa 64 ký tự và không có dấu cách.");
    }
    if (!name || [...name].length < INPUT_LIMITS.UNIT_NAME_MIN || [...name].length > INPUT_LIMITS.UNIT_NAME_MAX || !isSafeIdentifierText(name)) {
      throw badRequest("name", "Tên đơn vị phải từ 2 đến 255 ký tự và không chứa thẻ HTML hoặc biểu tượng cảm xúc.");
    }

    if (
      dto.sortOrder !== undefined &&
      (!Number.isInteger(dto.sortOrder) || dto.sortOrder < 0)
    ) {
      throw badRequest("sortOrder", "sortOrder phải là số nguyên không âm.");
    }

    const duplicate = await this.prisma.unit.findUnique({
      where: { code },
      select: { id: true },
    });
    if (duplicate) throw codeTaken();

    const unitType = dto.unitType?.trim() || null;
    assertUnitType(unitType);

    const now = new Date();

    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.unit.create({
        data: {
          id: randomUUID(),
          code,
          name,
          unitType,
          sortOrder: dto.sortOrder ?? 0,
          isActive: dto.isActive ?? true,
          createdAt: now,
          updatedAt: now,
        },
        select: UNIT_SELECT,
        });
        await this.audit?.record({ actorId: actorId ?? null, action: "UNIT_CREATED", entity: "Unit", entityId: created.id, after: created }, tx);
        return created;
      });
    } catch (error) {
      if (isUniqueError(error)) throw codeTaken();
      throw error;
    }
  }

  /** Sửa các trường đơn vị được phép và lưu snapshot trước/sau vào audit cùng giao dịch
   * Khóa đơn vị chỉ đổi cờ hoạt động, giữ nguyên hồ sơ và các quan hệ lịch sử
   */
  async update(id: string, dto: UpdateUnitDto, actorId?: string) {
    const allowedFields = ["code", "name", "unitType", "sortOrder", "isActive"];
    const fields = suppliedKeys(dto);

    if (
      fields.length === 0 ||
      fields.some((field) => !allowedFields.includes(field))
    ) {
      throw badRequest("body", "Không có dữ liệu hợp lệ để cập nhật.");
    }

    if (dto.code !== undefined && !UNIT_CODE_REGEX.test(dto.code)) {
      throw badRequest("code", "Mã đơn vị chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang, tối đa 64 ký tự và không có dấu cách.");
    }
    if (dto.name !== undefined) {
      const trimmedName = dto.name.trim();
      if (!trimmedName || [...trimmedName].length < INPUT_LIMITS.UNIT_NAME_MIN || [...trimmedName].length > INPUT_LIMITS.UNIT_NAME_MAX || !isSafeIdentifierText(trimmedName)) {
        throw badRequest("name", "Tên đơn vị phải từ 2 đến 255 ký tự và không chứa thẻ HTML hoặc biểu tượng cảm xúc.");
      }
    }
    if (
      dto.sortOrder !== undefined &&
      (!Number.isInteger(dto.sortOrder) || dto.sortOrder < 0)
    ) {
      throw badRequest("sortOrder", "sortOrder phải là số nguyên không âm.");
    }

    const existing = await this.prisma.unit.findUnique({
      where: { id },
      select: UNIT_SELECT,
    });
    if (!existing) throw notFound();

    if (dto.code !== undefined) {
      const duplicate = await this.prisma.unit.findUnique({
        where: { code: dto.code.trim() },
        select: { id: true },
      });
      if (duplicate && duplicate.id !== id) throw codeTaken();
    }

    const data: {
      code?: string;
      name?: string;
      unitType?: string | null;
      sortOrder?: number;
      isActive?: boolean;
      updatedAt: Date;
    } = { updatedAt: new Date() };

    if (dto.code !== undefined) data.code = dto.code.trim();
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.unitType !== undefined) {
      const unitType = dto.unitType?.trim() || null;
      assertUnitType(unitType);
      data.unitType = unitType;
    }
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "units" WHERE "id" = ${id}::uuid FOR UPDATE`;
        const before = await tx.unit.findUnique({ where: { id }, select: UNIT_SELECT });
        if (!before) throw notFound();
        const updated = await tx.unit.update({
        where: { id },
        data,
        select: UNIT_SELECT,
        });
        if (dto.isActive === false && before.isActive) {
          // Tăng phiên bản và thu hồi thiết bị của toàn bộ tài khoản UNIT đang thuộc đơn vị để mở lại không hồi sinh phiên cũ
          const accounts = await tx.user.findMany({ where: { unitId: id }, select: { id: true } });
          const accountIds = accounts.map((account) => account.id);
          if (accountIds.length > 0) {
            await tx.user.updateMany({ where: { id: { in: accountIds } }, data: { credentialVersion: { increment: 1 }, updatedAt: data.updatedAt } });
            await tx.refreshToken.updateMany({ where: { userId: { in: accountIds }, revokedAt: null }, data: { revokedAt: data.updatedAt } });
            await tx.webPushSubscription.updateMany({ where: { userId: { in: accountIds }, revokedAt: null }, data: { revokedAt: data.updatedAt } });
          }
        }
        await this.audit?.record({ actorId: actorId ?? null, action: "UNIT_UPDATED", entity: "Unit", entityId: id, before, after: updated }, tx);
        return updated;
      }).then(async result => {
        if (dto.isActive !== undefined && this.cache) {
          const users = await this.prisma.user.findMany({ where: { unitId: id }, select: { id: true } });
          await Promise.all(users.map(user => this.cache!.invalidateUser(user.id)));
        }
        await this.cache?.invalidateBusiness();
        return result;
      });
    } catch (error) {
      if (isUniqueError(error)) throw codeTaken();
      throw error;
    }
  }

  /** Liệt kê tài khoản thuộc đơn vị theo quyền đọc đơn vị, chỉ chọn dữ liệu hồ sơ an toàn
   * Đơn vị không tồn tại hoặc khác đơn vị của UNIT đều nhận 404
   */
  async findUsers(id: string, currentUser: CurrentUser) {
    if (currentUser.role === "UNIT" && currentUser.unitId !== id) {
      throw notFound();
    }

    const unit = await this.prisma.unit.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!unit) throw notFound();

    const items = await this.prisma.user.findMany({
      where: { unitId: id },
      orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
      select: {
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
        lastLoginAt: true,
      },
    });

    return { items, total: items.length };
  }

  /** Bàn giao quyền phụ trách đơn vị trong 1 transaction nguyên tử:
   * - Khóa tài khoản cán bộ đang hoạt động (thu hồi toàn bộ phiên, thiết bị và lịch gửi credential cũ)
   * - Đồng thời cấp tài khoản mới (mode=NEW_ACCOUNT) hoặc mở lại tài khoản cán bộ cũ của đơn vị (mode=REACTIVATE_EXISTING)
   * Giữ trọn lịch sử kiểm toán, minh chứng và hồ sơ thi đua qua các kỳ cho từng cá nhân gắn VNeID.
   */
  async handover(unitId: string, dto: HandoverUnitDto, actorId: string) {
    if (!["NEW_ACCOUNT", "REACTIVATE_EXISTING"].includes(dto.mode)) {
      throw badRequest("mode", "Chế độ bàn giao chỉ được là NEW_ACCOUNT hoặc REACTIVATE_EXISTING.");
    }
    const unit = await this.prisma.unit.findUnique({ where: { id: unitId }, select: UNIT_SELECT });
    if (!unit) throw notFound();
    if (!unit.isActive) throw badRequest("unitId", "Không thể bàn giao người phụ trách cho đơn vị đang bị khóa.");

    const vneidSubject = dto.vneidSubject?.trim() || null;
    const vneidProfile = vneidSubject ? this.vneid?.verifyDemoIdentity(vneidSubject) ?? null : null;
    if (vneidSubject && !vneidProfile) {
      throw badRequest("vneidSubject", "Tài khoản VNeID mô phỏng không hợp lệ hoặc cổng VNeID đang tắt.");
    }

    let normalizedUsername: string | null = null;
    let normalizedFullName: string | null = null;
    let normalizedEmail: string | null = null;
    let normalizedPhone: string | null = null;
    let temporaryPassword: string | null = null;
    let passwordHash: string | null = null;

    if (dto.mode === "NEW_ACCOUNT") {
      normalizedUsername = typeof dto.username === "string" ? dto.username.toLowerCase() : null;
      normalizedFullName = dto.fullName?.trim() || null;
      if (!normalizedUsername || !USERNAME_REGEX.test(normalizedUsername)) {
        throw badRequest("username", "Tên đăng nhập mới phải có 3–64 ký tự chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang và không có dấu cách.");
      }
      if (!normalizedFullName || [...normalizedFullName].length < INPUT_LIMITS.FULL_NAME_MIN || [...normalizedFullName].length > INPUT_LIMITS.FULL_NAME_MAX || !isSafeIdentifierText(normalizedFullName)) {
        throw badRequest("fullName", "Họ và tên cán bộ tiếp nhận phải có từ 2 đến 100 ký tự và không chứa thẻ HTML hoặc biểu tượng cảm xúc.");
      }
      normalizedEmail = dto.email?.trim().toLowerCase() || null;
      normalizedPhone = dto.phone || null;
      if (normalizedPhone && !PHONE_REGEX.test(normalizedPhone)) {
        throw badRequest("phone", "Số điện thoại phải gồm đúng 10 chữ số và không được toàn số 0.");
      }

      const sameUsername = await this.prisma.user.findFirst({ where: { username: { equals: normalizedUsername, mode: "insensitive" } }, select: { id: true } });
      if (sameUsername) throw new ConflictException({ statusCode: 409, code: ERROR_CODES.USERNAME_TAKEN, message: "Tên đăng nhập đã được sử dụng.", details: [] });
      if (normalizedEmail) {
        const sameEmail = await this.prisma.user.findFirst({ where: { email: { equals: normalizedEmail, mode: "insensitive" } }, select: { id: true } });
        if (sameEmail) throw new ConflictException({ statusCode: 409, code: ERROR_CODES.CONFLICT, message: "Email đã được sử dụng.", details: [] });
      }
      temporaryPassword = createTemporaryPassword();
      passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_ROUNDS);
    } else if (!dto.targetUserId) {
      throw badRequest("targetUserId", "Vui lòng chọn tài khoản cán bộ cũ cần mở lại.");
    }

    const now = new Date();
    const reason = dto.reason?.trim() || null;

    try {
      const outcome = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "units" WHERE "id" = ${unitId}::uuid FOR UPDATE`;
        const currentUnit = await tx.unit.findUnique({ where: { id: unitId }, select: { id: true, code: true, name: true, isActive: true } });
        if (!currentUnit) throw notFound();
        if (!currentUnit.isActive) throw badRequest("unitId", "Không thể bàn giao người phụ trách cho đơn vị đang bị khóa.");

        await tx.$executeRaw`SELECT id FROM "users" WHERE "unit_id" = ${unitId}::uuid ORDER BY id FOR UPDATE`;
        const unitUsers = await tx.user.findMany({ where: { unitId }, select: { ...ACTIVE_USER_SUMMARY_SELECT, role: true, unitId: true } });
        const previousActive = unitUsers.filter((item) => item.isActive);

        if (dto.mode === "REACTIVATE_EXISTING") {
          const candidate = unitUsers.find((item) => item.id === dto.targetUserId);
          if (!candidate || candidate.role !== "UNIT") {
            throw badRequest("targetUserId", "Tài khoản được chọn không thuộc đơn vị này.");
          }
          if (candidate.isActive) {
            throw badRequest("targetUserId", "Tài khoản này đang là người phụ trách hiện tại của đơn vị.");
          }
        }

        if (vneidProfile) {
          const conflict = await tx.user.findFirst({
            where: {
              OR: [{ vneidSubject: vneidProfile.subject }, { vneidCitizenId: vneidProfile.citizenId }],
              ...(dto.mode === "REACTIVATE_EXISTING" && dto.targetUserId ? { NOT: { id: dto.targetUserId } } : {}),
            },
            select: { id: true },
          });
          if (conflict) {
            throw new ConflictException({ statusCode: 409, code: "VNEID_ALREADY_LINKED", message: "Tài khoản VNeID này đã được liên kết với một tài khoản khác.", details: [] });
          }
        }

        for (const oldUser of previousActive) {
          await tx.user.update({
            where: { id: oldUser.id },
            data: { isActive: false, credentialVersion: { increment: 1 }, updatedAt: now },
          });
          await tx.refreshToken.updateMany({ where: { userId: oldUser.id, revokedAt: null }, data: { revokedAt: now } });
          await tx.webPushSubscription.updateMany({ where: { userId: oldUser.id, revokedAt: null }, data: { revokedAt: now } });
          await this.credentials?.cancelForUser(tx, oldUser.id, now);
          await this.audit?.record({
            actorId,
            action: "USER_DEACTIVATED",
            entity: "User",
            entityId: oldUser.id,
            before: { isActive: true, unitId },
            after: { isActive: false, unitId, reason: reason ?? "Bàn giao quyền phụ trách đơn vị" },
          }, tx);
        }

        let activeUser: { id: string; username: string; fullName: string; email: string | null; phone: string | null; isActive: boolean; vneidSubject: string | null; vneidCitizenId: string | null; vneidFullName: string | null; vneidLevel: number | null; vneidLinkedAt: Date | null };
        let credentialQueued = false;

        if (dto.mode === "NEW_ACCOUNT") {
          activeUser = await tx.user.create({
            data: {
              id: randomUUID(),
              username: normalizedUsername!,
              passwordHash: passwordHash!,
              mustChangePassword: true,
              fullName: normalizedFullName!,
              email: normalizedEmail,
              phone: normalizedPhone,
              role: "UNIT",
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
            select: ACTIVE_USER_SUMMARY_SELECT,
          });
          credentialQueued = Boolean(await this.credentials?.enqueue(tx, {
            userId: activeUser.id,
            version: 0,
            username: normalizedUsername!,
            password: temporaryPassword!,
            email: normalizedEmail,
          }));
          await this.audit?.record({
            actorId,
            action: "USER_CREATED",
            entity: "User",
            entityId: activeUser.id,
            after: activeUser,
          }, tx);
        } else {
          activeUser = await tx.user.update({
            where: { id: dto.targetUserId! },
            data: {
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
              updatedAt: now,
            },
            select: ACTIVE_USER_SUMMARY_SELECT,
          });
          await this.audit?.record({
            actorId,
            action: "USER_ACTIVATED",
            entity: "User",
            entityId: activeUser.id,
            before: { isActive: false, unitId },
            after: { isActive: true, unitId, reason: reason ?? "Nhận lại quyền phụ trách đơn vị" },
          }, tx);
        }

        await this.audit?.record({
          actorId,
          action: "UNIT_HANDOVER",
          entity: "Unit",
          entityId: unitId,
          before: { activeUserId: previousActive[0]?.id ?? null, activeUsername: previousActive[0]?.username ?? null },
          after: { mode: dto.mode, activeUserId: activeUser.id, activeUsername: activeUser.username, vneidSubject: activeUser.vneidSubject, reason },
        }, tx);

        return { previousUser: previousActive[0] ?? null, activeUser, previousIds: previousActive.map((item) => item.id), credentialQueued };
      }, { timeout: 15_000 });

      await Promise.all([
        ...outcome.previousIds.map((id) => this.cache?.invalidateUser(id)),
        this.cache?.invalidateUser(outcome.activeUser.id),
        this.cache?.invalidateBusiness(),
      ]);

      const emailStatus = dto.mode === "NEW_ACCOUNT"
        ? (!normalizedEmail ? "NOT_REQUESTED" : outcome.credentialQueued && this.config?.get<boolean>("EMAIL_ENABLED") === true ? "QUEUED" : "NOT_CONFIGURED")
        : null;

      return {
        unitId,
        mode: dto.mode,
        previousUser: outcome.previousUser,
        activeUser: outcome.activeUser,
        credentialEmailStatus: emailStatus,
      };
    } catch (error) {
      if (isUniqueError(error)) {
        throw new ConflictException({ statusCode: 409, code: ERROR_CODES.CONFLICT, message: "Tên đăng nhập, email, VNeID hoặc người phụ trách đơn vị bị trùng.", details: [] });
      }
      throw error;
    }
  }
}
