import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsString, MaxLength, MinLength } from "class-validator";
import { INPUT_LIMITS, IsNotBlank, NoWhitespace } from "../../../common/validators/input-rules.js";

/** Kiểm tra kiểu và độ dài sơ bộ trước khi service áp dụng chính sách mật khẩu và giới hạn byte
 * Mật khẩu hiện tại vẫn cho phép giá trị demo ngắn để người dùng có thể đổi lần đầu
 */
export class ChangePasswordDto {
  @ApiProperty({
    type: String,
    example: "current-password",
    description: "Mật khẩu hiện tại",
  })
  @IsString({ message: "Mật khẩu hiện tại phải là chuỗi." })
  @IsNotEmpty({ message: "Mật khẩu hiện tại là bắt buộc." })
  @IsNotBlank({ message: "Mật khẩu hiện tại không được toàn dấu cách." })
  @MaxLength(INPUT_LIMITS.LOGIN_PASSWORD_MAX, { message: "Mật khẩu hiện tại không được quá 128 ký tự." })
  currentPassword!: string;

  @ApiProperty({
    type: String,
    example: "NewPass#2026!Ab",
    description: "Mật khẩu mới tối thiểu 12 ký tự và tối đa 72 byte UTF-8, không chứa dấu cách",
    minLength: INPUT_LIMITS.NEW_PASSWORD_MIN,
    maxLength: INPUT_LIMITS.NEW_PASSWORD_MAX_BYTES,
  })
  @IsString({ message: "Mật khẩu mới phải là chuỗi." })
  @NoWhitespace({ message: "Mật khẩu mới không được chứa khoảng trắng." })
  @MinLength(INPUT_LIMITS.NEW_PASSWORD_MIN, { message: "Mật khẩu mới phải có ít nhất 12 ký tự." })
  @MaxLength(INPUT_LIMITS.NEW_PASSWORD_MAX_BYTES, { message: "Mật khẩu mới không được quá 72 ký tự." })
  newPassword!: string;
}