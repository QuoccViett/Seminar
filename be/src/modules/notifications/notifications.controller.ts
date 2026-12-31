import { BadRequestException, Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { GetCurrentUser, type CurrentUser } from "../../common/decorators/current-user.js";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard.js";
import { NotificationQueryDto } from "./dto/notification-query.dto.js";
import { NotificationPreferencesDto } from "./dto/notification-preferences.dto.js";
import { TestNotificationDto } from "./dto/test-notification.dto.js";
import { ZaloDemoQueryDto } from "./dto/zalo-demo-query.dto.js";
import { NotificationsService } from "./notifications.service.js";

/** Mọi tuyến dùng danh tính từ guard, không chấp nhận userId do trình duyệt cung cấp
 * Guard cũng buộc tài khoản đổi mật khẩu ban đầu trước khi vào hộp thư
 */
@ApiTags("Notifications")
@ApiBearerAuth("access-token")
@UseGuards(JwtAuthGuard)
@Controller("api/v1/notifications")
export class NotificationsController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  /** Trả trang thông báo SYSTEM của người đăng nhập theo bộ lọc đã được DTO kiểm tra */
  @Get()
  @ApiOperation({ summary: "[ADMIN, UNIT] Xem danh sách thông báo trong hộp thư của tài khoản đang đăng nhập" })
  list(@GetCurrentUser() user: CurrentUser, @Query() query: NotificationQueryDto) { return this.notifications.list(user.id, query); }

  /** Trả số chưa đọc để chuông FE không cần tải cả danh sách */
  @Get("unread-count")
  @ApiOperation({ summary: "[ADMIN, UNIT] Đếm thông báo chưa đọc trong hộp thư của tài khoản đang đăng nhập" })
  unreadCount(@GetCurrentUser() user: CurrentUser) { return this.notifications.unreadCount(user.id); }

  /** Xem hộp thư mô phỏng Zalo OA / ZNS cho mục đích trình diễn demo (ZALO_ZNS_MODE=mock). */
  @Get("zalo-demo")
  @ApiOperation({ summary: "[ADMIN, UNIT] Xem danh sách thông báo Zalo ZNS mô phỏng (chế độ demo)" })
  zaloDemo(@GetCurrentUser() user: CurrentUser, @Query() query: ZaloDemoQueryDto) {
    return this.notifications.listZaloDemoMessages(user, query);
  }

  /** Kiểm trạng thái gửi của đúng thông báo trong hộp thư hiện tại */
  @Get(":notificationId/deliveries")
  @ApiOperation({ summary: "[ADMIN, UNIT] Xem trạng thái gửi từng kênh của thông báo thuộc hộp thư cá nhân" })
  deliveries(@GetCurrentUser() user: CurrentUser, @Param("notificationId", new ParseUUIDPipe({ exceptionFactory: () => new BadRequestException({ code: "VALIDATION_ERROR", message: "Mã thông báo không hợp lệ.", details: [{ field: "notificationId", messages: ["notificationId phải là UUID hợp lệ."] }] }) })) id: string) { return this.notifications.deliveryStatus(user.id, id); }

  /** Trả cấu hình kênh đã hợp nhất với giá trị mặc định, SYSTEM luôn bật */
  @Get("preferences")
  @ApiOperation({ summary: "[ADMIN, UNIT] Xem tùy chọn kênh thông báo của tài khoản đang đăng nhập" })
  preferences(@GetCurrentUser() user: CurrentUser) { return this.notifications.getPreferences(user.id); }

  /** Chỉ sửa các tùy chọn có mặt trong body, giữ những kênh còn lại */
  @Patch("preferences")
  @ApiOperation({ summary: "[ADMIN, UNIT] Cập nhật tùy chọn kênh thông báo của tài khoản đang đăng nhập" })
  updatePreferences(@GetCurrentUser() user: CurrentUser, @Body() body: NotificationPreferencesDto) { return this.notifications.setPreferences(user.id, body); }

  /** Đánh dấu ID thuộc hộp thư hiện tại; pipe chặn UUID sai trước khi truy vấn */
  @Patch(":notificationId/read")
  @ApiOperation({ summary: "[ADMIN, UNIT] Đánh dấu một thông báo trong hộp thư cá nhân là đã đọc" })
  read(@GetCurrentUser() user: CurrentUser, @Param("notificationId", new ParseUUIDPipe({ exceptionFactory: () => new BadRequestException({ code: "VALIDATION_ERROR", message: "Mã thông báo không hợp lệ.", details: [{ field: "notificationId", messages: ["notificationId phải là UUID hợp lệ."] }] }) })) id: string) { return this.notifications.markRead(user.id, id); }

  /** Đánh dấu toàn bộ thông báo chưa đọc và trả số dòng thật đã cập nhật */
  @Post("read-all")
  @ApiOperation({ summary: "[ADMIN, UNIT] Đánh dấu mọi thông báo chưa đọc trong hộp thư cá nhân" })
  readAll(@GetCurrentUser() user: CurrentUser) { return this.notifications.markAllRead(user.id); }

  /** Tạo thông báo thử cho chính mình, không gửi mạng trong transaction HTTP */
  @Post("test")
  @ApiOperation({ summary: "[ADMIN, UNIT] Tạo thông báo kiểm tra cho tài khoản đang đăng nhập và kênh đã chọn" })
  test(@GetCurrentUser() user: CurrentUser, @Body() body: TestNotificationDto) { return this.notifications.test(user.id, body.channel); }
}
