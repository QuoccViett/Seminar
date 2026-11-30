import { IsString, Matches, MaxLength, MinLength } from "class-validator";

export class MfaPasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class MfaEnableDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: "Mã xác thực cần đúng sáu chữ số." })
  otp!: string;
}

export class MfaDisableDto extends MfaPasswordDto {
  @IsString()
  @Matches(/^(?:\d{6}|[A-Za-z0-9_-]{22})$/, { message: "Nhập mã xác thực hoặc mã khôi phục hợp lệ." })
  otp!: string;
}
