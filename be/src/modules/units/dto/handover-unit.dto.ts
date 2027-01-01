import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsEmail, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from "class-validator";
import {
  INPUT_LIMITS,
  IsNotBlankIfPresent,
  NoHtmlOrEmoji,
  PHONE_REGEX,
  TrimmedLength,
  USERNAME_REGEX,
} from "../../../common/validators/input-rules.js";

export class HandoverUnitDto {
  @ApiProperty({ enum: ["NEW_ACCOUNT", "REACTIVATE_EXISTING"], description: "Cấp tài khoản mới hoặc mở lại tài khoản cũ của đơn vị" })
  @IsIn(["NEW_ACCOUNT", "REACTIVATE_EXISTING"], { message: "Chế độ bàn giao chỉ được là NEW_ACCOUNT hoặc REACTIVATE_EXISTING." })
  mode!: "NEW_ACCOUNT" | "REACTIVATE_EXISTING";

  @ApiPropertyOptional({ format: "uuid", description: "UUID tài khoản cũ cần mở lại khi mode=REACTIVATE_EXISTING" })
  @IsOptional()
  @IsUUID("all", { message: "targetUserId phải là UUID hợp lệ." })
  targetUserId?: string;

  @ApiPropertyOptional({ example: "coso01_b", description: "Tên đăng nhập mới khi mode=NEW_ACCOUNT" })
  @IsOptional()
  @IsString({ message: "Tên đăng nhập phải là chuỗi." })
  @MinLength(INPUT_LIMITS.USERNAME_MIN, { message: "Tên đăng nhập phải có ít nhất 3 ký tự." })
  @MaxLength(INPUT_LIMITS.USERNAME_MAX, { message: "Tên đăng nhập tối đa 64 ký tự." })
  @Matches(USERNAME_REGEX, { message: "Tên đăng nhập chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang và không có dấu cách." })
  username?: string;

  @ApiPropertyOptional({ example: "Huỳnh Tấn Phát", description: "Họ tên cán bộ tiếp nhận khi mode=NEW_ACCOUNT" })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined && value !== "")
  @IsString({ message: "Họ tên phải là chuỗi." })
  @TrimmedLength(INPUT_LIMITS.FULL_NAME_MIN, INPUT_LIMITS.FULL_NAME_MAX, { message: "Họ tên phải từ 2 đến 100 ký tự." })
  @NoHtmlOrEmoji(false, { message: "Họ tên không được chứa thẻ HTML hoặc biểu tượng cảm xúc." })
  fullName?: string;

  @ApiPropertyOptional({ example: "phat@unit.local", nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== "")
  @IsEmail({}, { message: "Email không hợp lệ." })
  @MaxLength(INPUT_LIMITS.EMAIL_MAX, { message: "Email tối đa 254 ký tự." })
  email?: string | null;

  @ApiPropertyOptional({ example: "0901234567", nullable: true })
  @IsOptional()
  @IsNotBlankIfPresent({ message: "Số điện thoại không được chỉ gồm khoảng trắng." })
  @ValidateIf((_, value) => value !== null && value !== "")
  @Matches(PHONE_REGEX, { message: "Số điện thoại phải gồm đúng 10 chữ số và không được toàn số 0." })
  phone?: string | null;

  @ApiPropertyOptional({ example: "vneid-demo-07", nullable: true, description: "Mã VNeID mô phỏng gắn cho cán bộ tiếp nhận (tùy chọn)" })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== "")
  @IsString({ message: "vneidSubject phải là chuỗi." })
  @MaxLength(64, { message: "vneidSubject tối đa 64 ký tự." })
  vneidSubject?: string | null;

  @ApiPropertyOptional({ example: "Cán bộ cũ chuyển công tác", maxLength: 500 })
  @IsOptional()
  @IsString({ message: "reason phải là chuỗi." })
  @MaxLength(500, { message: "Lý do bàn giao tối đa 500 ký tự." })
  reason?: string;
}
