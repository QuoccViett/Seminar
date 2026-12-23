# Lệnh kiểm thử Seminar

PowerShell từ gốc repo. Không dùng dịch vụ thật. Mọi tên DB và container phải là mới. Không xóa hoặc reset DB sẵn có. Các lệnh chạy chính được ghi dưới đây; giá trị bí mật được sinh thay vì sao chép. Thư mục be/.tmp chỉ dùng cho dữ liệu thử, không đưa lên Git.

## Công cụ đã dùng

```powershell
git status --short --branch
git rev-parse HEAD
git remote -v
node --version
npm.cmd --version
docker info --format '{{.NCPU}} {{.MemTotal}}'
docker run --rm grafana/k6:latest version
npm.cmd install --prefix be --save-dev @axe-core/playwright --no-audit --no-fund
Set-Location be
node -e "require('playwright').chromium.launch().then(async b=>{console.log(b.version());await b.close()})"
Set-Location ..
```

Đã có node_modules và Chromium nên không chạy npm ci hoặc tải lại Chromium. Trên máy mới dùng npm ci --prefix be, npm ci --prefix fe và CLI Playwright cục bộ nếu thiếu browser. k6 2.4.0 chạy bằng EXE trong thư mục thử, tải ZIP Windows từ GitHub Releases của Grafana, so SHA-256 với checksums trước khi giải nén. Không cài plugin toàn cục.

## Chuẩn bị cô lập

Trên máy trống, dùng ví dụ dưới đây. Phiên thực tế dùng nine-pg, nine-redis2 (cổng 56397 bị Windows chặn, chuyển 16397), các PostgreSQL độc lập nine-vc, nine-extra và nine-ui-* cho lần chạy lại. Không chạy lại docker run khi các container này còn tồn tại.

```powershell
$env:NODE_ENV='test'
$env:JWT_SECRET=[guid]::NewGuid().ToString('N')
$env:POSTGRES_PASSWORD=$env:JWT_SECRET
$env:WEB_ORIGINS='http://127.0.0.1:5197'
$env:VITE_API_URL='http://127.0.0.1:3197'
$env:PORT='3197'
$env:LOOPBACK_ONLY='true'
$env:DB_POOL_MAX='5'
$env:BACKGROUND_WORKER_MODE='embedded'
$env:REPORT_EXPORT_CONCURRENCY='1'
$env:EMAIL_ENABLED='false'
$env:WEB_PUSH_ENABLED='false'
$env:ZALO_ZNS_ENABLED='false'
$env:QUEUE_PREFIX='nine'
$env:STORAGE_ENABLED='true'
$env:STORAGE_PROVIDER='local'
$env:STORAGE_LOCAL_DIR="$PWD/be/.tmp/nine/storage"
$env:REPORT_EXPORT_DIR="$PWD/be/.tmp/nine/reports"
$env:DATABASE_URL="postgresql://postgres:${env:POSTGRES_PASSWORD}@127.0.0.1:55497/seminar_load_test_nine"
$env:REDIS_URL='redis://127.0.0.1:16397'
$env:TEST_REDIS_URL=$env:REDIS_URL
$env:LOAD_TEST_REDIS_URL=$env:REDIS_URL
$env:LOAD_TEST_BASE_URL=$env:VITE_API_URL
$env:LOAD_TEST_FIXTURE_PATH="$PWD/be/.tmp/nine/users.json"
docker run -d --rm --name nine-pg -p 127.0.0.1:55497:5432 -e POSTGRES_PASSWORD -e POSTGRES_DB=seminar_load_test_nine postgres:17-alpine -c shared_preload_libraries=pg_stat_statements
docker run -d --rm --name nine-redis2 -p 127.0.0.1:16397:6379 redis:7-alpine
docker exec nine-pg pg_isready -U postgres
docker exec nine-pg createdb -U postgres seminar_load_test_template
docker exec nine-pg createdb -U postgres vc17_control_test
```

## Kiểm tra, tích hợp và trình duyệt

```powershell
npm.cmd run db:generate --prefix be
npm.cmd run db:validate --prefix be
npm.cmd run db:migrate:deploy --prefix be
npm.cmd run lint --prefix be
npm.cmd run build --prefix be
npm.cmd run test:unit --prefix be
npm.cmd run lint --prefix fe
npm.cmd test --prefix fe
$env:NODE_ENV='production'
npm.cmd run build --prefix fe
$env:NODE_ENV='test'
node --test be/test/load/burst-summary.test.mjs
Set-Location be
node --import tsx --test src/common/session/session.service.spec.ts src/modules/auth/auth.service.spec.ts
# Chạy lại trên DB mới đã migrate, đặt VC09_TEST_DATABASE_URL và VC12_TEST_DATABASE_URL tương ứng:
node --import tsx --test --test-concurrency=1 test/integration/vc09.evaluations.test.ts test/integration/vc12.review.test.ts
Set-Location ..
$env:VC17_ADMIN_DATABASE_URL=$env:DATABASE_URL.Replace('seminar_load_test_nine','vc17_control_test')
$env:VC17_SUITES='vc08,vc09,vc11,vc12,vc13,vc14,system'
node be/scripts/run-vc17.mjs
$env:VC17_SUITES='browser'
node be/scripts/run-vc17.mjs
```

Kết quả từng bộ trong VC17_ARTIFACT_DIR. Dùng PostgreSQL mới cho mỗi lần chạy lại các bộ trùng tên. Lượt kiểm thực tế chạy runner theo các nhóm trên và nhóm vc08,system; vc09,vc12. Khi chẩn đoán script trình duyệt đã dùng bản runner tạm giữ dist đã build thay vì biên dịch lại, thêm log giai đoạn, cùng browser fixture. Lần chạy lại sau khi đổi mã BE cần build lại. Không dùng c8 coverage để tuyên bố đạt VC17.

```powershell
$uxDb=$env:DATABASE_URL
$env:DATABASE_URL=$uxDb.Replace('test_nine','test_template')
npm.cmd run db:migrate:deploy --prefix be
docker exec nine-pg createdb -U postgres -T seminar_load_test_template seminar_load_test_perf
$env:DATABASE_URL=$uxDb.Replace('test_nine','test_perf')
$env:PERF_TEST_DATABASE_URL=$env:DATABASE_URL
npm.cmd run test:performance --prefix be
$env:DATABASE_URL=$uxDb
$env:LOAD_TEST_DATABASE_URL=$uxDb
node be/scripts/prepare-ux.mjs
```

prepare-ux đóng gói việc seed và tạo hai kỳ từng chạy bằng load:seed và helper tạm trong be/.tmp/nine. Fixture dùng một lần, không ghi đè DB đã có. Chạy BE và Vite ở hai tiến trình riêng với môi trường trên, UI dùng NODE_ENV=development. Trong phiên thực tế helper Node dùng child_process.spawn ẩn cửa sổ, cwd riêng và các biến test, tương đương:

```powershell
npm.cmd start --prefix be
# Cửa sổ thứ hai; không để Vite lấy biến trỏ API thật
$env:NODE_ENV='development'
$env:VITE_API_URL='http://127.0.0.1:3197'
npm.cmd run dev --prefix fe -- --host 127.0.0.1 --port 5197 --strictPort
```

Từ tiến trình test thứ ba giữ NODE_ENV=test, dùng origin và DB trên. Với bản gốc chạy ux-capture trước khi đổi FE; chỉ dùng --dashboards để chụp lại nếu có FE gốc localhost:5199. measure-scores dùng pg_stat_statements_reset(), chỉ dùng trên cluster test riêng, không chạy song song với phép đo khác. Dùng fixture mới cho từng ca ghi khi lặp, không đổi hồ sơ đã khóa về DRAFT.

```powershell
$env:TZ='UTC'
node be/scripts/measure-scores.mjs before
node be/scripts/ux-capture.mjs before
# Sau thay đổi và khởi động lại đúng mã
node be/scripts/measure-scores.mjs after
node be/scripts/ux-capture.mjs after
node be/scripts/ux-scenarios.mjs shared
node be/scripts/ux-scenarios.mjs layout
node be/scripts/ux-scenarios.mjs unit
$env:UX_INDEX='11'; $env:UX_CODE='LOAD-0'; node be/scripts/ux-scenarios.mjs batch
$env:UX_INDEX='12'; $env:UX_CODE='LOAD-1'; node be/scripts/ux-scenarios.mjs accept
$env:UX_INDEX='7'; node be/scripts/ux-scenarios.mjs idle
```

## Tải API chủ động, không chạy tự động trong CI

Chỉ dùng PostgreSQL mới phía trên và Redis loopback tách biệt; không dùng chung Redis với ứng dụng khác. Lệnh tự tạo DB mới từ template trống, seed bằng load-test-fixture, tạo API trên cổng 3297, chờ barrier, chạy k6, đối chiếu DB qua --verify, ghi JSON/CSV, dừng API và xóa file token của lượt. Không khởi chạy song song hai runner trên cùng cổng. Mỗi mode dùng runId mới. Đặt K6_BIN trỏ tới k6 native hoặc dùng PATH. Khi cần đo mã gốc, chuẩn bị bản build gốc có cài probe (không tối ưu nghiệp vụ) tại be/.tmp/nine/baseline và đặt BURST_BASELINE=1. Khi chạy mã hiện tại phải bỏ cờ này.

```powershell
$env:LOAD_TEST_DATABASE_URL=$uxDb.Replace('test_nine','test_template')
$env:K6_BIN=(Get-ChildItem be/.tmp/nine/k6 -Recurse -Filter k6.exe).FullName
$env:LOAD_TEST_USERS='5'
node be/scripts/run-burst.mjs ABCD
$env:LOAD_TEST_USERS='1000'
$env:BURST_BASELINE='1'
node be/scripts/run-burst.mjs BCD
$env:BURST_BASELINE=$null
$env:DB_POOL_MAX='5'
node be/scripts/run-burst.mjs ABCD
node be/scripts/run-burst.mjs mixed
$env:SPREAD_SECONDS='0'; node be/scripts/run-burst.mjs deadline
$env:SPREAD_SECONDS='240'; node be/scripts/run-burst.mjs deadline
$env:HOLD_DURATION='45s'; $env:RAMP_DURATION='30s'; $env:RAMP_DOWN_DURATION='10s'
node be/scripts/run-burst.mjs review
node be/scripts/run-burst.mjs browse
$env:HOLD_DURATION=$null; $env:RAMP_DURATION=$null; $env:RAMP_DOWN_DURATION=$null
$env:BURST_LABEL='bulk-digest'
$env:LOAD_TEST_USERS='5'; node be/scripts/run-burst.mjs D
$env:LOAD_TEST_USERS='1000'; node be/scripts/run-burst.mjs ABCD
$env:DB_POOL_MAX='20'; node be/scripts/run-burst.mjs BCD
$env:DB_POOL_MAX='5'; node be/scripts/run-burst.mjs exports
```

Để chạy riêng, thay ABCD bằng A, B, C hoặc D; để chạy browse 30 phút, bỏ các override thời lượng trước khi gọi browse. Mã thoát khác 0 là thất bại hoặc thiếu hậu kiểm; xem summary.passed, verified và valid, không đọc số VU thay cho số nghiệp vụ. Lỗi 429 được tính cả ở HTTP nhưng không tính ở lớp nghiệp vụ. Raw log cục bộ dưới be/.tmp/burst không phải tài liệu bàn giao. Tổng hợp nhiều lượt trong docs/evidence/load/summary.csv là snapshot khi bàn giao. JSON trong Git có mẫu metrics và kết quả tổng hợp. Chi tiết events/results lưu tại be/.tmp/burst/<mã lượt>/requests.json; các lượt trước khi tách log lưu tại be/.tmp/nine/burst-details. Không dùng lại fixture để gửi lần hai.

Sau khi đọc kết quả, dừng hai tiến trình UI/API bằng Ctrl+C nếu chạy thủ công. Chỉ dừng container --rm đã tạo bằng các lệnh trên sau khi hoàn tất kiểm tra, không dùng prune hoặc xóa volume/dữ liệu có sẵn. Lệnh cho máy thử mới: docker stop nine-pg nine-redis2. Không tái dùng bí mật fixture.

## Lệnh đối chiếu cuối

Đã chạy kiểm node --check với script trình duyệt và runner tải. Các lệnh bổ sung khi sửa hồi quy và kiểm lại bộ điều phối:

```powershell
npm.cmd test --prefix fe -- ReviewCard.test.jsx UnitRecords.test.jsx AuthContext.test.jsx apiClient.test.js AdminRecords.test.jsx AdminDashboard.test.jsx AdminDashboard.refresh.test.jsx AdminAuditLog.test.jsx AdminReports.test.jsx
npm.cmd run test:unit --prefix be
npm.cmd run lint --prefix be
npm.cmd run lint --prefix fe
$env:LOAD_TEST_USERS='5'; $env:BURST_LABEL='preflight'; node be/scripts/run-burst.mjs ABDC
git diff --stat
git diff --check
git status --short --branch
```

Sau khi bổ sung kiểm tra tiến trình, API test cần trả header X-Test-Process trùng runId trên health; kể cả build gốc đem so sánh cũng cần cùng instrumentation. Không bỏ kiểm tra này để nối vào một server đang chạy bất kỳ. CLI k6 và API cùng host; localhost:3297 chỉ do runner tạm thời quản lý. Các mode lỗi trả 1 cho runner, không tự phát lại lệnh ghi.

Đã dừng các container thử do phiên này tạo (nine-pg, nine-redis2, nine-vc, nine-extra, nine-ui-3 đến nine-ui-8) theo ID container sau khi đối chiếu. Đã dừng API và Vite tạm, dọn thông tin đăng nhập cục bộ do các fixture tạo. Không thay đổi dịch vụ thật.
