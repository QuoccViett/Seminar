import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";

/** Không phân biệt lỗi định dạng 400 với lỗi phiên/OTP 401 để tránh dò trạng thái challengeToken (SEC-I01) */
export class LoginChallengeDto {
  @IsString({ message: "Phiên xác thực phải là chuỗi." })
  @IsNotEmpty({ message: "Phiên xác thực là bắt buộc." })
  @MaxLength(128, { message: "Phiên xác thực không hợp lệ." })
  challengeToken!: string;
}

export class LoginMfaDto extends LoginChallengeDto {
  @IsString({ message: "Mã xác thực phải là chuỗi." })
  @IsNotEmpty({ message: "Mã xác thực là bắt buộc." })
  @MaxLength(64, { message: "Mã xác thực không hợp lệ." })
  otp!: string;

  @IsOptional()
  @IsBoolean({ message: "Giá trị force phải là boolean." })
  force?: boolean;
}
