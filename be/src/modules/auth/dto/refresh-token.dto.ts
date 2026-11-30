import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsString, ValidateIf, MaxLength } from "class-validator";

export class RefreshTokenDto {
  @ApiProperty({
    type: String,
    required: false,
    example: "dán-refreshToken-nhận-được-khi-đăng-nhập",
    description: "API client gửi refresh token trong body; trình duyệt dùng cookie HttpOnly và X-Browser-Session: 1",
  })
  @ValidateIf((_object, value) => value !== undefined)
  @MaxLength(256, { message: "Refresh token quá dài." })
  @IsString({ message: "Refresh token phải là chuỗi." })
  @IsNotEmpty({ message: "Refresh token là bắt buộc." })
  refreshToken?: string;
}
