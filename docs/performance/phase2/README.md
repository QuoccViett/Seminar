# Nghiệm thu Phase 2 — Redis rate limit và cache

Phạm vi: Phase 2 của yêu cầu CODEX_TASK_LITE, triển khai trên nhánh `feature/phase2-redis-rate-cache`, [PR #45](https://github.com/QuoccViett/Seminar/pull/45). Không triển khai BullMQ/worker Phase 3. Không có migration hoặc thay đổi quyền PostgreSQL.

## Chức năng và cấu hình

- Bảy limiter dùng `rate-limit-redis`, prefix riêng, chia sẻ bộ đếm qua hai backend; Redis lỗi cho qua, thiếu Redis dùng store bộ nhớ.
- L1 có giới hạn/gộp request, tối đa 1,5 giây khi dùng Redis; L2 phục hồi Date/Decimal/BigInt, lease có TTL, version tăng bằng INCR và không quét key trong ứng dụng. L1 giữ hạn gốc của L2.
- Danh tính cache cho đọc/ghi, mặc định 60 giây; `/auth` và `RequireFreshUser` bỏ qua. Hook sau commit ở auth/users/units/onboarding/import; khóa đơn vị xóa namespace của các user liên quan. `credentialVersion` được so cả khi hit cache.
- Cây/ngưỡng kỳ đã công bố cache 10 phút; phase/lịch và hồ sơ đơn vị đọc DB. Khóa kỳ → hồ sơ, kiểm giờ DB và trigger được giữ nguyên.
- Dashboard ADMIN chuẩn hóa query, cache JSON đã tuần tự hóa 15 giây, xóa version khi ghi/thẩm định/chốt/chuyển trạng thái. Chuông cache 15 giây theo user và xóa sau enqueue/fanout/đọc.
- `AUTH_CACHE_TTL_MS=60000`, `DASHBOARD_CACHE_TTL_MS=15000`, nhận 0–60000. Dùng lại `REDIS_URL`, không thêm biến môi trường runtime.
- Compose và mẫu cấu hình triển khai dùng cùng mặc định 60000/15000; đã kiểm `docker compose config` với biến trống và khi ghi đè TTL bằng 0.

## Năm kịch bản thực tế

[Bằng chứng JSON](./acceptance.json) được tạo bởi [script nghiệm thu](../../../be/scripts/verify-phase2.mjs) với hai tiến trình backend thật cổng 3000/3001, PostgreSQL mới riêng và Redis local. Không sửa thời gian, mock Redis hoặc tắt rate limit.

| Bước | Kết quả |
|---|---|
| Login sai xen kẽ hai backend | Năm lượt đầu 401, lượt thứ sáu 429 |
| Khóa tài khoản đang dùng backend khác | Request kế tiếp 401; mở khóa và đăng nhập lại 200 |
| Đổi cấu hình kỳ nháp | Backend khác đọc tên mới; version tăng từ 1 lên 2 |
| INFO keyspace/memory, kiểm TTL | Không có key vĩnh viễn ngoài bộ đếm version |
| Dừng/bật Redis trong khi dùng | Đọc 200 từ DB, limiter cho qua; quyền bị thu hồi lúc Redis dừng vẫn bị từ chối sau phục hồi |

Script chỉ liệt kê key bằng `redis-cli --scan` ở bước nghiệm thu TTL; ứng dụng không dùng SCAN/KEYS. Mỗi lượt tạo DB mới, log/fixture private nằm trong thư mục Git bỏ qua. Không reset/xóa DB đang dùng.

## Kiểm tra tự động

Các lệnh local đã chạy: `npm run db:validate --prefix be`, `npm run lint --prefix be`, `npm run build --prefix be`, TypeScript `--noEmit`, `npm run test:unit --prefix be`, `npm run lint --prefix fe`, `npm test --prefix fe`, `npm run build --prefix fe`. FE có 23 tệp/86 test đạt; lint có một cảnh báo sẵn có ở MSW và build có cảnh báo kích thước bundle.

CI toàn hệ thống chạy hai ma trận `memory` và `redis`, gồm unit, HTTP/PostgreSQL, migration, scheduler, deadline/race, browser thật, xuất báo cáo và coverage. [Lượt CI trước tối ưu JOIN](https://github.com/QuoccViett/Seminar/actions/runs/46231034178) đã xanh cả hai chế độ, backend, frontend, audit dependency và Gitleaks. [Lượt CI bản tối ưu](https://github.com/QuoccViett/Seminar/actions/runs/46231996694) cho commit `dadfc41` cũng đã đạt toàn bộ. [Kết quả CI gọn](./ci-validation.json) lưu SHA, run và trạng thái từng job.

Các test hiện có được mở rộng theo thay đổi hành vi: guard kiểm POST cache-hit và hook; logging không còn xóa cache tại `finish`; VC04 làm nóng quyền trước đổi role/unit/reset/khóa; VC05 kiểm chuông sau enqueue/đọc/đọc tất cả; VC06/07 kiểm hook onboarding/import; VC14 so JSON từng byte và kiểm dữ liệu sau thẩm định/chốt. Fixture VC14 hoàn tất lượt đầu cho hồ sơ thứ ba để kiểm chốt sau khi dashboard đã nóng. Các assertion deadline/race của VC09/VC12 giữ nguyên.

## Lượt tải đầu và chẩn đoán

[Lượt tải đầu](https://github.com/QuoccViett/Seminar/actions/runs/46230412868) không đạt ngưỡng p95 đọc; giữ kết quả thất bại để đối chiếu, không coi smoke hoặc CPU profile là nghiệm thu.

| Số đo, 1.000 VU | Main trước Phase 2 | Phase 2 lượt đầu |
|---|---:|---:|
| RPS | 259,95 | 274,13 |
| p95 đọc (ms) | 1.333,89 | 1.221,63 |
| p95 ghi (ms) | 1.094,01 | 1.015,82 |
| Lỗi | 0% | 0% |
| Query PG mỗi lệnh ghi, 25 lệnh sau warm-up | 11 | 10 |
| Query PG/giây trong cửa sổ metric | 974,57 | 995,88 |
| Cache hit ratio | Chưa có metric | 75,74% |

Lượt này đặt cùng TTL danh tính 5 giây để tương thích Phase 1. Đo được 150–243 request chờ pool PostgreSQL trong lúc giữ 1.000 VU và event loop p99 khoảng 37 ms. [CPU diagnostic riêng](https://github.com/QuoccViett/Seminar/actions/runs/46231478020) chỉ phục vụ xác định chi phí, không dùng làm nghiệm thu. Bản tối ưu giảm round-trip snapshot ghi bằng JOIN trong cùng khóa và bỏ duyệt toàn L1 mỗi lần lưu. Lượt nghiệm thu tiếp theo dùng TTL danh tính mặc định Phase 2 60 giây, ghi rõ cả hai cấu hình; không thay số VU, tỷ lệ đọc/ghi, thời lượng, pool hoặc rate limit.

## Kết quả nghiệm thu tải cuối — đạt

[Lượt tải chính thức](https://github.com/QuoccViett/Seminar/actions/runs/46231993206) chạy baseline và Phase 2 tuần tự trên cùng runner Intel Xeon 6975P-C, 4 CPU, khoảng 16 GB RAM, Node 22.23.5, PostgreSQL 16, Redis 7 và k6 2.4.0. Cùng pool 20, rate limit bật, 1.000 VU, 80% đọc/20% ghi, nghỉ 1–3 giây, ramp 30 giây mỗi mức và giữ 1.000 VU trong 3 phút. Hai bản đều qua smoke 5 VU trước khi tăng tải.

| Số đo, 1.000 VU | Main trước Phase 2 (`a5f9a89`) | Phase 2 (`dadfc41`) |
|---|---:|---:|
| TTL danh tính (ms) | 5.000 | 60.000 |
| RPS | 352,76 | 354,03 |
| p95 đọc (ms), yêu cầu <800 | 41,97 | **25,82** |
| p95 ghi (ms), yêu cầu <1.500 | 117,45 | **58,81** |
| Lỗi | 0% | **0%** |
| SESSION_REPLACED | 0 | **0** |
| Query PG/lệnh ghi, 25 lệnh sau warm-up | 11 | **10** |
| Query PG/giây trong cửa sổ metric | 1.367,12 | **1.222,97** |
| Cache hit ratio sau bài tải | Chưa có metric | **94,43%** |
| Hậu kiểm hồ sơ ghi đúng | 1.000/1.000 | **1.000/1.000** |

Query mỗi lệnh ghi giảm 9,09%; query/giây giảm 10,54% trong khi RPS tăng 0,36%. Hit ratio lấy counter tích lũy sau lượt tải, gồm cả warm-up/smoke; query/giây lấy chênh counter trong cửa sổ 330 giây của lượt 1.000 VU. [Bảng số liệu máy đọc được](./comparison.json), [cấu hình runner](./environment.json), [mã thoát từng bước](./result.json), [k6 baseline](./baseline-1000-summary.json), [k6 Phase 2](./phase2-1000-summary.json) và [hậu kiểm Phase 2](./phase2-integrity.json) đều là bằng chứng xuất từ workflow, không chứa fixture/credential.

Lượt tải thất bại đầu chạy trên AMD EPYC 7763; không so phần trăm hiệu năng giữa hai runner khác CPU. Phần trăm trên chỉ dùng hai bản trong cùng lượt nghiệm thu cuối. Baseline gốc trước Phase 1 (`b83548a`, số đo lưu tại nghiệm thu Phase 1) đạt 191,71 RPS, p95 đọc 3.082,77 ms, p95 ghi 3.144,11 ms và lỗi 0% trên runner EPYC 9V74; đây là số lịch sử theo yêu cầu gốc, không dùng để quy mọi khác biệt phần cứng thành lợi ích của Phase 2.

## Triển khai

Không thêm bảng/index/migration và không nới quyền audit/history. Cache lạnh sau khởi động hoặc Redis phục hồi; theo dõi `seminar_cache_requests_total`, query duration và pool queue. Redis lỗi đọc DB và limiter tạm cho qua; bộ nhớ chỉ phù hợp một replica. Các key payload/lease đều có TTL, bộ đếm version là ngoại lệ được giữ bền.
