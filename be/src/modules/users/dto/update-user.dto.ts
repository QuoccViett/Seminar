import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
  ValidateIf,
} from "class-validator";
import {
  INPUT_LIMITS,
  IsNotBlank,
  IsNotBlankIfPresent,
  NoHtmlOrEmoji,
  PHONE_REGEX,
  TrimmedLength,
} from "../../../common/validators/input-rules.js";

/** Chỉ nhận thông tin liên hệ; vai trò và đơn vị cố định sau khi tạo.
 * Trạng thái khóa dùng route riêng.
 */
export class UpdateUserDto {
  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString({ message: "Họ và tên phải là chuỗi." })
  @IsNotEmpty({ message: "Họ và tên không được để trống." })
  @IsNotBlank({ message: "Họ và tên không được để trống hoặc toàn dấu cách." })
  @TrimmedLength(INPUT_LIMITS.FULL_NAME_MIN, INPUT_LIMITS.FULL_NAME_MAX, {
    message: "Họ và tên phải có từ 2 đến 100 ký tự.",
  })
  @NoHtmlOrEmoji(false, { message: "Họ và tên không được chứa thẻ HTML hoặc biểu tượng cảm xúc." })
  fullName?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(({ value }) => typeof value === "string" ? value.trim().toLowerCase() : value)
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined && value !== "")
  @MaxLength(INPUT_LIMITS.EMAIL_MAX, { message: "Email tối đa 254 ký tự." })
  @IsEmail({}, { message: "Email không hợp lệ." })
  email?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(({ value }) => typeof value === "string" && value.trim().length > 0 ? value.trim() : value)
  @IsOptional()
  @IsNotBlankIfPresent({ message: "Số điện thoại không được chỉ gồm khoảng trắng." })
  @ValidateIf((_, value) => value !== null && value !== undefined && value !== "")
  @IsString({ message: "Số điện thoại phải là chuỗi." })
  @Matches(PHONE_REGEX, { message: "Số điện thoại phải gồm đúng 10 chữ số và không được toàn số 0." })
  phone?: string | null;

}
