import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Matches,
  MinLength,
  ValidateIf,
} from "class-validator";
import {
  INPUT_LIMITS,
  IsNotBlank,
  IsNotBlankIfPresent,
  NoHtmlOrEmoji,
  PHONE_REGEX,
  TrimmedLength,
  USERNAME_REGEX,
} from "../../../common/validators/input-rules.js";

/** Nhận thông tin cấp tài khoản, không nhận mật khẩu hoặc trạng thái gửi từ client
 * ADMIN cần không có đơn vị, UNIT phải có unitId; service kiểm quan hệ này với DB
 */
export class CreateUserDto {
  /** Tên đăng nhập kỹ thuật, chuẩn hóa chữ thường trước khi lưu (không tự cắt dấu cách để chặn đầu vào bẩn) */
  @ApiProperty({ type: String, example: "coso35" })
  @Transform(({ value }) => typeof value === "string" ? value.toLowerCase() : value)
  @IsString({ message: "Tên đăng nhập phải là chuỗi." })
  @IsNotEmpty({ message: "Tên đăng nhập là bắt buộc." })
  @MinLength(INPUT_LIMITS.USERNAME_MIN, { message: "Tên đăng nhập phải có ít nhất 3 ký tự." })
  @MaxLength(INPUT_LIMITS.USERNAME_MAX, { message: "Tên đăng nhập tối đa 64 ký tự." })
  @Matches(USERNAME_REGEX, { message: "Tên đăng nhập chỉ được chứa chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang và không có dấu cách." })
  username!: string;

  @ApiProperty({ type: String, example: "Cơ sở Đoàn demo 35" })
  @IsString({ message: "Họ và tên phải là chuỗi." })
  @IsNotEmpty({ message: "Họ và tên là bắt buộc." })
  @IsNotBlank({ message: "Họ và tên không được để trống hoặc toàn dấu cách." })
  @TrimmedLength(INPUT_LIMITS.FULL_NAME_MIN, INPUT_LIMITS.FULL_NAME_MAX, {
    message: "Họ và tên phải có từ 2 đến 100 ký tự.",
  })
  @NoHtmlOrEmoji(false, { message: "Họ và tên không được chứa thẻ HTML hoặc biểu tượng cảm xúc." })
  fullName!: string;

  @ApiProperty({ type: String, enum: ["ADMIN", "UNIT"], example: "UNIT" })
  @IsIn(["ADMIN", "UNIT"], { message: "Vai trò chỉ được là ADMIN hoặc UNIT." })
  role!: "ADMIN" | "UNIT";

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: "Bắt buộc với role UNIT (lấy id từ GET /units); bỏ trống với ADMIN.",
  })
  @IsOptional()
  @IsUUID("all", { message: "Mã đơn vị phải là UUID hợp lệ." })
  unitId?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: "coso35@example.com" })
  @Transform(({ value }) => typeof value === "string" ? value.trim().toLowerCase() : value)
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined && value !== "")
  @MaxLength(INPUT_LIMITS.EMAIL_MAX, { message: "Email tối đa 254 ký tự." })
  @IsEmail({}, { message: "Email không hợp lệ." })
  email?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: "0901234567" })
  @Transform(({ value }) => typeof value === "string" && value.trim().length > 0 ? value.trim() : value)
  @IsOptional()
  @IsNotBlankIfPresent({ message: "Số điện thoại không được chỉ gồm khoảng trắng." })
  @ValidateIf((_, value) => value !== null && value !== undefined && value !== "")
  @IsString({ message: "Số điện thoại phải là chuỗi." })
  @Matches(PHONE_REGEX, { message: "Số điện thoại phải gồm đúng 10 chữ số và không được toàn số 0." })
  phone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: "vneid-demo-07", description: "Mã định danh VNeID mô phỏng gắn cho tài khoản (tùy chọn)" })
  @Transform(({ value }) => typeof value === "string" ? value.trim() || null : value)
  @IsOptional()
  @IsString({ message: "vneidSubject phải là chuỗi." })
  @MaxLength(64, { message: "vneidSubject tối đa 64 ký tự." })
  vneidSubject?: string | null;
}
