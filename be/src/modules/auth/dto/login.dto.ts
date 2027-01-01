import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";
import {
  INPUT_LIMITS,
  IsNotBlank,
  OTP_OR_RECOVERY_REGEX,
  USERNAME_REGEX,
} from "../../../common/validators/input-rules.js";

/** Kiểm tra giới hạn tên đăng nhập và mật khẩu trước khi xử lý xác thực
 * Giới hạn giảm tải đầu vào bất thường nhưng vẫn nhận mật khẩu ban đầu của tài khoản demo
 */
export class LoginDto {
  @ApiProperty({
    type: String,
    example: "admin",
    description: "Tên đăng nhập",
  })
  @IsString({ message: "Tên đăng nhập phải là chuỗi." })
  @IsNotEmpty({ message: "Tên đăng nhập là bắt buộc." })
  @MinLength(INPUT_LIMITS.USERNAME_MIN, { message: "Tên đăng nhập phải có ít nhất 3 ký tự." })
  @MaxLength(INPUT_LIMITS.USERNAME_MAX, { message: "Tên đăng nhập không được quá 64 ký tự." })
  @Matches(USERNAME_REGEX, { message: "Tên đăng nhập chỉ được chứa chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang và không có dấu cách." })
  username!: string;

  @ApiProperty({
    type: String,
    example: "your-password",
    description: "Mật khẩu",
  })
  @IsString({ message: "Mật khẩu phải là chuỗi." })
  @IsNotEmpty({ message: "Mật khẩu là bắt buộc." })
  @IsNotBlank({ message: "Mật khẩu không được để trống hoặc toàn dấu cách." })
  @MinLength(INPUT_LIMITS.LOGIN_PASSWORD_MIN, { message: "Mật khẩu phải có ít nhất 6 ký tự." })
  @MaxLength(INPUT_LIMITS.LOGIN_PASSWORD_MAX, { message: "Mật khẩu không được quá 128 ký tự." })
  password!: string;

  @ApiProperty({ required: false, type: Boolean, description: "Giành phiên đang hoạt động" })
  @IsOptional()
  @IsBoolean({ message: "Giá trị force phải là boolean." })
  force?: boolean;

  @IsOptional()
  @IsString()
  @Matches(OTP_OR_RECOVERY_REGEX, { message: "Nhập mã xác thực hoặc mã khôi phục hợp lệ." })
  otp?: string;
}
