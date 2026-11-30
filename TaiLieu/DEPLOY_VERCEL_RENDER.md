# Triển khai demo miễn phí: Vercel, Render và Docker local

## Kiến trúc đang dùng

```mermaid
flowchart LR
  Browser --> FE[Frontend Vercel]
  FE --> API[Render Free: NestJS HTTP và BullMQ consumer]
  API --> Redis[Redis-compatible Key Value Free]
  API --> DB[PostgreSQL]
  API --> Storage[Supabase Storage private]
```

[AppModule](../be/src/app.module.ts) đăng ký [RuntimeModule](../be/src/config/runtime.module.ts) và [BackgroundTasksModule](../be/src/worker/background-tasks.module.ts). RuntimeModule khởi tạo Config, Redis, Prisma và các provider chung. BackgroundTasksModule đăng ký service xử lý công việc; không import ngược AppModule.

Một backend chạy năm queue: `period-scan`, `notification-dispatch`, `credential-dispatch`, `maintenance`, `report-export`. Tám lịch gồm quét kỳ, gửi thông báo, gửi thông tin tài khoản, dọn token/minh chứng/phiên import/báo cáo mồ côi và làm nóng cache. Các provider Email/Push chỉ gửi khi được bật và cấu hình đủ; BullMQ không tự bật provider.

## Render đang có sẵn

Giữ service `Seminar`, nhánh `main`, Dockerfile `be/Dockerfile`, Docker context gốc repository, Health Check `/api/v1/health`, Auto-Deploy After CI Checks Pass. Không áp dụng Blueprint mới lên tài nguyên đang chạy để tránh tạo service trùng. [render.yaml](../render.yaml) là cấu hình tạo mới chỉ dùng hai tài nguyên Free.

| Biến | Cấu hình demo |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | PostgreSQL hiện có; giữ nguyên dữ liệu, cấu hình TLS theo nhà cung cấp |
| `REDIS_URL` | URL internal của Key Value cùng vùng, ưu tiên truy cập private |
| `BACKGROUND_QUEUE_ENABLED` / `BACKGROUND_WORKER_MODE` | `true` / `embedded` |
| `BACKGROUND_JOBS_ENABLED` | `false`; timer dự phòng không chạy song song BullMQ |
| `QUEUE_PREFIX` | `seminar`; API và consumer phải cùng prefix |
| `REPORT_EXPORT_CONCURRENCY` / `DB_POOL_MAX` | `1` / `5` để giới hạn tài nguyên demo |
| `JWT_SECRET` / `INITIAL_ACCOUNT_PASSWORD` | Giữ secret riêng đang sử dụng; không đưa vào Git/tài liệu |
| `MFA_REQUIRED_ROLES` / `MFA_ENCRYPTION_KEY` | `ADMIN` / khóa base64 32 byte riêng, giữ ổn định sau khi đăng ký MFA |
| `WEB_ORIGINS` / `PUBLIC_APP_URL` | Origin HTTPS chính xác của frontend; không có dấu `/` cuối |
| `STORAGE_ENABLED` / `STORAGE_PROVIDER` | `true` / `supabase` |
| `REPORT_EXPORT_PROVIDER` / `STORAGE_BUCKET` | `supabase` / bucket private đang dùng |
| `SUPABASE_URL` / `SUPABASE_KEY` | Chỉ đặt trên backend, giữ thông tin hiện có |
| `MALWARE_SCAN_ENABLED` | `false`; demo không chạy scanner |
| `SINGLE_SESSION_ENABLED` / `SESSION_FAIL_OPEN` | `true` / `false` |
| `RATE_LIMIT_ENABLED` | `true` |
| `SWAGGER_ENABLED` / `ENABLE_DEMO_TOOLS` | `false` / `false` |
| `BROWSER_COOKIE_SAME_SITE` | `none` nếu FE/API khác site; yêu cầu HTTPS và trình duyệt cho cookie đó |
| `TRUST_PROXY` | Mạng proxy tin cậy cụ thể; Blueprint dùng `loopback,linklocal,uniquelocal` |

Không cần `STORAGE_ENCRYPTION_KEY` khi cả kho minh chứng và báo cáo dùng Supabase. Không xóa/đổi khóa đã mã hóa dữ liệu local hoặc MFA. Nếu có `CORS_ORIGINS`, biến này được ưu tiên hơn `WEB_ORIGINS` nên phải cùng origin mong muốn.

Nếu chưa từng có khóa MFA, có thể tạo trên máy quản trị bằng:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Nhập trực tiếp vào Environment của Render và lưu bản sao riêng. Không gửi khóa qua chat hoặc đưa vào báo cáo.

## Vercel

Frontend Vite giữ `VITE_API_URL` trỏ API Render. GitHub Actions triển khai production sau khi các kiểm tra bắt buộc đạt. Thay URL API phải build lại frontend. Frontend không chạy consumer, không giữ Redis URL, khóa MFA hoặc Supabase service key.

## Local: một lệnh Docker Compose

Cấu hình [deploy/.env](../deploy/.env.example) với `RUNTIME_ENV=production`, `BACKGROUND_WORKER_MODE=embedded`, `MALWARE_SCAN_ENABLED=false`; giữ mật khẩu và khóa đang dùng để đọc dữ liệu cũ. Từ gốc repository:

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yml up -d --build --wait
```

Mặc định chạy PostgreSQL, Redis, backend tích hợp consumer, frontend và proxy. Redis/DB không mở cổng ra internet. Với cấu hình hiện tại trên máy chủ dự án, frontend local ở `https://localhost:18443`. Chứng thư local cần được máy demo tin cậy.

Sau khi chuyển từ bản cũ, dừng container worker/scanner cũ nếu còn chạy; không xóa volumes dữ liệu. Profile `external-worker` chỉ giữ cho kiểm thử tiến trình độc lập hoặc môi trường chủ động tách worker: khi dùng phải đặt API `BACKGROUND_WORKER_MODE=external`. Cấu hình bàn giao dùng embedded và không cần mở thêm terminal worker.

## Điều kiện xác nhận deploy

1. CI của đúng commit `main` thành công; kiểm Render đang Live đúng commit, không chỉ thấy trang cũ còn mở được.
2. `/api/v1/health` trả `database=up`, `redis=up`, `worker=running` và `revision` đúng release.
3. Đăng nhập, đăng ký/xác minh MFA cho ADMIN khi được yêu cầu; đọc dữ liệu và tạo/tải báo cáo.
4. Swagger production không truy cập được; endpoint cần quyền trả 401/403 khi thiếu/sai quyền.

Nếu cloud chưa có migration mới, sao lưu bằng công cụ của DB rồi chạy `prisma migrate deploy` bằng tài khoản quản trị trên đúng DB. Không reset/seed lại database thật và không dùng tài khoản kiểm thử trong production.

## Giới hạn cần ghi trong báo cáo

- Render Free ngủ sau 15 phút không có truy cập; consumer và lịch nền dừng theo backend. Không cam kết xử lý 24/7 hoặc lịch đúng giờ khi service ngủ.
- Key Value Free không có persistence qua restart; queue/cache/session có thể mất. Người dùng có thể cần đăng nhập lại. Chọn `noeviction` để tránh chủ động đẩy key hàng đợi ra khi đầy bộ nhớ.
- Đĩa Render Free không bền vững, vì vậy báo cáo/minh chứng public dùng Supabase private.
- Consumer và HTTP dùng chung CPU/RAM. Cấu hình demo giới hạn xuất báo cáo một tác vụ/lần; không xem đây là cam kết chịu tải 1.000 người trên Free.
- Các gói Free có hạn mức của nhà cung cấp. Không tạo tài nguyên trả phí trong hướng dẫn này.

Nguồn: [Render Free](https://render.com/docs/free), [Key Value](https://render.com/docs/key-value), [Vercel Functions](https://vercel.com/docs/functions/limitations).
