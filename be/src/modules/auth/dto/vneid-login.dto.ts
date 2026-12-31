import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";

export class VneidMockLoginDto {
  @ApiProperty({ example: "vneid-demo-01", description: "Mã định danh tài khoản VNeID mô phỏng" })
  @IsString({ message: "subject phải là chuỗi." })
  @IsNotEmpty({ message: "Vui lòng chọn tài khoản VNeID." })
  @MaxLength(64, { message: "subject tối đa 64 ký tự." })
  subject!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean({ message: "force phải là boolean." })
  force?: boolean;
}
