import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Ip,
  Post,
  SetMetadata,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { GetCurrentUser } from "../../common/decorators/current-user.js";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard.js";
import type { CurrentUser } from "../../common/decorators/current-user.js";
import { AuthService } from "./auth.service.js";
import { LoginDto } from "./dto/login.dto.js";
import { RefreshTokenDto } from "./dto/refresh-token.dto.js";
import { ChangePasswordDto } from "./dto/change-password.dto.js";

@ApiTags("Auth")
@Controller("api/v1/auth")
export class AuthController {
  constructor(
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Đăng nhập" })
  @ApiBody({ type: LoginDto })
  /** Ghi nhận địa chỉ kết nối cùng kết quả đăng nhập, không đưa mật khẩu vào audit */
  login(@Body() body: LoginDto, @Ip() ip?: string) {
    return this.authService.login(body, ip);
  }

  // Cho phép xem hồ sơ khi phiên vẫn đang yêu cầu đổi mật khẩu
  @SetMetadata("auth:allow-password-change", true)
  @Get("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "[ADMIN, UNIT] Xem tài khoản đang đăng nhập" })
  getMe(@GetCurrentUser() user: CurrentUser) {
    return this.authService.getMe(user.id);
  }

  @SetMetadata("auth:heartbeat", true)
  @SetMetadata("auth:allow-password-change", true)
  @Post("heartbeat")
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Gia hạn phiên đăng nhập" })
  heartbeat(): void {}

  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Làm mới access token (refresh token xoay vòng)" })
  @ApiBody({ type: RefreshTokenDto })
  refresh(@Body() body: RefreshTokenDto) {
    return this.authService.refresh(body);
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Đăng xuất và thu hồi refresh token" })
  @ApiBody({ type: RefreshTokenDto })
  logout(@Body() body: RefreshTokenDto) {
    return this.authService.logout(body);
  }

  // Cho phép chính chủ đổi mật khẩu trước khi truy cập các nghiệp vụ khác
  @SetMetadata("auth:allow-password-change", true)
  @Post("change-password")
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "[ADMIN, UNIT] Đổi mật khẩu khi được cấp tài khoản (chỉ được đổi ở tài khoản của chính mình)" })
  @ApiBody({ type: ChangePasswordDto })
  /** Chuyển mật khẩu và địa chỉ kết nối cho service để đổi phiên và ghi audit
   * Chỉ guard xác thực được phép gọi đường này, service không lưu mật khẩu dạng rõ
   */
  changePassword(
    @GetCurrentUser() user: CurrentUser,
    @Body() body: ChangePasswordDto,
    @Ip() ip?: string,
  ) {
    return this.authService.changePassword(user, body, ip);
  }
}