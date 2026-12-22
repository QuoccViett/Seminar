import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsDateString, IsIn, ValidateIf, Matches } from "class-validator";

export const PHASE_TARGETS = ["SELF_EVAL", "FIRST_REVIEW", "SUPPLEMENT", "FINAL_REVIEW", "CLOSED"] as const;
export type PhaseTarget = typeof PHASE_TARGETS[number];

/** Nhận đích chuyển giai đoạn qua lệnh chuyên dụng của Admin
 * phase chỉ là yêu cầu, service vẫn kiểm đồ thị, thời gian và tình trạng hồ sơ
 * Không cho gửi SETUP hoặc dấu thời gian để tránh mở lại kỳ và tự cấp kết quả chốt
 */
export class TransitionPhaseDto {
  @ApiProperty({ enum: PHASE_TARGETS })
  @IsIn(PHASE_TARGETS, { message: "Giai đoạn chuyển đến không hợp lệ" })
  phase!: PhaseTarget;

  @ApiPropertyOptional({ format: "date-time", description: "Giờ mở chung khi chuyển sang Bổ sung; bắt buộc kèm hạn" })
  @ValidateIf((dto: TransitionPhaseDto) => dto.phase === "SUPPLEMENT" || dto.supplementStartAt !== undefined)
  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/i, { message: "Giờ mở bổ sung phải kèm múi giờ" })
  supplementStartAt?: string;

  @ApiPropertyOptional({ format: "date-time", description: "Hạn loại trừ, bắt buộc cùng giờ mở khi chuyển sang Bổ sung" })
  @ValidateIf((dto: TransitionPhaseDto) => dto.phase === "SUPPLEMENT" || dto.supplementDeadline !== undefined)
  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/i, { message: "Hạn bổ sung phải kèm múi giờ" })
  supplementDeadline?: string;
}
