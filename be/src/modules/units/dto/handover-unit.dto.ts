import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsEmail, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from "class-validator";

export class HandoverUnitDto {
  @ApiProperty({ enum: ["NEW_ACCOUNT", "REACTIVATE_EXISTING"], description: "Cấp tài khoản mới hoặc mở lại tài khoản cũ của đơn vị" })
  @IsIn(["NEW_ACCOUNT", "REACTIVATE_EXISTING"], { message: "Chế độ bàn giao chỉ được là NEW_ACCOUNT hoặc REACTIVATE_EXISTING." })
  mode!: "NEW_ACCOUNT" | "REACTIVATE_EXISTING";

  @ApiPropertyOptional({ format: "uuid", description: "UUID tài khoản cũ cần mở lại khi mode=REACTIVATE_EXISTING" })
  @IsOptional()
  @IsUUID("all", { message: "targetUserId phải là UUID hợp lệ." })
  targetUserId?: string;

  @ApiPropertyOptional({ example: "coso01_b", description: "Tên đăng nhập mới khi mode=NEW_ACCOUNT" })
  @IsOptional()
  @IsString({ message: "username phải là chuỗi." })
  @MinLength(3, { message: "Tên đăng nhập phải có ít nhất 3 ký tự." })
  @MaxLength(64, { message: "Tên đăng nhập tối đa 64 ký tự." })
  username?: string;

  @ApiPropertyOptional({ example: "Huỳnh Tấn Phát", description: "Họ tên cán bộ tiếp nhận khi mode=NEW_ACCOUNT" })
  @IsOptional()
  @IsString({ message: "fullName phải là chuỗi." })
  @MaxLength(200, { message: "Họ tên tối đa 200 ký tự." })
  fullName?: string;

  @ApiPropertyOptional({ example: "phat@unit.local", nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== "")
  @IsEmail({}, { message: "Email không hợp lệ." })
  @MaxLength(254, { message: "Email tối đa 254 ký tự." })
  email?: string | null;

  @ApiPropertyOptional({ example: "0901234567", nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== "")
  @Matches(/^\+?[0-9]{9,15}$/, { message: "Số điện thoại phải có 9 đến 15 chữ số." })
  phone?: string | null;

  @ApiPropertyOptional({ example: "vneid-demo-07", nullable: true, description: "Mã VNeID mô phỏng gắn cho cán bộ tiếp nhận (tùy chọn)" })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== "")
  @IsString({ message: "vneidSubject phải là chuỗi." })
  @MaxLength(64, { message: "vneidSubject tối đa 64 ký tự." })
  vneidSubject?: string | null;

  @ApiPropertyOptional({ example: "Cán bộ cũ chuyển công tác", maxLength: 500 })
  @IsOptional()
  @IsString({ message: "reason phải là chuỗi." })
  @MaxLength(500, { message: "Lý do bàn giao tối đa 500 ký tự." })
  reason?: string;
}
