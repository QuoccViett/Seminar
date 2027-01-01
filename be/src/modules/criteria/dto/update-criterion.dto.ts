import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from "class-validator";
import {
  CRITERION_CODE_REGEX,
  INPUT_LIMITS,
  IsNotBlank,
  IsNotBlankIfPresent,
  NoHtmlOrEmoji,
  TrimmedLength,
} from "../../../common/validators/input-rules.js";

/** Chỉ nhận nội dung có thể sửa của một tiêu chí thuộc kỳ đang thiết lập
 * Không nhận periodId để ngăn di chuyển tiêu chí qua kỳ và không nhận dấu quyền từ FE
 * Service từ chối mọi chỉnh sửa sau công bố để giữ nguyên căn cứ chấm điểm
 */
export class UpdateCriterionDto {
  @ApiPropertyOptional({ format: "uuid", nullable: true })
  @IsOptional()
  @IsUUID("4", { message: "Mã tiêu chí cha không hợp lệ" })
  parentId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: "Mã tiêu chí phải là chuỗi" })
  @IsNotEmpty({ message: "Mã tiêu chí không được để trống" })
  @IsNotBlank({ message: "Mã tiêu chí không được để trống hoặc toàn dấu cách" })
  @MaxLength(INPUT_LIMITS.CRITERION_CODE_MAX, { message: "Mã tiêu chí không được vượt quá 32 ký tự" })
  @Matches(CRITERION_CODE_REGEX, { message: "Mã tiêu chí chỉ gồm chữ không dấu, số, dấu chấm, gạch ngang, gạch dưới hoặc gạch chéo và không có dấu cách" })
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: "Tên tiêu chí phải là chuỗi" })
  @IsNotEmpty({ message: "Tên tiêu chí không được để trống" })
  @IsNotBlank({ message: "Tên tiêu chí không được để trống hoặc toàn dấu cách" })
  @TrimmedLength(INPUT_LIMITS.CRITERION_NAME_MIN, INPUT_LIMITS.CRITERION_NAME_MAX, {
    message: "Tên tiêu chí không được vượt quá 255 ký tự",
  })
  @NoHtmlOrEmoji(false, { message: "Tên tiêu chí không được chứa thẻ HTML hoặc biểu tượng cảm xúc" })
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString({ message: "Mô tả phải là chuỗi" })
  @IsNotBlankIfPresent({ message: "Mô tả không được chỉ gồm khoảng trắng" })
  @MaxLength(INPUT_LIMITS.CRITERION_DESC_MAX, { message: "Mô tả không được vượt quá 2000 ký tự" })
  @NoHtmlOrEmoji(true, { message: "Mô tả không được chứa thẻ HTML hoặc biểu tượng cảm xúc" })
  description?: string | null;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @IsNumber({}, { message: "Điểm tối đa phải là số" })
  @Min(0, { message: "Điểm tối đa không được âm" })
  maxScore?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString({ message: "Yêu cầu minh chứng phải là chuỗi" })
  @IsNotBlankIfPresent({ message: "Yêu cầu minh chứng không được chỉ gồm khoảng trắng" })
  @MaxLength(INPUT_LIMITS.CRITERION_EVIDENCE_MAX, { message: "Yêu cầu minh chứng không được vượt quá 500 ký tự" })
  @NoHtmlOrEmoji(true, { message: "Yêu cầu minh chứng không được chứa thẻ HTML hoặc biểu tượng cảm xúc" })
  evidenceRequirement?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean({ message: "allowText phải là giá trị đúng hoặc sai" })
  allowText?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean({ message: "allowFile phải là giá trị đúng hoặc sai" })
  allowFile?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean({ message: "allowLink phải là giá trị đúng hoặc sai" })
  allowLink?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean({ message: "evidenceRequired phải là giá trị đúng hoặc sai" })
  evidenceRequired?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: "Thứ tự sắp xếp phải là số nguyên" })
  @Min(INPUT_LIMITS.SORT_ORDER_MIN, { message: "Thứ tự sắp xếp phải từ 0 trở lên" })
  @Max(INPUT_LIMITS.SORT_ORDER_MAX, { message: "Thứ tự sắp xếp vượt quá giới hạn cho phép" })
  sortOrder?: number;
}
