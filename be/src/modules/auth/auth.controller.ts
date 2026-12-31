import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Ip,
  Post,
  Optional,
  Req,
  Res,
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
import type { Request, Response } from "express";
import { BrowserSessionService } from "./browser-session.service.js";
import { LoginChallengeDto, LoginMfaDto } from "./dto/login-mfa.dto.js";
import { VneidMockLoginDto } from "./dto/vneid-login.dto.js";

@ApiTags("Auth")
@Controller("api/v1/auth")
export class AuthController {
  constructor(
    @Inject(AuthService)
    private readonly authService: AuthService,
    @Optional() @Inject(BrowserSessionService) private readonly browser?: BrowserSessionService,
  ) {}

  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Đăng nhập" })
  @ApiBody({ type: LoginDto })
  /** Ghi nhận địa chỉ kết nối cùng kết quả đăng nhập, không đưa mật khẩu vào audit */
  async login(@Body() body: LoginDto, @Ip() ip?: string, @Req() request?: Request, @Res({ passthrough: true }) response?: Response) {
    if (this.browser?.isBrowser(request)) this.browser.assertTrusted(request!);
    const pair = await this.authService.login(body, ip);
    return this.browser ? this.browser.send(pair, request, response) : pair;
  }

  @Post("login/start")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Kiểm tra tên đăng nhập và mật khẩu, bắt đầu xác thực hai bước khi cần" })
  async startLogin(@Body() body: LoginDto, @Ip() ip?: string, @Req() request?: Request, @Res({ passthrough: true }) response?: Response) {
    if (this.browser?.isBrowser(request)) this.browser.assertTrusted(request!);
    const result = await this.authService.startLogin(body, ip);
    if ("mfaRequired" in result) return result;
    return this.browser ? this.browser.send(result, request, response) : result;
  }

  @Post("login/verify")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Hoàn tất đăng nhập bằng mã xác thực hoặc mã khôi phục" })
  async verifyLoginMfa(@Body() body: LoginMfaDto, @Ip() ip?: string, @Req() request?: Request, @Res({ passthrough: true }) response?: Response) {
    if (this.browser?.isBrowser(request)) this.browser.assertTrusted(request!);
    const pair = await this.authService.verifyLoginMfa(body, ip);
    return this.browser ? this.browser.send(pair, request, response) : pair;
  }

  @Post("login/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Hủy bước xác thực đăng nhập đang chờ" })
  cancelLoginMfa(@Body() body: LoginChallengeDto, @Req() request?: Request) {
    if (this.browser?.isBrowser(request)) this.browser.assertTrusted(request!);
    return this.authService.cancelLoginMfa(body);
  }

  @Get("vneid/config")
  @ApiOperation({ summary: "Trạng thái cổng VNeID và danh sách 10 hồ sơ công dân mô phỏng (khi ở chế độ mock)" })
  getVneidConfig() {
    return this.authService.getVneidConfig();
  }

  @Post("vneid/mock-login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Đăng nhập mô phỏng bằng 1 trong 10 tài khoản VNeID mẫu đã liên kết" })
  @ApiBody({ type: VneidMockLoginDto })
  async vneidMockLogin(@Body() body: VneidMockLoginDto, @Ip() ip?: string, @Req() request?: Request, @Res({ passthrough: true }) response?: Response) {
    if (this.browser?.isBrowser(request)) this.browser.assertTrusted(request!);
    const result = await this.authService.vneidMockLogin(body, ip);
    if ("mfaRequired" in result) return result;
    return this.browser ? this.browser.send(result, request, response) : result;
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

  @SetMetadata("auth:allow-password-change", true)
  @Post("activity")
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Ghi nhận thao tác chủ động, trả hạn không hoạt động theo đồng hồ máy chủ" })
  activity(@GetCurrentUser() user: CurrentUser) { return this.authService.activity(user); }

  @SetMetadata("auth:heartbeat", true)
  @SetMetadata("auth:allow-password-change", true)
  @Post("heartbeat")
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Kiểm tra phiên, không gia hạn" })
  heartbeat(): void {}

  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Làm mới access token (refresh token xoay vòng)" })
  @ApiBody({ type: RefreshTokenDto })
  async refresh(@Body() body: RefreshTokenDto, @Req() request?: Request, @Res({ passthrough: true }) response?: Response) {
    const pair = await this.authService.refresh(this.browser ? this.browser.refreshBody(body, request) : body);
    return this.browser ? this.browser.send(pair, request, response) : pair;
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Đăng xuất và thu hồi refresh token" })
  @ApiBody({ type: RefreshTokenDto })
  async logout(@Body() body: RefreshTokenDto, @Req() request?: Request, @Res({ passthrough: true }) response?: Response) {
    const refreshBody = this.browser ? this.browser.refreshBody(body, request) : body;
    const result = this.browser?.isBrowser(request) ? await this.authService.logout(refreshBody, true) : await this.authService.logout(refreshBody);
    if (this.browser?.isBrowser(request)) this.browser.clear(response);
    return result;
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
  async changePassword(
    @GetCurrentUser() user: CurrentUser,
    @Body() body: ChangePasswordDto,
    @Ip() ip?: string,
    @Req() request?: Request,
    @Res({ passthrough: true }) response?: Response,
  ) {
    if (this.browser?.isBrowser(request)) this.browser.assertTrusted(request!);
    const pair = await this.authService.changePassword(user, body, ip);
    return this.browser ? this.browser.send(pair, request, response) : pair;
  }
}
