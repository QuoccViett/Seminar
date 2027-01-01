import { All, Controller, Module, NotFoundException, UseGuards } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { Roles } from "../decorators/roles.decorator.js";
import { JwtAuthGuard, RolesGuard } from "../guards/jwt-auth.guard.js";
import { ERROR_CODES } from "../constants/error-codes.js";

/** Thống nhất phản hồi cho mọi đường dẫn dưới /api/v1/admin/* không khớp route thật (SEC-L06):
 * Chưa đăng nhập luôn nhận 401, tài khoản UNIT luôn nhận 403, chỉ ADMIN mới nhận 404.
 * Đăng ký cuối cùng trong AppModule.imports để không chặn các controller quản trị thật.
 */
@ApiExcludeController()
@Controller("api/v1/admin")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminFallbackController {
  @All("*path")
  handleUnknownAdminRoute(): never {
    throw new NotFoundException({
      code: ERROR_CODES.NOT_FOUND,
      message: "Không tìm thấy dữ liệu được yêu cầu.",
    });
  }
}

@Module({
  controllers: [AdminFallbackController],
})
export class AdminFallbackModule {}
