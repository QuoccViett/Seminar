import { Body, Controller, Get, HttpCode, Inject, Post, SetMetadata, UseGuards } from "@nestjs/common";
import { GetCurrentUser, type CurrentUser } from "../../common/decorators/current-user.js";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard.js";
import { MfaService } from "./mfa.service.js";
import { MfaDisableDto, MfaEnableDto, MfaPasswordDto } from "./dto/mfa.dto.js";

@Controller("api/v1/auth/mfa")
@UseGuards(JwtAuthGuard)
export class MfaController {
  constructor(@Inject(MfaService) private readonly mfa: MfaService) {}

  @Get()
  @SetMetadata("auth:allow-mfa-enrollment", true)
  status(@GetCurrentUser() user: CurrentUser) { return this.mfa.status(user); }

  @Post("setup")
  @HttpCode(200)
  @SetMetadata("auth:allow-mfa-enrollment", true)
  setup(@GetCurrentUser() user: CurrentUser, @Body() body: MfaPasswordDto) { return this.mfa.setup(user.id, body.password); }

  @Post("enable")
  @HttpCode(200)
  @SetMetadata("auth:allow-mfa-enrollment", true)
  enable(@GetCurrentUser() user: CurrentUser, @Body() body: MfaEnableDto) { return this.mfa.enable(user.id, body.otp, user.sid); }

  @Post("replace")
  @HttpCode(200)
  replace(@GetCurrentUser() user: CurrentUser, @Body() body: MfaDisableDto) { return this.mfa.setup(user.id, body.password, body.otp); }

  @Post("disable")
  @HttpCode(200)
  disable(@GetCurrentUser() user: CurrentUser, @Body() body: MfaDisableDto) { return this.mfa.disable(user, body.password, body.otp); }
}
