import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
} from "class-validator";

/** Chỉ nhận thông tin liên hệ; vai trò và đơn vị cố định sau khi tạo.
 * Trạng thái khóa dùng route riêng.
 */
export class UpdateUserDto {
  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString({ message: "fullName phải là chuỗi." })
  @IsNotEmpty({ message: "fullName không được để trống." })
  fullName?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(({ value }) => typeof value === "string" ? value.trim().toLowerCase() : value)
  @IsOptional()
  @IsEmail({}, { message: "email không hợp lệ." })
  email?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsOptional()
  @IsString({ message: "phone phải là chuỗi." })
  @MaxLength(20, { message: "phone tối đa 20 ký tự." })
  @Matches(/^\+?[0-9]{9,15}$/, { message: "phone phải có 9 đến 15 chữ số và có thể bắt đầu bằng dấu +." })
  phone?: string | null;

}
