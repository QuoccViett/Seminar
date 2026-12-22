# Bàn giao kỹ thuật và tái hiện (main 13b99f69 + working tree)

Không push, không deploy, không migration mới. Không thay đổi ngưỡng, TTL JWT, quyền hay gói dịch vụ. Dùng một PostgreSQL chính; các DB khác nhau bên dưới là fixture **test** độc lập, không phải replica. Không nối các lệnh với dịch vụ thật.

## Thay đổi hợp đồng

- ADMIN: POST `/api/v1/admin/evaluations/{id}/accept-selected` với `{"criterionIds":["uuid-v4"]}`, 1–100 ID phân biệt. Đọc điểm trong khóa kỳ → hồ sơ, bỏ qua điểm null hoặc đã duyệt. Kết quả gồm acceptedCount và results theo ID. accept-all vẫn là lệnh riêng. PUT self-batch và review-batch dùng items, kiểm kết quả từng ô kể cả HTTP 200. Leaf có updatedAt, client gửi expectedUpdatedAt chụp khi bắt đầu nhập. SCORE_CHANGED không tự ghi lại. Khách cũ bỏ phiên bản vẫn được chấp nhận: không có bảo đảm optimistic locking với khách đó.
- Chuyển SUPPLEMENT: bắt buộc supplementStartAt và supplementDeadline ISO có Z hoặc offset, ví dụ 2099-12-19T08:30:00+07:00 và 2099-12-19T16:45:00+07:00. Preview và mở chung một hàm kiểm, xác nhận dùng giờ DB sau khóa. Hạn loại trừ. Không sửa lịch cũ. Giữ công thức nhắc và dedupe đang có.
- GET `/api/v1/admin/dashboard/progress-trend?periodId=UUID&range=7d` (7d, 30d, all) trả points theo ngày UTC+7, các trường submittedAt/firstReviewedAt/finalizedAt trên điểm biểu đồ là **số lũy kế**. Cache có khoảng, kỳ và ngày Việt Nam. GET nhật ký vẫn dùng from/to, không TTL hay xóa lịch sử.
- POST `/api/v1/auth/activity` dùng Bearer của phiên hiện tại; server trả sessionId, serverTime, idleExpiresAt (ms). Login, refresh, đổi mật khẩu cũng trả các trường này. SESSION_IDLE_TIMEOUT_SECONDS mặc định 180 (60–86400); không dùng heartbeat để gia hạn. Không thể phục hồi phiên thiếu khóa bằng refresh. Phiên Redis chia sẻ và memory kiểm nguyên tử; gia hạn cùng phiên gộp trong 250 ms, FE gom các lần gõ, tín hiệu không chứa nội dung. Marker không phải token. Redis production vẫn fail-closed. Khi nâng cấp đồng bộ API/FE, người dùng có marker cũ nên đăng nhập lại; nên triển khai đồng thời các tiến trình để tránh bản cũ gia hạn nhầm. Khôi phục bằng phiên bản ứng dụng và cấu hình trước, không cần đổi DB.
- Test-only: LOAD_PROBE_RUN kích hoạt ghi khoảng HTTP và interceptor sau guard khi NODE_ENV=test. LOOPBACK_ONLY=true để API test chỉ lắng nghe loopback. K6_BIN, LOAD_TEST_MODE, LOAD_TEST_USERS, LOAD_TEST_CRITERIA, LOAD_TEST_BASE_URL, LOAD_TEST_DATABASE_URL, LOAD_TEST_FIXTURE_PATH, LOAD_TEST_INTEGRITY_PATH, LOAD_TEST_REDIS_URL, BURST_LABEL, BURST_BASELINE dùng cho script, không đặt ở production.

## Kết quả chức năng

[Xác minh trích từ log](evidence/verification.json) · [UX, ảnh và axe](ux-audit.md) · [Tất cả lượt tải](evidence/load/summary.csv). Không đưa log thô, thông tin đăng nhập, tệp upload hoặc trace vào Git.

- DB generate/validate, lint/build BE/FE đạt. 351 test unit BE, 193 test FE/35 file đạt ở lượt toàn bộ ghi nhận. Cảnh báo JSDOM getComputedStyle pseudo-element và Vite chunk >500 kB. Lượt chạy đích 72/72 test thuộc 9 file, sau đó chạy lại toàn bộ FE gồm hai ca mới về hoàn nguyên điểm ADMIN và liên kết kỳ cũ UNIT. PostgreSQL/Redis: VC08, VC09, VC11, VC12, VC13, VC14, VC17 system và performance chạy trong các lượt tách biệt, không phải toàn bộ mọi suite của chương trình coverage VC17. [VC16 Chromium](evidence/ux/after/vc16.json) đạt 24/24 kiểm tra sau khi sửa. VC17 system có 9/9 gồm import → đổi mật khẩu → công bố → bổ sung/hết hạn → báo cáo; đây là **HTTP**, không dùng để kết luận E2E trình duyệt.
- Lần đầu harness đọc cấu hình ngoài test và yêu cầu MFA, gây 403. Bản sửa bỏ nạp tệp môi trường khi NODE_ENV=test; không tắt guard. Đã chạy lại trên DB mới. VC08 trước đây đặt thẳng SUPPLEMENT_REQUESTED rồi chuyển thiếu cả hai mốc; nay tạo yêu cầu chờ, kiểm thiếu mốc 400 rồi mở thật. VC17 thử purge credential phải có dispatch: chỉ bật tạo hàng đợi trong fixture, worker ngoài không chạy, không gửi email. PostgreSQL kiểm thống kê cần shared_preload_libraries.
- [Kiểm tra chung VC09 và VC12](../be/test/integration/score-batch-check.ts) chạy trên DB mới: 30/30, trigger điểm và trigger audit làm lỗi dòng thứ 15 → 29/30 và 29 audit rồi thử đúng 1 dòng; trigger deferred làm COMMIT thất bại → 0 điểm mới/0 audit. Có stale, duplicate, ID ngoài hồ sơ và UNIT gọi chức năng ADMIN. Đã chạy lại VC09/VC12 với cùng phiên bản từ hai yêu cầu đồng thời: một thắng, một SCORE_CHANGED, chỉ có thêm một audit; lượt thẩm định dùng hai ADMIN khác nhau. [Kiểm bộ tổng hợp](../be/test/load/burst-summary.test.mjs) không phải số đo máy chủ.

## Đo trước/sau

Dữ liệu [gốc](evidence/perf/before.json) và [sau](evidence/perf/after.json): một mẫu mỗi ca trên hai bộ tài khoản/hồ sơ khác nhau cùng cấu trúc, một HTTP, cùng pool 5. Ghi thay đổi thật. Đếm bằng pg_stat_statements trong cửa sổ sau reset thống kê **của cluster test riêng**. Có thể lẫn job nền, nhất là submit; không coi mọi câu SQL là truy vấn nghiệp vụ. Byte là body JSON, không gồm header. Không suy ra p95 từ một mẫu. Lượt sau đo trước tối ưu digest email cuối cùng.

| Thao tác | ms gốc → sau | byte gửi → sau | byte nhận → sau | SQL → sau | BEGIN → sau | SELECT FOR SHARE/UPDATE → sau |
|---|---:|---:|---:|---:|---:|---:|
| UNIT 1 | 138 → 172 | 108 → 155 | 275 → 275 | 20 → 14 | 2 → 1 | 4 → 2 |
| UNIT 5 | 351 → 94 | 496 → 731 | 1323 → 1323 | 63 → 13 | 6 → 1 | 12 → 2 |
| UNIT 30 | 1754 → 125 | 2891 → 4301 | 7843 → 7843 | 338 → 13 | 31 → 1 | 62 → 2 |
| ADMIN 1 | 104 → 73 | 113 → 160 | 335 → 374 | 12 → 14 | 1 → 1 | 2 → 2 |
| ADMIN 5 | 142 → 60 | 521 → 756 | 1623 → 1818 | 51 → 13 | 5 → 1 | 10 → 2 |
| ADMIN 30 | 1472 → 71 | 3041 → 4451 | 9643 → 10813 | 301 → 13 | 30 → 1 | 60 → 2 |
| Nộp | 842 → 586 | 2 → 2 | 775 → 773 | 249 → 118 | 12 → 1 | 33 → 22 |

Trước mỗi ô khóa lại; nay một giao dịch, một UPDATE FROM VALUES có tham số, RETURNING đối soát ID, audit createMany. Lô sạch có 2 lệnh SAVEPOINT/RELEASE đã nằm trong SQL, không phải thêm 2 transaction. Với lỗi dữ liệu cục bộ, rollback cả nhóm rồi chia đôi; lỗi hạ tầng hoặc commit không trả thành công giả. Giữ triggers, đồng bộ hết hạn, cache L1/L2 và gộp read miss sẵn có. Không dùng cache cấu hình cho quyết định ghi. Gộp việc tạo hộp thư, delivery, audit và digest cho nhiều ADMIN trong giao dịch nộp thay cho vòng lặp theo người. Kiểm tra DB của D pool 20: 20 digest, mỗi digest đếm 289 lần nộp. Không thêm index: [EXPLAIN ANALYZE BUFFERS](evidence/perf/explain.txt) trên 1.000 hồ sơ, 30.000 điểm, 6.702 audit dùng khóa ghép điểm và index thời gian audit hiện có; thời gian ba truy vấn mẫu 0,440/0,530/0,234 ms. Chưa có thí nghiệm so sánh index mới.

## Bốn lệnh cùng lúc

Máy chung Windows i5-12450H 8 nhân/12 luồng, RAM OS 23,7 GiB; Docker báo 12 CPU và 12.387.041.280 byte. Một Nest trên host với worker embedded, PostgreSQL 17 và Redis 7 trong Docker, k6 2.4.0 native cùng máy. REPORT_EXPORT_CONCURRENCY=1. max_connections=100; pool ứng dụng 5 hoặc 20 dùng chung worker embedded, chưa trừ được chính xác số kết nối test, quản trị và các tiến trình khác. Không đặt giới hạn CPU/RAM cho cả stack. Không mô phỏng gói Render, không xác nhận 2/4, 4/8 hoặc 4/16, chưa lặp ba lần độc lập cùng cấu hình. Không kết luận cấu hình tối thiểu.

Mốc 28/1.000 nộp là sau gộp hộp thư, trước khi gộp digest. Không cộng chung giữa các lượt.

Mỗi k6 VU khởi tạo body, làm ấm HTTP health và đăng ký probe riêng. Bộ điều phối Node chờ đủ 1.000 rồi trả T0 sau 1,5 giây. Chỉ phần chuẩn bị lệch nhau, không ramp thao tác chính. Kết nối có thể được mở lại bởi hệ điều hành. Thời điểm gửi là ngay trước lời gọi k6, không phải timestamp gói mạng. Tất cả cùng máy, khoảng thời gian server dùng performance.now. Hook HTTP trước limiter; mốc nghiệp vụ là Nest interceptor sau guard, bao gồm validation và I/O. Tính chồng lấp khoảng nửa mở, đếm phân biệt probe. JSON công khai có T0 và số liệu tổng hợp. Chi tiết từng yêu cầu giữ cục bộ trong be/.tmp, không đẩy lên Git. Không dùng nhãn client để cấp quyền.

**Lượt cuối pool 5**, revision bulk-digest. Mỗi hàng độc lập, 1.000 sẵn sàng, 1.000 gửi, 1.000 đến tổng, không 401, không timeout k6, không lỗi từng ô trong phản hồi thành công. “Muộn” tính từ yêu cầu đầu tiên, không chọn lại cửa sổ. p50/p95/p99 chỉ tính hoàn tất hợp lệ; ngưỡng p95 đặt trước A/B/C/D lần lượt 3000/800/1500/2000 ms. RPS theo khoảng đầu vào đến kết thúc cuối, gồm lỗi.

| Run | Trải gửi; lệch p95/max ms | Trong 1s / muộn | Đỉnh HTTP / nghiệp vụ | Đúng / 1000 | p50 / p95 / p99 ms | RPS | 429 / 5xx | p95 lỗi ms | Hậu kiểm |
|---|---|---|---|---|---|---:|---|---:|---|
| [A đăng nhập](evidence/load/dc428644-0585-463c-8f17-eb584f22c2fc.json) | 23; 21/23 | 1000/0 | 1000/20 | 20 | 1814/2385/2388 | 419 | 980/0 | 757 | 20 phiên dùng được, không MFA, không đạt |
| [B đọc](evidence/load/0492d750-6bb8-41bd-a41e-b5120ede0733.json) | 13; 12/13 | 662/338 | 1000/1000 | 1000 | 6239/7091/7150 | 139 | 0/0 | — | 30.000 cặp đúng; trượt 1s và p95 |
| [C lưu](evidence/load/299c5166-7b09-42e8-b86e-b8a988062635.json) | 17; 15/17 | 759/241 | 1000/1000 | 570 | 7613/11960/12264 | 80 | 0/430 | 12519 | 17.100/30.000 cặp đúng, không đạt |
| [D nộp](evidence/load/2e208576-9e03-4715-905a-5b0a2b9e535a.json) | 20; 18/20 | 881/119 | 1000/1000 | 288 | 6754/11314/12279 | 81 | 0/712 | 12129 | 288 chuyển đúng, 30.000 điểm giữ nguyên, không đạt |

Chỉ A qua ngưỡng p95 của các phản hồi thành công. Với 1 IP, limiter thật nhận 20 lượt đăng nhập; không giả IP, không thay đăng nhập bằng token. A kiểm /auth/me sau login/start, không tính phản hồi challenge là thành công. Fixture không yêu cầu MFA; chưa đo challenge + verify nhiều người. C và D có lỗi toàn HTTP, không được diễn giải 0 lỗi từng ô là thành công mọi hồ sơ. Chưa chứng minh nguyên nhân của từng 5xx. Mẫu metrics trong JSON: C và D có lúc lần lượt 862 và 896 lượt chờ pool, RSS API cao nhất trong mẫu khoảng 449 và 411 MiB. Đó là mẫu chứ không phải đỉnh liên tục. Không suy ra DB chạy song song 1.000 câu lệnh.

**Trước tối ưu**: [B](evidence/load/2530961c-e2fa-4cc6-b4f9-b49c1eed6362.json) 1.000 HTTP vào nhưng chỉ thu được 996 báo cáo VU, p95 5.275 ms trên mẫu đó; [C](evidence/load/d60eaf87-3a11-4155-9cd2-1248eea240a9.json) 1.000 ngắt, 945 timeout thu được, 3.018 cặp đúng khi đối soát, không xác minh đỉnh nghiệp vụ; [D](evidence/load/1b992d07-e19d-4ab2-82b8-5225fe035f4f.json) 21/1.000, 979 lỗi server. Các lần chưa đủ barrier (408, 988, 800) đã hủy, không cộng dồn. Sau chẩn đoán từ chối kết nối cục bộ, chuyển thu kết quả VU từ POST phụ sang log JSON cục bộ; không coi hai bản đo là hoàn toàn đồng nhất. Có lần trung gian C 495, D 28 trước tối ưu digest. [CSV](evidence/load/summary.csv) giữ cả lượt chẩn đoán, không chọn riêng kết quả đẹp.

**Pool 20**, không đổi timeout: [B](evidence/load/ceb6ad3f-cc58-43e8-bb9d-f73312b578ac.json) 1000 đúng, 897 trong 1s, p95 4532 ms; [C](evidence/load/842ecf29-ff81-43d4-b835-979286a0a2c2.json) 663 đúng, 19.890 cặp, p95 11321 ms; [D](evidence/load/04aa9cc9-126c-4c4d-9f4c-ff6fdadbbfc8.json) 289 đúng, p95 11845 ms. Không dùng chênh lệch một mẫu để tăng pool thật.

## Đối chứng

- [Hỗn hợp](evidence/load/acabcbe4-231a-4972-9b68-a3f27bab807e.json): 100 → 250 → 500 → 1.000, giữ 3 phút, hạ 30s. 80/20 theo xác suất; lỗi nghiệp vụ workload 18,23%, checks 81,77%, p95 đọc/ghi 10.001/9.998 ms, SESSION_REPLACED=0. Giữ đỉnh lỗi 26,43%, checks 73,57%. Không đạt. DB 991 hồ sơ có ghi, không phát hiện sai unit theo dấu kiểm; chưa đối soát mọi lần lặp riêng.
- [Browse](evidence/load/472b57c7-c75b-4726-9ac8-e0de31c027ed.json) và [review](evidence/load/a47561c9-278e-4b8a-b58b-cc320dc19f92.json) chỉ chẩn đoán 30s tăng + 45s giữ + 10s giảm, không gọi là bài 30 phút. Browse p95 đọc 8.096 ms, checks 91,64%. Review 980 UNIT + 20 ADMIN, 180 lượt đầu trong DB; checks 100% nhưng p95 đọc/ghi 5.570/3.119 ms, không đạt.
- Deadline độc lập [trải 240s](evidence/load/11db9abf-d2b6-4255-a6ca-e629bde2fefb.json): 23.580 dòng ghi, 568 nộp. [Trải 0s](evidence/load/844715ed-ba07-4e86-8972-ae027d877ab4.json): 16.320 dòng ghi, 65 nộp. Cả hai đợi lưu trước nộp, không thay thế D. Chưa tách p95 từng bước.
- [Xuất báo cáo](evidence/load/3cff380c-cd6c-4ac9-92f4-0eebd439a00e.json): 1.000 UNIT + 5 ADMIN; 5/5 không đạt kiểm tra xuất, checks toàn bài 53,51%. Không khẳng định nguyên nhân từ mã thoát k6.
- Các phép đo thiếu: chờ và giữ khóa riêng, thời gian chờ pool theo request, chuyển phase hàng loạt, cache khi Redis gián đoạn, CPU/RAM/mạng tách máy phát và từng dịch vụ, hàng đợi/worker đầy đủ, tải đầu của 1.000 trình duyệt. Metrics 5s chỉ hỗ trợ chẩn đoán. Không phải cam kết trên Render.

[Lệnh chạy, thiết lập và dọn](lenh-kiem-thu.md)
