import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsDateString, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, Min } from "class-validator";
import {
  INPUT_LIMITS,
  IsNotBlank,
  NoHtmlOrEmoji,
  TrimmedLength,
} from "../../../common/validators/input-rules.js";

/** Mô tả dữ liệu Admin được phép nhập khi tạo kỳ đánh giá
 * Backend khởi tạo phase và các dấu thời gian công bố/chốt để client không thể tự mở quyền
 * Các mốc tự chấm nhận chuỗi ngày giờ có múi giờ và được chuẩn hóa thành UTC ở service
 */
export class CreateEvaluationPeriodDto {
  @ApiProperty({ example: 2026 })
  @IsInt({ message: "Năm đánh giá phải là số nguyên" })
  @Min(INPUT_LIMITS.PERIOD_YEAR_MIN, { message: "Năm đánh giá phải từ 2000 đến 2100" })
  @Max(INPUT_LIMITS.PERIOD_YEAR_MAX, { message: "Năm đánh giá phải từ 2000 đến 2100" })
  year!: number;

  @ApiProperty({ example: "Đánh giá năm 2026" })
  @IsString({ message: "Tên đợt đánh giá phải là chuỗi" })
  @IsNotEmpty({ message: "Tên đợt đánh giá không được để trống" })
  @IsNotBlank({ message: "Tên đợt đánh giá không được để trống hoặc toàn dấu cách" })
  @TrimmedLength(INPUT_LIMITS.PERIOD_NAME_MIN, INPUT_LIMITS.PERIOD_NAME_MAX, {
    message: "Tên đợt đánh giá phải từ 2 đến 255 ký tự",
  })
  @NoHtmlOrEmoji(false, { message: "Tên đợt đánh giá không được chứa thẻ HTML hoặc biểu tượng cảm xúc" })
  name!: string;

  @ApiPropertyOptional({ example: 300, default: 300 })
  @IsOptional()
  @IsInt({ message: "Tổng điểm tối đa phải là số nguyên" })
  @Min(INPUT_LIMITS.PERIOD_SCORE_MIN, { message: "Tổng điểm tối đa phải từ 5 đến 1000 điểm" })
  @Max(INPUT_LIMITS.PERIOD_SCORE_MAX, { message: "Tổng điểm tối đa phải từ 5 đến 1000 điểm" })
  maxTotalScore?: number;

  @ApiPropertyOptional({ enum: ["LEGACY", "FLAT_300"] })
  @IsOptional()
  @IsIn(["LEGACY", "FLAT_300"], { message: "Cấu trúc tiêu chí không hợp lệ" })
  criteriaMode?: "LEGACY" | "FLAT_300";

  @ApiPropertyOptional({ type: String, format: "date-time", nullable: true })
  @IsOptional()
  @IsDateString({ strict: true }, { message: "Ngày nhập liệu không hợp lệ" })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/i, { message: "Thời gian phải kèm múi giờ Z hoặc độ lệch UTC" })
  selfEvalStart?: string | null;

  @ApiPropertyOptional({ type: String, format: "date-time", nullable: true })
  @IsOptional()
  @IsDateString({ strict: true }, { message: "Ngày nhập liệu không hợp lệ" })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/i, { message: "Thời gian phải kèm múi giờ Z hoặc độ lệch UTC" })
  selfEvalDeadline?: string | null;

}
