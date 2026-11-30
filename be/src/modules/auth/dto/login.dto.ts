import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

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
  @MinLength(3, { message: "Tên đăng nhập phải có ít nhất 3 ký tự." })
  @MaxLength(64, { message: "Tên đăng nhập không được quá 64 ký tự." })
  username!: string;

  @ApiProperty({
    type: String,
    example: "your-password",
    description: "Mật khẩu",
  })
  @IsString({ message: "Mật khẩu phải là chuỗi." })
  @IsNotEmpty({ message: "Mật khẩu là bắt buộc." })
  @MaxLength(128, { message: "Mật khẩu không được quá 128 ký tự." })
  password!: string;

  @ApiProperty({ required: false, type: Boolean, description: "Giành phiên đang hoạt động" })
  @IsOptional()
  @IsBoolean({ message: "Giá trị force phải là boolean." })
  force?: boolean;

  @IsOptional()
  @IsString()
  @Matches(/^(?:\d{6}|[A-Za-z0-9_-]{22})$/, { message: "Nhập mã xác thực hoặc mã khôi phục hợp lệ." })
  otp?: string;
}
