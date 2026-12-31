import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, ValidateIf } from "class-validator";

export class LinkVneidDto {
  @ApiPropertyOptional({
    example: "vneid-demo-07",
    nullable: true,
    description: "Mã định danh VNeID mô phỏng để liên kết, hoặc null để gỡ liên kết",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: "subject phải là chuỗi hoặc null." })
  @MaxLength(64, { message: "subject tối đa 64 ký tự." })
  subject?: string | null;
}
