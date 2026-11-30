import { IsBoolean, IsOptional, IsString, Matches } from "class-validator";

export class LoginChallengeDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: "Phiên xác thực không hợp lệ." })
  challengeToken!: string;
}

export class LoginMfaDto extends LoginChallengeDto {
  @IsString()
  @Matches(/^(?:\d{6}|[A-Za-z0-9_-]{22})$/, { message: "Nhập mã xác thực hoặc mã khôi phục hợp lệ." })
  otp!: string;

  @IsOptional()
  @IsBoolean({ message: "Giá trị force phải là boolean." })
  force?: boolean;
}
