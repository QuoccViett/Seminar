# Bảo mật áp dụng trong bản demo Seminar

Cập nhật ngày 30/11/2026. Bảng dưới mô tả kiểm soát có trong mã nguồn và cấu hình demo. Trạng thái kiểm thử/deploy thực tế xem [biên bản bàn giao](./BAN_GIAO_2026-11-30.md). Không suy rộng kết quả local sang dịch vụ public.

| Kiểm soát | Cách áp dụng và nội dung có thể đưa vào báo cáo | Mã nguồn |
| --- | --- | --- |
| Mật khẩu | Bcrypt có salt; không lưu mật khẩu plaintext để đăng nhập. Tài khoản cấp mới có quy trình đổi mật khẩu lần đầu. | [Auth](../be/src/modules/auth/), [temporary password](../be/src/common/security/temporary-password.ts) |
| JWT và refresh | Access token có thời hạn, kiểm issuer/audience và trạng thái tài khoản; refresh được quản lý trong DB và thu hồi khi cần. | [Auth](../be/src/modules/auth/) |
| Phiên browser | Refresh cookie HttpOnly/Secure trên production; access token ở bộ nhớ frontend. Kiểm origin/header ở luồng cookie; không lưu token vào Web Storage. | [Auth](../be/src/modules/auth/), [frontend](../fe/src/) |
| Một tài khoản một phiên | Redis lưu SID và TTL trượt; thao tác nhận/gia hạn/thu hồi phiên dùng Lua nguyên tử. Production không cho phép bỏ qua kiểm phiên khi Redis lỗi. | [SessionService](../be/src/common/session/session.service.ts) |
| MFA cho ADMIN | TOTP, chống tái sử dụng OTP; recovery code dùng một lần và DB giữ hash. Seed mã hóa AES-256-GCM bằng khóa MFA riêng; ADMIN chưa đăng ký bị giới hạn nghiệp vụ. | [Auth](../be/src/modules/auth/), [TOTP](../be/src/common/security/totp.ts), [mã hóa](../be/src/common/security/sealed-data.ts) |
| Phân quyền và phạm vi | Guard kiểm ADMIN/UNIT, phạm vi đơn vị và quyền theo trạng thái hồ sơ; quyền được kiểm tại backend. | [Guards](../be/src/common/guards/), [evaluations](../be/src/modules/evaluations/) |
| Kiểm dữ liệu đầu vào | DTO validation, whitelist và từ chối trường ngoài contract; Prisma dùng tham số truy vấn. | [ValidationPipe](../be/src/common/pipes/api-validation.pipe.ts), [Prisma](../be/src/prisma/) |
| Giới hạn yêu cầu | Rate limit riêng cho login, refresh, MFA, mật khẩu, import/upload; store Redis và trả lỗi đóng khi kho giới hạn không dùng được. | [HTTP security](../be/src/common/middleware/http-security.ts) |
| HTTP/trình duyệt | HTTPS do nền tảng/proxy cấp; Helmet cho API, CORS allowlist, chống iframe, nosniff, no-store cho dữ liệu API. Vercel áp dụng các header được khai báo trong cấu hình frontend. | [main](../be/src/main.ts), [Vercel](../fe/vercel.json) |
| Upload và kho private | Kiểm loại/nội dung/kích thước tệp; không serve trực tiếp thư mục private. Supabase bucket phải private; không đưa service key vào frontend. | [File policy](../be/src/modules/evidences/file-policy.ts), [storage](../be/src/modules/evidences/storage.provider.ts) |
| Báo cáo | Tạo/tải cần quyền ADMIN; URL có chữ ký hết hạn và vẫn yêu cầu access token. Bytes lưu trước metadata/audit hoàn tất; retry dùng định danh ổn định và khóa DB. | [Exports](../be/src/modules/exports/), [JobsService](../be/src/common/jobs/jobs.service.ts) |
| Kho local production | Chỉ nhận kho mã hóa hoặc Supabase, không nhận local plaintext. Local demo hiện giữ AES-256-GCM cho evidence/report với khóa riêng và AAD. | [Report storage](../be/src/modules/exports/report-storage.service.ts), [sealed data](../be/src/common/security/sealed-data.ts) |
| Bí mật và log | Kiểm cấu hình lúc khởi động; `.env` không commit. HTTP log chỉ giữ request ID/phương thức/trạng thái/thời gian, không ghi URL, header hay body. | [Environment](../be/src/config/env.validation.ts), [HTTP logging](../be/src/common/middleware/http-logging.middleware.ts) |
| Cấu hình production | Bắt Redis, MFA, HTTPS origins; tắt Swagger/demo tools; không dùng JWT secret mẫu. | [Environment](../be/src/config/env.validation.ts) |
| Container local | Chạy non-root, filesystem chỉ đọc, drop capabilities, no-new-privileges; DB/Redis ở mạng private và không publish cổng. | [Compose](../deploy/compose.yml), [Dockerfile](../be/Dockerfile) |

## Phạm vi của bản demo

Ứng dụng tự thực hiện xác thực, phân quyền và các kiểm soát ở bảng trên. Redis/BullMQ phục vụ phiên, cache và điều phối công việc; BullMQ không phải cơ chế quét virus hoặc bảo vệ toàn bộ website.

Demo miễn phí không bật quét virus. Kiểm định tệp và bucket private không chứng minh tệp sạch mã độc. Không mô tả ClamAV, WAF chuyên dụng, SIEM, backup cloud tự động hoặc Redis persistence như các dịch vụ đang hoạt động trong bản public khi chưa triển khai/xác minh chúng.

Render Free ngủ và Redis Free không lưu bền; xem [giới hạn vận hành](./DEPLOY_VERCEL_RENDER.md). Đây là demo học phần, kết quả kiểm thử không phải chứng nhận đáp ứng tiêu chuẩn an toàn thông tin của cơ quan nhà nước.

## Gợi ý diễn đạt trong báo cáo

“Hệ thống áp dụng xác thực JWT, quản lý phiên tập trung bằng Redis, MFA cho quản trị viên, phân quyền theo vai trò và đơn vị, kiểm định dữ liệu đầu vào, giới hạn yêu cầu và kho tệp private. BullMQ consumer được tổ chức thành module/service và chạy cùng backend để phù hợp hạ tầng demo miễn phí. Các kết quả kiểm thử và giới hạn của môi trường triển khai được công bố riêng trong biên bản bàn giao.”
