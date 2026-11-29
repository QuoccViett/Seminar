import { Global, Module } from "@nestjs/common";
import { AccessService } from "./services/access.service.js";
import { AuditService } from "./services/audit.service.js";
import { ClockService } from "./services/clock.service.js";
import { DeadlineCalculator } from "./services/deadline-calculator.js";
import { SessionService } from "./session/session.service.js";
import { RuntimeCache } from "./services/runtime-cache.service.js";

@Global()
@Module({ providers: [AccessService, AuditService, ClockService, DeadlineCalculator, RuntimeCache, SessionService], exports: [AccessService, AuditService, ClockService, DeadlineCalculator, RuntimeCache, SessionService] })
export class CommonModule { }
