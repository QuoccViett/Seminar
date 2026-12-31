import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsIn, IsInt, IsOptional, Max, Min } from "class-validator";

/** Bộ lọc phân trang cho hộp thư mô phỏng Zalo ZNS demo. */
export class ZaloDemoQueryDto {
  @ApiPropertyOptional({ type: Number, default: 1 })
  @Transform(({ value }) => value === undefined ? 1 : Number(value))
  @IsInt({ message: "page phải là số nguyên." })
  @Min(1, { message: "page phải lớn hơn hoặc bằng 1." })
  page = 1;

  @ApiPropertyOptional({ type: Number, default: 10, maximum: 50 })
  @Transform(({ value }) => value === undefined ? 10 : Number(value))
  @IsInt({ message: "pageSize phải là số nguyên." })
  @Min(1, { message: "pageSize phải lớn hơn hoặc bằng 1." })
  @Max(50, { message: "pageSize không được vượt quá 50." })
  pageSize = 10;

  @ApiPropertyOptional({ enum: ["mine", "all"], default: "mine", description: "mine: tin gửi tới tài khoản hiện tại; all: toàn hệ thống (chỉ ADMIN)" })
  @IsOptional()
  @IsIn(["mine", "all"], { message: "scope chỉ được là mine hoặc all." })
  scope?: "mine" | "all";
}
