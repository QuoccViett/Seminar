# Hệ thống đánh giá và xếp loại đơn vị

Ứng dụng gồm NestJS 11, PostgreSQL 16/Prisma 7 và React 19/Vite/Ant Design. ADMIN quản lý kỳ, tài khoản, tiêu chí, thẩm định và báo cáo; UNIT chỉ thao tác hồ sơ của đơn vị mình. Không đăng ký công khai. Dữ liệu và quyền lấy từ backend thật; MSW chỉ được nạp trong kiểm thử tự động.

**Bàn giao demo miễn phí 30/11/2026:** đọc [TaiLieu](../../TaiLieu/README.md) để xem kiến trúc API + BullMQ consumer chung backend, cấu hình Render/Vercel, bảo mật áp dụng và kết quả kiểm tra mới nhất.

**Cấu hình MFA:** `MFA_ENABLED=true`, `MFA_REQUIRED_ROLES=ADMIN`. Quản trị viên cần thiết lập xác thực hai bước trước khi sử dụng nghiệp vụ; tài khoản đã đăng ký xác minh bằng OTP hoặc mã khôi phục khi đăng nhập. Khi cập nhật bản demo đã tạm tắt MFA, cần đặt lại biến trên Render và khởi động lại backend; giữ nguyên khóa mã hóa. Xem [trạng thái cấu hình MFA](../../TaiLieu/06_LichSu-NhatKy/TAM_TAT_MFA_DEMO_2026-11-30.md).

## Luồng nghiệp vụ

```mermaid
flowchart LR
  A[Tạo kỳ và cấu hình] --> B[Công bố]
  B --> C[Tự chấm trong cửa sổ]
  C --> D[Chờ thẩm định]
  D --> E[Thẩm định lần đầu]
  E --> F[Bổ sung theo hai mốc tự chọn]
  F --> G[Nộp sớm hoặc hết hạn]
  E --> H[Thẩm định cuối]
  G --> H
  H --> I[Chốt và xếp loại]
  I --> J[Dashboard và XLSX PDF DOCX]
```

Mọi cửa sổ dùng `[start,deadline)`, backend quyết định bằng giờ server/DB UTC, hiển thị giờ Việt Nam. Admin chọn cả hai mốc bổ sung, gồm cuối tuần; không bắt đủ bảy ngày. Một vòng bổ sung, chỉ sửa đúng mục yêu cầu và khóa ngay khi nộp/hết hạn. Lịch đã gửi không đổi bởi retry. Bốn rating có cận phần trăm theo kỳ, mặc định 85/65/50/0; khóa cấu hình sau công bố.

## Cài đặt local

Cần Node.js 22.13+ hoặc 24, npm, PostgreSQL 16 và Docker khi chạy ma trận hệ thống. Giữ lockfile; dùng `npm ci`.

1. Sao chép [mẫu BE](./be/.env.example) thành `be/.env` và [mẫu FE](./fe/.env.example) thành `fe/.env`. Không ghi đè cấu hình hiện hữu. Điền DATABASE_URL, JWT_SECRET ngẫu nhiên ít nhất 32 ký tự và origin chính xác. Giữ provider ngoài tắt cho đến khi được cấu hình chủ động.
2. Chạy các lệnh sau từ thư mục repository:

```powershell
npm ci --prefix be
npm ci --prefix fe
npm run db:generate --prefix be
npm run db:validate --prefix be
npm run db:migrate:deploy --prefix be
npm run db:seed:base --prefix be
npm run start:dev --prefix be
# Terminal khác
npm run dev --prefix fe
```

`db:seed` cũng trỏ tới seed base, chỉ tạo Admin nếu chưa có. Bắt buộc SEED_ADMIN_PASSWORD riêng; lần đăng nhập đầu phải đổi mật khẩu. Seed base chạy lại không sửa tài khoản hiện hữu. Mật khẩu mới tối thiểu tám ký tự có chữ và số, khác username/mật khẩu cũ và không phổ biến.

Demo riêng: đặt `SEED_DEMO_ENABLED=true`, `SEED_LIVE_PERIODS=true`, NODE_ENV khác production, `STORAGE_PROVIDER=local`, STORAGE_LOCAL_DIR trỏ kho riêng và SEED_CREDENTIALS_FILE trỏ tệp private rồi chạy `npm run db:seed:demo --prefix be`. Seed tạo 34 đơn vị, hai kỳ lịch sử và hai kỳ live (nháp/chờ mở sau hai phút), đủ trạng thái và bốn mức rating, minh chứng PDF/PNG/DOCX do nhóm tự tạo. UNIT mới dùng mật khẩu ban đầu `12345678`, buộc đổi lần đầu. Chạy lại giữ hồ sơ và lịch/ngưỡng của kỳ đã có. Không seed demo trên dữ liệu thật; không chạy seed trong startup. `db:reset` có guard: chỉ DB local tên `seminar_demo[_hậu_tố]`, NODE_ENV khác production, ALLOW_DEMO_RESET=true, RESET_DEMO_DATABASE và `--database=<tên>` trùng đích. Không dùng nó cho DB đang có người sử dụng; seed demo là bước riêng sau reset.

Swagger local ở `/api/docs`, JSON ở `/api/docs-json`. Production tắt Swagger và công cụ scheduler thủ công. [Contract](../../TaiLieu/02_KienTruc-API/API_CONTRACT.md), [danh sách API](../../TaiLieu/02_KienTruc-API/DANH_SACH_API.md) và [schema](./be/prisma/schema.prisma) mô tả giao ước hiện hành.

## Hướng dẫn sử dụng

Đợt riêng để kiểm tra dashboard với 15 đơn vị: trên PostgreSQL local đã migrate, đặt `SEED_DASHBOARD_ENABLED=true` rồi chạy `npm run db:seed:dashboard --prefix be`. Script thêm kỳ **Demo dashboard · 15 đơn vị · 300 điểm**, chọn năm chưa dùng và giữ nguyên các kỳ/tài khoản hiện có. Kỳ có 30 tiêu chí phẳng (5/10/15 điểm), 450 dòng chấm điểm, 90 tệp minh chứng và đủ sáu trạng thái hồ sơ. Chín hồ sơ đã chốt phủ đủ bốn mức xếp loại, gồm điểm 0/100%, các mốc 49,99/50/64,99/65/85/85,01% và đồng hạng. Tài khoản mới lưu tại `be/.tmp/dashboard-demo/credentials.json` hoặc `DASHBOARD_DEMO_CREDENTIALS_FILE`, bắt buộc đổi mật khẩu lần đầu; chạy lại giữ nguyên dữ liệu mẫu. Script từ chối production, DB ngoài máy local và kho Supabase. Để kiểm tra lại dữ liệu đã seed bằng PostgreSQL thật, đặt `DASHBOARD_DEMO_VERIFY=true` rồi chạy `node --import tsx --test test/integration/dashboard/dashboard-demo.test.ts` trong `be`.

- ADMIN → Quản lý tài khoản: tạo lẻ hoặc chọn **Tạo hàng loạt / Import Excel**, nhập số lượng để tạo bản xem trước, tải Excel về bổ sung thông tin/email rồi nhập lại và xác nhận tạo. Bản xem trước chưa tạo tài khoản. Tạo/reset tự xếp email gửi nền; **Gửi lại email đăng nhập** chỉ dành cho tài khoản chưa đổi mật khẩu được cấp. Phân trang dùng cố định 10 dòng và chỉ hiện khi có nhiều hơn một trang; xem [ghi chú giao diện và công thức dashboard](../../TaiLieu/06_LichSu-NhatKy/PHAN_TRANG_GIAO_DIEN_DASHBOARD_2026-11-30.md).
- ADMIN → Cấu hình: tạo kỳ/năm, mốc tự chấm, cây tiêu chí và bốn ngưỡng. Tổng lá phải khớp tổng kỳ; kiểm điều kiện rồi công bố. Mỗi năm một kỳ; thay ngưỡng chỉ trước công bố.
- UNIT → Tổng quan (`/unit/dashboard`), Hồ sơ tự chấm (`/unit/records`), Hộp thư thông báo (`/unit/notifications`), Hồ sơ cá nhân (`/unit/profile`): nhập điểm/diễn giải, upload hoặc link minh chứng, lưu nháp rồi nộp. PDF, ảnh và Word (`.doc`/`.docx` chuyển HTML an toàn trong iframe) đều hỗ trợ xem trực tiếp tại chỗ hoặc tải về. Giữ nháp khi lỗi và xem thông báo server về quyền/hạn.
- ADMIN → Hồ sơ: so tự chấm/thẩm định, ghi lý do khi giảm điểm, hoàn tất lượt đầu. Chọn mục và ghi chú bổ sung, chuyển giai đoạn sang `SUPPLEMENT` kèm hai mốc giờ Việt Nam để mở vòng bổ sung đồng loạt. Sau nộp/hết hạn, tiếp tục thẩm định cuối và xác nhận chốt.
- ADMIN → Tổng quan gồm ba tab (`Tiến độ`, `Bảng xếp hạng`, `Phân tích`) đọc dữ liệu thật của kỳ đã chọn; báo cáo XLSX tổng hợp và PDF/DOCX biên bản được backend tạo, tải qua URL ngắn hạn kèm phiên ADMIN. Báo cáo và audit không chứa key kho hoặc credential.

## Kiểm thử

```powershell
npm run lint --prefix be
npm run build --prefix be
npm run test:unit --prefix be
npm run lint --prefix fe
npm test --prefix fe
npm run build --prefix fe
```

Kiểm thử tích hợp tạo/reset/import, email tự gửi/gửi lại và đăng nhập hai bước: sau khi build BE và áp migration vào DB riêng tên `onboarding_test_*`, đặt `ONBOARDING_TEST_DATABASE_URL` rồi chạy `node --import tsx --test test/integration/auth/account-onboarding.test.ts` từ `be`. Test chỉ dùng Mailpit loopback, mặc định SMTP `1038` và HTTP `8038` (đổi qua `ONBOARDING_SMTP_PORT`, `ONBOARDING_MAILPIT_URL`); không gửi thư ra ngoài. Timer gửi nền chạy thật, không bấm xác nhận email hoặc gọi worker thủ công.

Bộ [VC17](../../TaiLieu/03_KiemThu/VC17_KIEM_THU.md) cần PostgreSQL local mới tên `vc17_control_test` và Mailpit ở 1025/8025, Chromium (`npx playwright install chromium` trong BE). Chỉ định VC17_ADMIN_DATABASE_URL rồi chạy `npm run test:vc17 --prefix be`. Runner tạo DB mới cho mỗi suite và từ chối DB đã tồn tại; không reset dữ liệu. Mặc định gồm unit (`be/test/unit/`), ba TZ, HTTP/PG (`be/test/integration/<tính-năng>/`), upgrade/race, tải, hai vai trò browser và coverage. Chọn VC17_SUITES chỉ khi chẩn đoán; ghi rõ phần đã chọn.

Kiểm Supabase thật: chỉ định project/service key trong môi trường BE và `VC10_SUPABASE_BUCKET` là bucket private dành kiểm thử, build BE rồi chạy `npm run test:supabase --prefix be`. Script kiểm ACL, upload/download bytes và dọn đúng object UUID của lượt kiểm; báo cáo local không chứa secret. Đây là kiểm provider, cần kết hợp ma trận quyền HTTP/browser để nghiệm thu tích hợp đầy đủ.

## Sửa validation và đo tải 1.000 người (28/11/2026)

Cảnh báo sắp hết hạn của tự chấm và bổ sung dùng cùng một quy tắc ở hồ sơ và scheduler: thời gian nhắc trước hạn = `min((kết thúc - bắt đầu) / 2, 24 giờ)`. Ví dụ 10 phút → nhắc khi còn 5 phút, 30 phút → 15 phút, 2 giờ → 1 giờ, từ 48 giờ → còn 24 giờ. Không nhắc trước cửa sổ hoặc sau khi nộp/hết hạn. Hộp thư được scheduler quét mỗi phút; hồ sơ UNIT đang mở được polling mỗi 30 giây (và tạm dừng khi tab ẩn), nên thông báo có độ trễ tương ứng nhịp quét.

Form lưu kỳ chặn thời gian bắt đầu không còn ở tương lai, API kiểm lại theo giờ server cả khi tạo/sửa (kể cả PATCH ghép với lịch đã lưu). Nháp vẫn được để trống lịch. Form và API tiêu chí chặn điểm con vượt cha, tổng con trực tiếp vượt cha, giảm điểm cha xuống dưới tổng con và chuyển nhánh sang cha không đủ điểm. Trong lúc cấu hình, tổng con được nhỏ hơn cha; điều kiện bằng nhau vẫn được kiểm khi công bố.

Repo trước đây chỉ có bài tải nhẹ 34 người ở VC17. Bộ [fixture](./be/scripts/load-test-fixture.mjs) và [kịch bản k6](./be/test/load/workload.k6.js) bổ sung 1.000 danh tính UNIT riêng, cùng một kỳ, tăng tải 100 → 250 → 500 → 1.000 và giữ 1.000 trong ba phút. Mỗi VU nghỉ 1–3 giây giữa thao tác; 80% đọc hồ sơ/tổng điểm/chuông, 20% lưu điểm. Đây là phiên đã xác thực, gọi NestJS và PostgreSQL thật với dữ liệu giả; không dùng MSW trả 200 giả để suy ra sức chịu tải. Fixture tạo JWT test đúng issuer/audience và guard vẫn đọc tài khoản thật trong DB. Bài này chưa đo login, upload, công bố 1.000 hồ sơ, báo cáo hoặc tốc độ render trình duyệt.

Chốt tiêu chí trước khi chạy: tỷ lệ lỗi <1%, p95 đọc <800 ms, p95 ghi <1.500 ms; `load:verify` phải xác nhận đủ mọi người đã lưu đúng hồ sơ/điểm. p95 là thời gian mà 95% request hoàn tất trong đó. k6 xuất RPS, p90/p95, tỷ lệ lỗi; thu thêm CPU/RAM của BE/DB, số connection và lock wait/slow query để giải thích giới hạn. 1.000 tài khoản trong DB khác với 1.000 người hoạt động đồng thời; bài ramping VU cũng không tương đương 1.000 request đến đúng một thời điểm. Với bài đo này, dữ liệu giả có ba tiêu chí; lượt nghiệm thu nên bổ sung cây và lịch sử đủ lớn như thực tế.

Chạy từ thư mục repository trong **PowerShell riêng**, cần Docker đang chạy và k6 đã cài. Dùng DB/container mới, không dùng DB dev/production đang có người thao tác. Không ghi đè cấu hình hiện có; các biến dưới chỉ tồn tại trong terminal kiểm tải:

```powershell
$env:NODE_ENV = 'test'
$env:LOAD_DB_PASSWORD = node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))"
$env:JWT_SECRET = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
$env:JWT_ISSUER = 'seminar'
$env:JWT_AUDIENCE = 'seminar-client'
$env:LOAD_TEST_DATABASE_URL = "postgresql://seminar_load:$($env:LOAD_DB_PASSWORD)@127.0.0.1:5544/seminar_load_test"
$env:DATABASE_URL = $env:LOAD_TEST_DATABASE_URL
$env:PORT = '3001'
$env:WEB_ORIGINS = 'http://127.0.0.1:5173'
$env:CORS_ORIGINS = 'http://127.0.0.1:5173'
$env:PUBLIC_APP_URL = 'http://127.0.0.1:5173'
$env:EMAIL_ENABLED = 'false'
$env:WEB_PUSH_ENABLED = 'false'
$env:ZALO_ZNS_ENABLED = 'false'
$env:STORAGE_ENABLED = 'false'
$env:STORAGE_PROVIDER = 'local'
$env:STORAGE_LOCAL_DIR = 'be/.tmp/load-test/storage'
$env:REPORT_EXPORT_PROVIDER = 'local'
$env:REPORT_EXPORT_DIR = 'be/.tmp/load-test/reports'
$env:RATE_LIMIT_ENABLED = 'true'
$env:LOAD_TEST_BASE_URL = 'http://127.0.0.1:3001'
docker run --name seminar-load-postgres -e POSTGRES_USER=seminar_load -e POSTGRES_PASSWORD=$env:LOAD_DB_PASSWORD -e POSTGRES_DB=seminar_load_test -p 127.0.0.1:5544:5432 -d postgres:16
# Chờ pg_isready báo accepting connections trước khi chạy migration
docker exec seminar-load-postgres pg_isready -U seminar_load -d seminar_load_test
npm run db:migrate:deploy --prefix be
npm run build --prefix be
npm run load:seed --prefix be
node be/dist/main.js
```

Trong terminal khác, chạy smoke trước, rồi bài 1.000 VU. Fixture có phiên/hạn hai giờ và chỉ trỏ backend local đã chỉ định. Lưu kết quả trước/sau thay đổi với cùng cấu hình máy, commit và dữ liệu; muốn chạy lượt mới hoàn toàn thì dùng DB mới và lưu fixture/kết quả lượt cũ riêng. Script không tự reset DB hay ghi đè fixture.

```powershell
k6 run -e TARGET_VUS=5 -e RAMP_DURATION=2s -e HOLD_DURATION=15s --summary-export=be/.tmp/load-test/smoke.json be/test/load/workload.k6.js
k6 run --out json=be/.tmp/load-test/timeseries-1000.json --summary-export=be/.tmp/load-test/summary-1000.json be/test/load/workload.k6.js
# Ở terminal đã đặt LOAD_TEST_DATABASE_URL và NODE_ENV=test, sau lượt 1.000 VU:
npm run load:verify --prefix be
docker stats --no-stream seminar-load-postgres
```

`be/.tmp/load-test/users.json` chứa token private, không chia sẻ/commit. Chỉ chia sẻ summary và kết quả integrity đã bỏ credential. Kết quả smoke 5 người không đủ để chạy `load:verify` cho bộ 1.000 danh tính; phải hoàn tất lượt 1.000. Kết quả local chưa đại diện cho máy triển khai, proxy/HTTPS hay độ trễ người dùng thật. Với máy phát tải riêng, chạy một bản môi trường test tương đương và điều chỉnh quy trình cấp fixture/đích có chủ đích, không dùng token test trên production.

Hướng tối ưu dựa trên source hiện tại (cần đo trước/sau, chưa phải kết luận đã chịu được 1.000 người):

- Lệnh ghi và đọc cần reconcile lấy `FOR SHARE` trên kỳ, rồi `FOR UPDATE` trên từng hồ sơ; thay lịch/giai đoạn lấy khóa độc quyền trên kỳ. Đọc detail/summary chưa quá hạn dùng snapshot JOIN nhất quán và giờ DB, khi tới hạn sẽ đọc lại dưới khóa để cập nhật nguyên tử. Phải giữ thứ tự khóa và kiểm lại race công bố, deadline, scheduler khi tối ưu truy vấn.
- Giảm dữ liệu và query của từng lần lưu: hiện context tải cây, mọi điểm và minh chứng; tách truy vấn/response chỉ cho lá đang lưu. Hồ sơ UNIT đã tăng nhịp polling lên 30 giây và tạm dừng khi tab ẩn (`startVisiblePolling`).
- Đọc `EXPLAIN (ANALYZE, BUFFERS)`, lock wait và pool queue để chọn index hoặc chỉnh pool/PgBouncer; không tăng số connection mù quáng. Giữ API phân trang; cache dữ liệu cấu hình đã công bố và aggregate có invalidation/quyền rõ ràng.
- Khi CPU/query đã được xử lý mới cân nhắc nhiều replica, dùng store rate limit chung qua Redis (`rate-limit-redis` đã tích hợp khi có `REDIS_URL`), kiểm worker/scheduler và chuyển công việc nặng xuất báo cáo/thông báo sang hàng đợi. FE dùng bản build qua Nginx/CDN. Test upload/report/login riêng, giữ giới hạn login: 1.000 login từ cùng IP sẽ gặp 429 theo thiết kế, không coi đó là phép đo năng lực toàn hệ thống.
- Để báo cáo cho giảng viên: ghi cấu hình máy + commit, mô hình tải, bảng từng mức VU với RPS/p95/lỗi/CPU/RAM/lock wait, biểu đồ trước/sau và kết quả kiểm dữ liệu. Nếu không đạt ở 1.000, báo mức đạt cao nhất cùng lỗi/nút nghẽn đo được và chạy lại cùng bài sau tối ưu.

## Docker và HTTPS (triển khai)

Doanh nghiệp xem [phiếu chuẩn bị máy chủ](../../TaiLieu/04_TrienKhai/CHUAN_BI_MAY_CHU.md) trước khi cấp máy và tên miền.

[Compose triển khai](./deploy/compose.yml) gồm PostgreSQL, migration riêng, cấp quyền DB app, BE, FE Nginx và Caddy. DB không mở port ra host; chỉ proxy mở HTTP/HTTPS. Runtime chạy user node và role `seminar_app` không superuser, không UPDATE/DELETE/TRUNCATE audit/history. Migration dùng role owner riêng và hoàn tất trước BE nhận request.

Sao chép [mẫu cấu hình triển khai](./deploy/.env.example) thành `deploy/.env`. Tạo POSTGRES_PASSWORD, DB_APP_PASSWORD và JWT_SECRET bằng chuỗi ngẫu nhiên riêng (hex giúp URL DB hợp lệ); mật khẩu cấp tài khoản ban đầu/reset là `12345678`. Điền APP_HOST/domain và DNS tới máy chủ, mở 80/443; production giữ RUNTIME_ENV=production, HTTPS, SWAGGER_ENABLED=false và ZNS tắt. Caddy tự quản lý chứng chỉ; localhost dùng CA local, cần tin cậy CA trên thiết bị khi thử Push. Cấu hình PostgreSQL/NTP host ở UTC, không sửa giờ hệ thống để demo.

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yml config --quiet
docker compose --env-file deploy/.env -f deploy/compose.yml up -d --build --wait
# Seed có chủ đích; đặt SEED_ADMIN_PASSWORD trong deploy/.env trước khi chạy
docker compose --env-file deploy/.env -f deploy/compose.yml run --rm seed
```

Với demo development có file: RUNTIME_ENV=development, STORAGE_ENABLED=true, STORAGE_PROVIDER=local. Demo seed cần thêm SEED_DEMO_ENABLED=true và chạy `docker compose --env-file deploy/.env -f deploy/compose.yml run --rm seed npx tsx prisma/seed.ts`. Production dùng bucket Supabase private hoặc `encrypted-local` trên volume riêng bền vững; không đưa service key/khóa mã hóa vào FE. Khi chọn `encrypted-local`, minh chứng và báo cáo dùng AES-256-GCM, cần `STORAGE_ENCRYPTION_KEY` base64 32 byte, `REPORT_EXPORT_PROVIDER=encrypted-local` và bản sao khóa ngoài máy chủ. Không dùng lại khóa MFA. Tệp plaintext hiện hữu cần backup rồi chuyển đổi bằng script trước khi khởi động bản mới; không tự giải mã thử bằng khóa khác. Compose mặc định tắt Email/Push/ZNS; để gửi thật phải cấu hình các biến tương ứng từ mẫu BE, khóa AES/VAPID và kiểm đúng người nhận. ZNS là tùy chọn chưa kích hoạt, không yêu cầu gửi thật khi demo.

Production bắt buộc Redis, MFA cho ADMIN (`MFA_REQUIRED_ROLES=ADMIN`) và `MFA_ENCRYPTION_KEY` base64 32 byte riêng. ADMIN chưa đăng ký MFA chỉ được xem tài khoản, đổi mật khẩu và thiết lập MFA; API nghiệp vụ trả 403 cho đến khi hoàn tất. Menu tài khoản → Xác thực hai bước để quét QR, xác nhận OTP và lưu mười mã khôi phục chỉ hiển thị một lần. Seed mã hóa trong DB, mã khôi phục chỉ lưu hash; OTP/mã khôi phục chỉ dùng một lần. Đổi thiết bị cần mật khẩu cùng yếu tố hiện hữu và chỉ thay seed sau khi xác nhận thiết bị mới. Bật/tắt/thay MFA thu hồi phiên, cần đăng nhập lại. Không tắt MFA bắt buộc qua API.

Demo miễn phí đặt `MALWARE_SCAN_ENABLED=false`, không chạy scanner; upload vẫn kiểm loại/nội dung/kích thước và lưu trong kho private. Không xem kiểm định tệp là bảo đảm sạch virus. ClamAV chỉ là tích hợp tùy chọn qua profile `scanner`; khi chủ động bật, lỗi/timeout vẫn trả 503. Không mở cổng Redis hoặc PostgreSQL ra host. API/frontend dùng filesystem chỉ đọc, bỏ capability và chặn tăng quyền; volume private vẫn ghi được.

HTTP runtime có rate limit riêng login/IP/username, refresh, đổi mật khẩu, logout, onboarding, import, upload và retry. API trả `Cache-Control: no-store`; JSON 1 MiB, Excel 5 MiB, minh chứng 10 MiB. TRUST_PROXY mặc định không tin proxy; Compose chỉ tin mạng container riêng. Có `REDIS_URL` thì các replica dùng chung bộ đếm, mỗi limiter có prefix riêng; kho rate limit lỗi trả 503 và chặn thao tác. Thiếu Redis dùng bộ đếm trong process cho một replica. Log requestId/method/status/duration, không URL/header/body/secret. Health `/api/v1/health` kiểm DB; dùng `docker compose ... ps` và log để theo dõi, không xuất env ra báo cáo.

## Backup, restore và rollback

[Script backup/restore](./deploy/backup-restore.mjs) dừng BE ngắn để chụp DB cùng volume private, lưu pg_dump custom, file và checksum tất cả bảng. [Công cụ mã hóa backup](./deploy/backup-crypto.mjs) nhận `BACKUP_ENCRYPTION_KEY` riêng, mã hóa AES-256-GCM theo stream, kiểm giải mã/hash trước báo thành công và không ghi đè thư mục đích. Lưu bản mã và khóa ở hai nơi có kiểm soát truy cập; dọn bản plaintext tạm sau khi kiểm phục hồi. Bucket Supabase cần backup object riêng theo namespace và đối chiếu với DB snapshot; script local không bao gồm bucket thật.

```powershell
node --env-file=deploy/.env deploy/backup-crypto.mjs encrypt deploy/backups/buoi-demo deploy/backups/buoi-demo-encrypted
node --env-file=deploy/.env deploy/backup-crypto.mjs decrypt deploy/backups/buoi-demo-encrypted deploy/backups/buoi-demo-restore
# Dừng API/worker, backup và kiểm phục hồi trước khi chuyển kho plaintext sang encrypted-local:
docker compose --env-file deploy/.env -f deploy/compose.yml run --rm --no-deps backend node scripts/migrate-private-storage.mjs
docker compose --env-file deploy/.env -f deploy/compose.yml run --rm --no-deps backend node scripts/migrate-private-storage.mjs --apply
```

```powershell
node deploy/backup-restore.mjs backup seminar-demo deploy/.env deploy/backups/buoi-demo
# Sao chép env sang deploy/.env.restore, đặt port riêng và cùng cấu hình dữ liệu phù hợp
node deploy/backup-restore.mjs restore seminar-restore-rehearsal deploy/.env.restore deploy/backups/buoi-demo
```

Restore chỉ chấp nhận project mới `seminar-restore-*` và DB trống, đối chiếu checksum rồi khởi động BE/FE/proxy. Không reset DB nguồn. Kiểm login/me, hồ sơ, minh chứng, báo cáo và provider được bật sau restore. Trước release lưu RELEASE_TAG/ảnh Docker và backup; rollback về ảnh trước chỉ khi schema tương thích, không chạy migrate reset/down trên DB thật. Khi migration không tương thích, phục hồi DB/bucket snapshot sang môi trường mới và đổi traffic sau kiểm smoke. Giữ credential/JWT/khóa mã hóa ngoài backup Git và giữ key cũ cần giải mã outbox khi khôi phục.

## Kết quả kiểm và giới hạn

[Biên bản hoàn thiện 24/11](../../TaiLieu/06_LichSu-NhatKy/HOAN_THIEN_2026-11-24.md) ghi test, browser, HTTPS và restore đã kiểm cùng phần cần môi trường thật.

## Bàn giao và diễn tập

Xem [kịch bản nghiệm thu](../../TaiLieu/01_HuongDan/DEMO_NGHIEM_THU.md), [slide trình chiếu](../../TaiLieu/05_BaoCao-Word/bao-ve.html) và [slide PDF](../../TaiLieu/05_BaoCao-Word/BAO_VE_DO_AN.pdf). Các bằng chứng lịch sử nằm trong tài liệu VC tương ứng; kết quả local chỉ xác nhận bản/DB đã kiểm. Chỉ đóng Supabase, triển khai public, Email/Push thật và hai lần diễn tập trên URL bảo vệ sau khi có môi trường/thiết bị được chỉ định và kết quả thực tế.

### Phiên đăng nhập và Redis

Cấu hình `REDIS_URL` để chia sẻ phiên giữa các backend; để trống dùng bộ nhớ của từng tiến trình, phù hợp phát triển một replica. `SINGLE_SESSION_ENABLED` mặc định `true`; `SESSION_TTL_SECONDS` mặc định 300 (tối thiểu 60); `SESSION_FAIL_OPEN` mặc định `false`. Production buộc kiểm phiên và cấm fail-open; khi Redis lỗi, thao tác cần kiểm phiên trả 503. Health và metric `seminar_session_store_errors_total` ghi nhận sự cố. Triển khai compose cần đặt `REDIS_PASSWORD` ngẫu nhiên, an toàn trong URL. Migration phải chạy trước backend; các token cũ không có `sid` phải đăng nhập lại.

Trình duyệt gửi `X-Browser-Session: 1` trên login/refresh/logout/change-password và dùng cookie refresh HttpOnly; production thêm Secure và tiền tố `__Host-`, Path=/, không Domain. Backend kiểm Origin chính xác theo allowlist trước khi đọc cookie hoặc tạo phiên. Access token chỉ ở bộ nhớ; reload dùng cookie để khôi phục. Token cũ trong Web Storage bị xóa khi nạp bản mới, cần đăng nhập lại lần đầu nâng cấp. API client không gửi header này vẫn dùng hợp đồng token trong JSON/body. `BROWSER_COOKIE_SAME_SITE=lax` là mặc định cho cùng site; chọn `none` chỉ cho production HTTPS ở hai site khác nhau, có thể bị trình duyệt chặn cookie bên thứ ba. Ưu tiên reverse proxy cùng origin hoặc tên miền FE/API cùng site.

Tài khoản ADMIN/UNIT tạo mới hoặc được Admin reset dùng mật khẩu ban đầu `12345678`, bắt buộc đổi sau đăng nhập. API và giao diện quản trị không trả mật khẩu hoặc bản băm. Khi kênh email được cấu hình, tạo/reset/import tự xếp thư gửi nền chứa tên đăng nhập, mật khẩu ban đầu và liên kết đăng nhập. Nút gửi lại dùng khi người nhận chưa đổi mật khẩu; trạng thái đã xếp hàng khác với provider đã tiếp nhận thư. Đăng nhập kiểm tên đăng nhập/mật khẩu trước rồi mới mở bước nhập OTP; mã sai giữ bước nhập để thử lại hoặc hủy. Các tài khoản hiện có giữ mật khẩu cho đến khi chính chủ đổi hoặc Admin reset.

Đo tải với Redis cần đặt `LOAD_TEST_REDIS_URL` cùng Redis mà backend dùng trước khi chạy fixture; fixture tạo khóa phiên có TTL. Không dùng fixture cho cơ sở dữ liệu thật.

Prisma Client bật `relationJoins` để đọc quan hệ bằng JOIN tại PostgreSQL, giảm số truy vấn và công việc ghép dữ liệu trong Node khi chịu tải. Cần chạy lại `npm run db:generate --prefix be` trước build sau khi cập nhật schema. Đây là cấu hình sinh client, không thêm migration database. Khóa kỳ/hồ sơ và quy tắc quyền vẫn được kiểm bằng các bộ tích hợp/race hiện có; số đo tải phải lấy từ bản build đã sinh lại client.

Prisma dùng định dạng lỗi `minimal` để tránh tạo callsite ở từng truy vấn; filter API tiếp tục chuẩn hóa mã và thông báo. Phase 2 cache danh tính cho cả đọc/ghi, mặc định `AUTH_CACHE_TTL_MS=60000` (0–60000); `/auth` và `RequireFreshUser` luôn đọc DB. Các use-case đổi mật khẩu/quyền/trạng thái/đơn vị tăng version sau commit, khóa đơn vị xóa quyền của toàn bộ tài khoản liên quan; rollback không chạy hook. `credentialVersion` vẫn được so ở mọi cache-hit.

POST `/api/v1/auth/heartbeat` kiểm tra phiên còn hiệu lực mà không gia hạn (dùng `POST /api/v1/auth/activity` để gia hạn phiên trượt), nên không xóa cache danh tính hoặc nghiệp vụ. Với Redis, `RuntimeCache` gộp request trong L1 tối đa 1,5 giây và dùng L2 JSON có lease chống stampede. Key `ns:{namespace}:v{global}.{version}:...` dùng bộ đếm `ver:ns:{namespace}`; không SCAN/KEYS. Chỉ bộ đếm version không có TTL. Redis lỗi đọc thẳng DB; khi kết nối lại tăng epoch toàn cục để không dùng dữ liệu quyền cũ. Thiếu Redis giữ cache một tầng trong process.

Cấu hình tiêu chí/ngưỡng đã công bố cache 10 phút theo kỳ; phase/lịch vẫn đọc từ hàng kỳ, khóa kỳ/hồ sơ giữ nguyên. Không cache hồ sơ riêng của đơn vị. Dashboard ADMIN chuẩn hóa thứ tự query, lưu JSON đã chuyển Date/Decimal, mặc định `DASHBOARD_CACHE_TTL_MS=15000` (0–60000); ghi điểm, thẩm định, chốt và chuyển trạng thái xóa version. Chuông cache 15 giây theo user, xóa sau enqueue/fanout/đọc/đọc tất cả. Metric `seminar_cache_requests_total{result="l1|l2|miss|bypass"}` cung cấp hit ratio.

CI thường chạy quét secret, lint, build, unit và tích hợp backend/frontend. Bộ VC17 toàn hệ thống với `REDIS_URL` trống và có Redis chạy theo yêu cầu: chọn workflow `CI Checks`, bật `full_system=true`; lần chạy này không triển khai frontend. Deploy thông thường chờ CI thường, không chờ VC17 đầy đủ, vì vậy cần chủ động chạy VC17 trước các đợt nghiệm thu. Để đo Phase 2, chọn workflow `CI Checks`, `load_test=true`, `phase2=true`: chạy smoke 5 VU rồi 1.000 VU trên hai bản, đo query/25 lệnh ghi sau warm-up và lưu artifact `phase2-load-results`. Baseline mặc định là main trước Phase 2 (`a5f9a89`), có thể chỉ định `baseline_ref`; checkout riêng và giữ rate limit. Baseline dùng TTL danh tính 5000 ms (giới hạn Phase 1), Phase 2 dùng mặc định mới 60000 ms; ghi rõ cấu hình từng bản trong kết quả để đánh giá đúng tác động của Phase 2. [Bộ kiểm hai replica](./be/test/integration/cache/runtime-cache.test.ts) kiểm hook sau commit, rollback và cấu hình kỳ trên DB thử riêng.

Để chạy năm bước nghiệm thu thực tế, dùng PostgreSQL local riêng có DB điều khiển `vc17_control_test` và container Redis local tên bắt đầu `seminar-phase2-`, không có mật khẩu, chỉ publish loopback. Sau build BE, đặt `PHASE2_ADMIN_DATABASE_URL`, `TEST_REDIS_URL` và `PHASE2_REDIS_CONTAINER`, rồi chạy `node be/scripts/verify-phase2.mjs` từ gốc repo. Script tạo DB mới, dùng cổng 3000/3001, kiểm tên/port trước khi dừng Redis và luôn bật lại khi kết thúc; bằng chứng JSON không chứa credential nằm trong `be/.tmp/phase2_acceptance_test_*/result.json`. [Kết quả nghiệm thu cục bộ](../../TaiLieu/07_MinhChung/PHASE2_KIEM_THU_2026-11-29/acceptance.json) lưu năm bước đã chạy trong thư mục tài liệu chung của workspace.

Nếu cần tìm chi phí CPU trên Linux, bật thêm `profile_only=true` cùng `load_test=true` trong CI. Job có tên chẩn đoán riêng, chỉ chạy Phase 1 với profiler, ramp 10 giây và giữ 60 giây; `result.passed` luôn false nên không dùng số đo này để nghiệm thu. Artifact chỉ thêm bảng tên hàm/module và số mẫu, giữ profile thô và log/fixture trong thư mục private. Lượt nghiệm thu thông thường vẫn chạy hai bản, không profiler, ramp/hold và ngưỡng không đổi.

GET tổng điểm chỉ chọn ID cây tiêu chí, điểm tự chấm và ngưỡng cùng metadata của hồ sơ/kỳ; không tải diễn giải, minh chứng hoặc thông tin người thẩm định. Kết quả dùng chung phép tính Decimal với chi tiết hồ sơ. Khi quá hạn, cả hai đường đọc vẫn đọc lại đầy đủ dưới khóa trước reconcile. Bộ chuyển JSON duyệt trực tiếp thuộc tính để giảm mảng tạm trong cây lớn, giữ nguyên Date/Decimal/BigInt và thuộc tính dữ liệu `__proto__`.

GET chi tiết bỏ timestamp nội bộ không xuất ra API và chỉ chọn metadata công khai của minh chứng; không tải key storage. PUT lưu một ô lọc score theo criterionId ngay trong snapshot đã khóa, đọc tiêu chí đích/con trực tiếp để kiểm lá và toàn bộ lịch/trạng thái để kiểm quyền, deadline và audit. Reconcile chỉ dùng metadata hồ sơ/kỳ, không phụ thuộc danh sách score. Use-case nộp vẫn tải toàn bộ score để kiểm đủ điểm/minh chứng.

Bài k6 bắt buộc `session_replaced == 0`. Khi lưu nhiều lượt đo, đặt `LOAD_TEST_INTEGRITY_PATH` để mỗi lượt có kết quả kiểm dữ liệu riêng.

Nghiệm thu tám kịch bản Phase 1 trên compose mới (cần Docker và Chromium của Playwright, cổng 3006/5186/5556/6386/8086/8446 còn trống):

```powershell
node be/scripts/prepare-phase1-acceptance.mjs
docker compose --env-file be/.tmp/phase1-acceptance/compose.env -p seminar-phase1-acceptance -f deploy/compose.yml -f be/.tmp/phase1-acceptance/compose.override.yml up -d --build --wait
Push-Location be
$env:PHASE1_CONFIG_PATH = '.tmp/phase1-acceptance/private.json'
$env:PHASE1_RESULTS_PATH = '.tmp/phase1-acceptance/results.json'
node scripts/verify-phase1.mjs
Pop-Location
```

Script tạo tài khoản giả trong DB nghiệm thu, kiểm UNIT/ADMIN, TTL 60 giây, đổi về TTL 300 giây, chạy trang nền Chrome có `document.visibilityState === 'hidden'` trên ba phút với đồng hồ/HTTP thật, kiểm nhiều tài khoản cùng IP, rồi dừng và bật lại Redis của đúng project. Trang nền được tạo bằng CDP, không sửa thuộc tính visibility hoặc giả lập heartbeat. Kết quả JSON không chứa credential. Cấu hình private nằm trong thư mục test được Git bỏ qua; không chia sẻ hoặc commit các tệp cấu hình/token.

Chạy tay workflow `CI Checks` trên nhánh cần kiểm, chọn `load_test=true` để chạy riêng [bài đo đối chiếu Phase 1](./be/scripts/benchmark-phase1.mjs) trên Linux và bỏ qua deploy frontend. Job checkout `main` riêng, cài đúng hai lockfile, dùng hai DB mới, role ứng dụng bị hạn chế, Redis có mật khẩu/AOF và giữ rate limit. Mỗi bản chạy smoke 5 VU rồi 1.000 VU theo cùng kịch bản; job chỉ đạt khi bản Phase 1 qua ngưỡng và hậu kiểm đủ 1.000 hồ sơ. Artifact `phase1-load-results` lưu cấu hình máy, commit, summary, metric và integrity; fixture cùng log tiến trình nằm ở thư mục private riêng và không được upload.

## Phase 3: BullMQ, worker và cronjob

Có `REDIS_URL` và `BACKGROUND_QUEUE_ENABLED=true`, API đưa báo cáo vào BullMQ. Mặc định `BACKGROUND_WORKER_MODE=embedded`: module/service consumer chạy ngay trong backend, dùng chung Prisma và storage; chỉ cần `npm run build` rồi `npm start`, hoặc một lệnh Docker Compose. Không Redis hoặc tắt queue thì giữ xử lý inline và timer cũ khi `BACKGROUND_JOBS_ENABLED=true`. Chế độ tách riêng chỉ dùng khi chủ động đặt API `BACKGROUND_WORKER_MODE=external` và chạy `npm run start:worker` với cùng DB, Redis, prefix và storage. Render Free dùng embedded, không cần Render Background Worker. Xem [hướng dẫn hiện hành](../../TaiLieu/04_TrienKhai/DEPLOY_VERCEL_RENDER.md).

```mermaid
flowchart LR
  Browser --> API
  API --> Redis
  Worker --> Redis
  API --> PostgreSQL
  Worker --> PostgreSQL
  API --> Storage[Kho private dùng chung]
  Worker --> Storage
```

Worker upsert tám scheduler theo ID: quét kỳ mỗi phút UTC; gửi thông báo và credential mỗi 5 giây; dọn token mỗi 30 phút, minh chứng mỗi 5 phút, phiên import mỗi 15 phút, báo cáo mồ côi mỗi giờ; làm nóng cache mỗi phút. Năm queue không chứa dấu hai chấm, prefix mặc định `seminar`. Concurrency nền là 1; báo cáo mặc định 2. Mỗi job thử tối đa 5 lần, backoff exponential từ 2 giây; giữ job hoàn tất 1 giờ/tối đa 1000, job lỗi 7 ngày. Key cấu trúc BullMQ có TTL trượt 30 ngày, gia hạn bằng SCAN mỗi 10 giây và sau đăng ký/thêm job; giữ nguyên TTL ngắn của lock. Cần khởi động lại trong 30 ngày nếu toàn bộ API/worker ngừng hoạt động để không hết retention của namespace queue.

`POST /admin/reports/exports` vẫn trả metadata READY sau khi bytes, metadata và audit hoàn tất. API kiểm quyền/phạm vi trước enqueue; worker dùng UUID exportId ổn định và khóa advisory PostgreSQL để retry/stalled không ghi trùng. Chờ quá `REPORT_EXPORT_WAIT_MS=110000` trả `504 REPORT_EXPORT_TIMEOUT`, job tiếp tục và báo cáo sẽ hiện trong danh sách; không tự gửi lại POST ngay. Redis lỗi trả `503 REPORT_QUEUE_UNAVAILABLE` cho xuất báo cáo, API hồ sơ vẫn dùng DB. Thêm `BACKGROUND_QUEUE_ENABLED=true`, `QUEUE_PREFIX=seminar`, `REPORT_EXPORT_CONCURRENCY=2`, `REPORT_EXPORT_WAIT_MS=110000` vào cấu hình chung. Không có migration hay quyền DB mới.

Compose mặc định chạy consumer trong backend và dùng volume `reports`/`local-files`. Profile `external-worker` giữ tùy chọn tiến trình riêng cho kiểm thử/nâng cấp hạ tầng. Render dùng một Web Service Free chạy HTTP + consumer và `type: keyvalue` Free với `maxmemoryPolicy: noeviction`; `REPORT_EXPORT_PROVIDER=supabase` và bucket private giữ tệp qua restart. Cú pháp đối chiếu [Render Blueprint specification](https://render.com/docs/blueprint-spec).

Metrics `/metrics` có `seminar_queue_jobs{queue,state}` (waiting/active/delayed/failed), `seminar_worker_job_duration_seconds{queue,stat}` (sum/count, worker chia sẻ qua Redis) và event loop/API/DB hiện có. Không log payload, token hoặc lỗi provider thô. Worker đóng consumer và chờ job trước khi Prisma/queue ngắt kết nối. Nên giữ thời lượng job dưới 60 giây để phù hợp stop grace period.

Backup hằng ngày chạy trên host, tách khỏi BullMQ vì cần dừng API và worker để chụp nhất quán. Host UTC dùng `0 19 * * * cd /srv/seminar && node deploy/backup-restore.mjs backup seminar-demo deploy/.env /srv/backups/seminar-$(date -u +\%Y\%m\%d)` (02:00 giờ Việt Nam ngày tiếp theo). Windows Task Scheduler đặt Daily 02:00, Action `powershell.exe`, arguments `-NoProfile -Command "Set-Location E:\Seminar\Code\Seminar; node deploy/backup-restore.mjs backup seminar-demo deploy/.env ('E:\Backups\seminar-' + (Get-Date -Format yyyyMMdd))"`. Đổi đường dẫn/project theo máy triển khai; mỗi lần backup dùng thư mục mới. Script backup dừng và khởi động lại cả API/worker, restore chỉ vào project mới và khởi động worker sau khi dữ liệu/tệp đã được đối chiếu.

Chạy lại chín bước nghiệm thu bằng project Compose thử riêng: từ `be`, chạy `node --import tsx scripts/verify-phase3.mjs --prepare` (tạo `.tmp/phase3-compose.env` ở gốc repo, từ chối ghi đè). Từ gốc repo, chạy `docker compose --env-file .tmp/phase3-compose.env -p seminar-phase3-acceptance -f deploy/compose.yml -f deploy/compose.phase3-test.yml up -d --build --wait`; sau đó từ `be` chạy `node --import tsx scripts/verify-phase3.mjs`. Override chỉ publish loopback, dùng SMTP Mailpit loopback và giữ nguyên validation bảo mật. Script tạo fixture riêng, kiểm đủ lịch/credential/ba định dạng, stop/kill/drain/scale worker và Redis outage; kết quả JSON không chứa secret nằm trong `be/.tmp/phase3-acceptance-*/result.json`. Đo tải riêng trên Linux bằng workflow `CI Checks`, `load_test=true`, `phase3=true`, `baseline_ref` là commit inline trước Phase 3; artifact `phase3-load-results` có summary 1.000 VU, 5 báo cáo đồng thời, event loop, độ sâu queue và CPU/RAM worker.
