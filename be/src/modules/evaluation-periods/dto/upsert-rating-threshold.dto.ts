import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from "class-validator";
import {
  HEX_COLOR_REGEX,
  INPUT_LIMITS,
  IsNotBlank,
  IsNotBlankIfPresent,
  NoHtmlOrEmoji,
  TrimmedLength,
} from "../../../common/validators/input-rules.js";

export class UpsertRatingThresholdDto {
  @ApiProperty({ example: "EXCELLENT" })
  @IsString({ message: "Mức xếp loại phải là chuỗi" })
  @IsNotEmpty({ message: "Mức xếp loại không được để trống" })
  rating!: string;

  @ApiProperty({ example: "Xuất sắc" })
  @IsString({ message: "Tên mức xếp loại phải là chuỗi" })
  @IsNotEmpty({ message: "Tên mức xếp loại không được để trống" })
  @IsNotBlank({ message: "Tên mức xếp loại không được để trống hoặc toàn dấu cách" })
  @TrimmedLength(INPUT_LIMITS.THRESHOLD_LABEL_MIN, INPUT_LIMITS.THRESHOLD_LABEL_MAX, {
    message: "Tên mức xếp loại không được vượt quá 80 ký tự",
  })
  @NoHtmlOrEmoji(false, { message: "Tên mức xếp loại không được chứa thẻ HTML hoặc biểu tượng cảm xúc" })
  label!: string;

  @ApiProperty({ example: 85 })
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }, { message: "Tỷ lệ tối thiểu phải là số" })
  @Min(0, { message: "Tỷ lệ tối thiểu không được nhỏ hơn 0" })
  @Max(100, { message: "Tỷ lệ tối thiểu không được lớn hơn 100" })
  minPercent!: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean({ message: "Điều kiện ngưỡng phải là đúng hoặc sai" })
  minExclusive?: boolean;

  @ApiPropertyOptional({ example: "#16a34a", nullable: true })
  @IsOptional()
  @IsNotBlankIfPresent({ message: "Mã màu không được chỉ gồm khoảng trắng" })
  @ValidateIf((_, value) => value !== null && value !== undefined && value !== "")
  @IsString({ message: "Màu sắc phải là chuỗi" })
  @MaxLength(7, { message: "Mã màu tối đa 7 ký tự" })
  @Matches(HEX_COLOR_REGEX, { message: "Mã màu phải đúng định dạng Hex (ví dụ #2563eb)" })
  color?: string | null;
}
