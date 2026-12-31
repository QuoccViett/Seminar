import { ForbiddenException, Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

export type VneidMode = "mock" | "disabled";

export interface VneidCitizenProfile {
  subject: string;
  citizenId: string;
  fullName: string;
  dateOfBirth: string;
  level: number;
  provider: "MOCK_VNEID";
}

/** 10 hồ sơ công dân VNeID mức 2 giả lập dùng cho demo và kiểm thử luồng liên kết/bàn giao.
 * Khi doanh nghiệp/cơ quan đăng ký tích hợp VNeID thật với Nhà nước, thay lớp Provider này
 * bằng OIDC Provider đọc `sub`, `citizen_id`, `name`, `level` từ ID Token đã ký mà không đổi schema User.
 */
export const DEMO_VNEID_IDENTITIES: readonly VneidCitizenProfile[] = [
  { subject: "vneid-demo-01", citizenId: "079201000001", fullName: "Nguyễn Minh Quân", dateOfBirth: "1992-04-15", level: 2, provider: "MOCK_VNEID" },
  { subject: "vneid-demo-02", citizenId: "079201000002", fullName: "Trần Thị Lan Anh", dateOfBirth: "1995-08-22", level: 2, provider: "MOCK_VNEID" },
  { subject: "vneid-demo-03", citizenId: "079201000003", fullName: "Lê Hoàng Nam", dateOfBirth: "1994-11-03", level: 2, provider: "MOCK_VNEID" },
  { subject: "vneid-demo-04", citizenId: "079201000004", fullName: "Phạm Thu Hà", dateOfBirth: "1996-02-19", level: 2, provider: "MOCK_VNEID" },
  { subject: "vneid-demo-05", citizenId: "079201000005", fullName: "Võ Quốc Bảo", dateOfBirth: "1993-07-09", level: 2, provider: "MOCK_VNEID" },
  { subject: "vneid-demo-06", citizenId: "079201000006", fullName: "Đặng Ngọc Mai", dateOfBirth: "1997-12-28", level: 2, provider: "MOCK_VNEID" },
  { subject: "vneid-demo-07", citizenId: "079201000007", fullName: "Huỳnh Tấn Phát", dateOfBirth: "1995-05-14", level: 2, provider: "MOCK_VNEID" },
  { subject: "vneid-demo-08", citizenId: "079201000008", fullName: "Bùi Thị Thanh Trúc", dateOfBirth: "1998-09-30", level: 2, provider: "MOCK_VNEID" },
  { subject: "vneid-demo-09", citizenId: "079201000009", fullName: "Đỗ Gia Huy", dateOfBirth: "1996-06-11", level: 2, provider: "MOCK_VNEID" },
  { subject: "vneid-demo-10", citizenId: "079201000010", fullName: "Ngô Khánh Linh", dateOfBirth: "1999-01-25", level: 2, provider: "MOCK_VNEID" },
];

@Injectable()
export class VneidProvider {
  constructor(@Optional() @Inject(ConfigService) private readonly config?: ConfigService) {}

  get mode(): VneidMode {
    const raw = this.config?.get<string>("VNEID_MODE");
    return raw === "disabled" ? "disabled" : "mock";
  }

  isEnabled(): boolean {
    return this.mode === "mock";
  }

  /** Vai trò phải hoàn tất liên kết VNeID cá nhân trong lần đăng nhập đầu tiên. */
  isRequiredForRole(role: string): boolean {
    if (!this.isEnabled()) return false;
    return String(this.config?.get("VNEID_REQUIRED_ROLES") ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .includes(role);
  }

  status(user: { role: string; vneidSubject?: string | null }) {
    const enabled = this.isEnabled();
    const linked = Boolean(user.vneidSubject);
    const required = this.isRequiredForRole(user.role);
    return {
      vneidAvailable: enabled,
      vneidLinked: linked,
      vneidRequired: required,
      vneidLinkRequired: required && !linked,
    };
  }

  assertAuthorized(user: { role: string; vneidSubject?: string | null }, allowLink: boolean): void {
    if (!allowLink && this.isRequiredForRole(user.role) && !user.vneidSubject) {
      throw new ForbiddenException({
        statusCode: 403,
        code: "VNEID_LINK_REQUIRED",
        message: "Bạn cần liên kết tài khoản định danh điện tử VNeID cá nhân trước khi tiếp tục sử dụng hệ thống.",
        details: [],
      });
    }
  }

  listDemoIdentities(): VneidCitizenProfile[] {
    if (!this.isEnabled()) return [];
    return DEMO_VNEID_IDENTITIES.map((item) => ({ ...item }));
  }

  verifyDemoIdentity(subject: string): VneidCitizenProfile | null {
    if (!this.isEnabled()) return null;
    const normalized = subject.trim();
    const found = DEMO_VNEID_IDENTITIES.find((item) => item.subject === normalized);
    return found ? { ...found } : null;
  }
}
