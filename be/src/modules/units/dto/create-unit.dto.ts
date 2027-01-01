import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from "class-validator";
import { UNIT_TYPES, UNIT_TYPE_MESSAGE } from "../unit-types.js";
import {
  INPUT_LIMITS,
  IsNotBlank,
  NoHtmlOrEmoji,
  TrimmedLength,
  UNIT_CODE_REGEX,
} from "../../../common/validators/input-rules.js";

export class CreateUnitDto {
  @ApiProperty({ type: String, example: "COSO-001" })
  @IsString({ message: "Mã đơn vị phải là chuỗi." })
  @IsNotEmpty({ message: "Mã đơn vị là bắt buộc." })
  @IsNotBlank({ message: "Mã đơn vị không được để trống hoặc toàn dấu cách." })
  @MaxLength(INPUT_LIMITS.UNIT_CODE_MAX, { message: "Mã đơn vị tối đa 64 ký tự." })
  @Matches(UNIT_CODE_REGEX, { message: "Mã đơn vị chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang và không có dấu cách." })
  code!: string;

  @ApiProperty({ type: String, example: "Cơ sở Đoàn 01" })
  @IsString({ message: "Tên đơn vị phải là chuỗi." })
  @IsNotEmpty({ message: "Tên đơn vị là bắt buộc." })
  @IsNotBlank({ message: "Tên đơn vị không được để trống hoặc toàn dấu cách." })
  @TrimmedLength(INPUT_LIMITS.UNIT_NAME_MIN, INPUT_LIMITS.UNIT_NAME_MAX, {
    message: "Tên đơn vị phải từ 2 đến 255 ký tự.",
  })
  @NoHtmlOrEmoji(false, { message: "Tên đơn vị không được chứa thẻ HTML hoặc biểu tượng cảm xúc." })
  name!: string;

  @ApiPropertyOptional({ enum: UNIT_TYPES, nullable: true, example: "DON_VI_TRUC_THUOC" })
  @IsOptional()
  @IsIn(UNIT_TYPES, { message: UNIT_TYPE_MESSAGE })
  unitType?: string | null;

  @ApiPropertyOptional({ type: Number, example: 1, minimum: 0 })
  @IsOptional()
  @IsInt({ message: "sortOrder phải là số nguyên." })
  @Min(0, { message: "sortOrder phải là số nguyên không âm." })
  sortOrder?: number;

  @ApiPropertyOptional({ type: Boolean, example: true })
  @IsOptional()
  @IsBoolean({ message: "isActive phải là true hoặc false." })
  isActive?: boolean;
}