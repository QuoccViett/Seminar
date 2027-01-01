import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsDateString, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from "class-validator";
import {
  INPUT_LIMITS,
  IsNotBlank,
  NoHtmlOrEmoji,
  TrimmedLength,
} from "../../../common/validators/input-rules.js";

/** Chỉ nhận cấu hình Admin có thể sửa trước khi kỳ mở
 * Giai đoạn và dấu thời gian công bố/chốt do các thao tác nghiệp vụ phía máy chủ quản lý
 * changeReason được yêu cầu khi sửa lịch đã công bố để lưu vết nguyên nhân thay đổi
 */
export class UpdateEvaluationPeriodDto {
  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @IsInt({ message: "Năm đánh giá phải là số nguyên" })
  @Min(INPUT_LIMITS.PERIOD_YEAR_MIN, { message: "Năm đánh giá phải từ 2000 đến 2100" })
  @Max(INPUT_LIMITS.PERIOD_YEAR_MAX, { message: "Năm đánh giá phải từ 2000 đến 2100" })
  year?: number;

  @ApiPropertyOptional({ example: "Đánh giá năm 2026" })
  @IsOptional()
  @IsString({ message: "Tên đợt đánh giá phải là chuỗi" })
  @IsNotEmpty({ message: "Tên đợt đánh giá không được để trống" })
  @IsNotBlank({ message: "Tên đợt đánh giá không được để trống hoặc toàn dấu cách" })
  @TrimmedLength(INPUT_LIMITS.PERIOD_NAME_MIN, INPUT_LIMITS.PERIOD_NAME_MAX, {
    message: "Tên đợt đánh giá phải từ 2 đến 255 ký tự",
  })
  @NoHtmlOrEmoji(false, { message: "Tên đợt đánh giá không được chứa thẻ HTML hoặc biểu tượng cảm xúc" })
  name?: string;

  @ApiPropertyOptional({ example: 300 })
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
  @IsDateString({ strict: true }, { message: "Thời gian bắt đầu không hợp lệ" })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/i, { message: "Thời gian phải kèm múi giờ Z hoặc độ lệch UTC" })
  selfEvalStart?: string | null;

  @ApiPropertyOptional({ type: String, format: "date-time", nullable: true })
  @IsOptional()
  @IsDateString({ strict: true }, { message: "Thời hạn tự đánh giá không hợp lệ" })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/i, { message: "Thời gian phải kèm múi giờ Z hoặc độ lệch UTC" })
  selfEvalDeadline?: string | null;

  @ApiPropertyOptional({ example: "Điều chỉnh theo thông báo của đơn vị" })
  @IsOptional()
  @IsString({ message: "Lý do thay đổi phải là chuỗi" })
  @IsNotEmpty({ message: "Lý do thay đổi không được để trống" })
  @MaxLength(500, { message: "Lý do thay đổi không được vượt quá 500 ký tự" })
  changeReason?: string;
}
