# BÁO CÁO THIẾT KẾ CƠ SỞ DỮ LIỆU (ERD)

## HỆ THỐNG ĐÁNH GIÁ, XẾP LOẠI THI ĐUA CÔNG TÁC ĐOÀN VÀ PHONG TRÀO THANH NIÊN NĂM 2026

**Đơn vị chủ quản:** Ban Thanh niên CATP — **34 Cơ sở Đoàn trực thuộc**

Phần 2 và 3 là mô tả lịch sử; các chỗ nhắc hạn 48 giờ hoặc tính từ giờ yêu cầu không mô tả chính sách hiện hành. Từ 24/11, BE/FE đã nhận đủ supplementStartAt và supplementDeadline do Admin chọn, mọi ngày giờ kể cả cuối tuần, không ép đủ bảy ngày. Phần 4/5 và migration hiện hành mô tả snapshot bất biến; không backfill thời hạn đã thông báo. Bốn rating dùng phần trăm theo kỳ và khóa sau publish; xem [contract hiện hành](./API_CONTRACT.md) và [kết quả kiểm](./HOAN_THIEN_2026-11-24.md).

---

### PHẦN 1: TỔNG QUAN VỀ CẤU TRÚC DATABASE (15 BẢNG NGHIỆP VỤ BAN ĐẦU + CÁC BỔ SUNG VC03)

Cơ sở dữ liệu đạt chuẩn **3NF**, bám sát mô tả hệ thống: 2 loại tài khoản (Admin / Cơ sở), thang điểm 300 điểm (~30 tiêu chí), quy trình 4 giai đoạn có hẹn giờ tự động khóa.

* **NHÓM 1:** Đơn vị & Tài khoản (3 bảng): `units`, `users`, `refresh_tokens`
* **NHÓM 2:** Đợt thi đua, Thang điểm & Xếp loại (3 bảng): `evaluation_periods`, `rating_thresholds`, `criteria`
* **NHÓM 3:** Hồ sơ đơn vị & Thẩm định (4 bảng): `evaluations`, `criterion_scores`, `evidences`, `evaluation_feedbacks`
* **NHÓM 4:** Nhật ký, Thông báo & Xuất báo cáo (5 bảng): `status_histories`, `notifications`, `web_push_subscriptions`, `audit_logs`, `report_exports`
* **Views:** `v_evaluation_totals`, `v_leaderboard`, `v_criteria_deductions` (+ hàm `fn_rating_for_percent`)

**Ánh xạ từ hệ thống cũ (KPI giảng viên) sang hệ thống mới:**

| Hệ thống cũ | Hệ thống mới |
| --- | --- |
| `departments` | `units` (34 Cơ sở Đoàn) |
| `users` (4 vai trò, lý lịch giảng viên) | `users` (2 vai trò `ADMIN`, `UNIT`; đăng nhập bằng username) |
| `evaluation_periods` (quý/học kỳ) | `evaluation_periods` (theo năm, 6 phase, hẹn giờ) |
| `common_criteria` + `kpi_axes` + `standard_kpis` | `criteria` (một thang điểm duy nhất, cấu hình được) |
| `evaluations` + `evaluation_summaries` | `evaluations` (1 hồ sơ / đơn vị / năm) |
| `common_scores` + `kpi_scores` + `kpi_assignments` | `criterion_scores` (tự chấm + Admin chấm cạnh nhau) |
| `kpi_proposals`, `proposal_reviews`, `bonuses` | **Bỏ** (không có trong mô tả) |
| `evidences` | `evidences` (FILE / LINK) |
| — | `evaluation_feedbacks`, `report_exports` (mới) |

---

### PHẦN 2: CHI TIẾT TỪNG BẢNG

#### I. NHÓM 1: ĐƠN VỊ & TÀI KHOẢN

##### 1. `units` (34 Cơ sở Đoàn trực thuộc Ban Thanh niên CATP)

VD: Đoàn Công an quận/huyện/TP Thủ Đức, Đoàn các Phòng nghiệp vụ, Đoàn Trung đoàn... Danh sách 34 Cơ sở Đoàn do Ban Thanh niên cung cấp rồi import vào bảng này.

| Trường | Kiểu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| `id` | UUID | PK | |
| `code` | VARCHAR | UK, Not Null | Mã cơ sở |
| `name` | VARCHAR | Not Null | Tên Cơ sở Đoàn |
| `unit_type` | VARCHAR | Nullable | Phân loại: `CONG_AN_QUAN_HUYEN` (Công an quận/huyện/TP Thủ Đức), `PHONG_NGHIEP_VU` (Phòng/Ban nghiệp vụ), `DON_VI_TRUC_THUOC` (Trung đoàn, trường, đơn vị khác) |
| `sort_order` | INT | Default 0 | Thứ tự hiển thị |
| `is_active` | BOOLEAN | Default true | Ẩn thay vì xóa cứng |
| `created_at` / `updated_at` | TIMESTAMP | Not Null | |

##### 2. `users` (Admin & tài khoản con)

Xây dựng sẵn 34 tài khoản UNIT (Username/Password riêng) + tài khoản ADMIN của Ban Thanh niên.

| Trường | Kiểu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| `id` | UUID | PK | |
| `username` | VARCHAR | UK, Not Null | Tên đăng nhập |
| `password_hash` | VARCHAR | Not Null | Bcrypt |
| `must_change_password` | BOOLEAN | Default true | Bắt đổi mật khẩu lần đầu (tính năng đổi mật khẩu) |
| `full_name` | VARCHAR | Not Null | Tên người phụ trách / tên tài khoản |
| `email` | VARCHAR | UK, Nullable | Phục vụ thông báo Email |
| `phone` | VARCHAR | Nullable | Phục vụ Zalo ZNS |
| `role` | VARCHAR | Not Null | `ADMIN` hoặc `UNIT` |
| `unit_id` | UUID | FK, Nullable | Bắt buộc với `UNIT`, NULL với `ADMIN` (CHECK). Unique: mỗi cơ sở đúng 1 tài khoản |
| `is_active` | BOOLEAN | Default true | |
| `last_login_at` | TIMESTAMP | Nullable | |
| `created_at` / `updated_at` | TIMESTAMP | Not Null | |

> Quy tắc "chỉ xem và thao tác dữ liệu của chính đơn vị mình" thực hiện nhờ `users.unit_id = evaluations.unit_id` ở tầng truy vấn/API.

##### 3. `refresh_tokens`

Giữ nguyên: `id`, `user_id` (FK), `token_hash` (UK), `expires_at`, `revoked_at`, `created_at`.

---

#### II. NHÓM 2: ĐỢT THI ĐUA, THANG ĐIỂM & XẾP LOẠI

##### 4. `evaluation_periods` (Đợt thi đua năm)

| Trường | Kiểu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| `id` | UUID | PK | |
| `year` | INT | UK | Năm thi đua (2026) |
| `name` | VARCHAR | Not Null | |
| `phase` | VARCHAR | Not Null | `SETUP` → `SELF_EVAL` → `FIRST_REVIEW` → `SUPPLEMENT` → `FINAL_REVIEW` → `CLOSED` |
| `max_total_score` | DECIMAL | Default 300 | Tổng điểm thang điểm (mẫu số tính %) |
| `self_eval_start` | TIMESTAMP | Nullable | Thời điểm mở hệ thống (Giai đoạn 1) |
| `self_eval_deadline` | TIMESTAMP | Nullable | Hạn đóng → **Auto-lock** |
| `supplement_hours` | INT | Default 48 | Legacy để tương thích, không dùng tính lịch bổ sung mới |
| `published_at` | TIMESTAMP | Nullable | Thời điểm Admin gửi thang điểm cho cơ sở (trước đó được tự do chỉnh sửa) |
| `finalized_at` | TIMESTAMP | Nullable | Thời điểm khóa sổ toàn đợt |
| `created_by_id` | UUID | FK | Admin tạo đợt |
| `created_at` / `updated_at` | TIMESTAMP | Not Null | |

##### 5. `rating_thresholds` (Định mức xếp loại theo % tổng điểm)

| Trường | Kiểu | Mô tả |
| --- | --- | --- |
| `id` | UUID PK | |
| `period_id` | UUID FK | UK cùng `rating` |
| `rating` | VARCHAR | `EXCELLENT` / `GOOD` / `PASS` / `FAIL` |
| `label` | VARCHAR | Hoàn thành xuất sắc / tốt / hoàn thành / không hoàn thành nhiệm vụ |
| `min_percent` | DECIMAL | Cận dưới (%) |
| `min_exclusive` | BOOLEAN | `true` = "trên" (không gồm cận dưới) |
| `color` | VARCHAR | Màu hiển thị Dashboard |

Dữ liệu theo quy chế (mỗi mức lấy cận dưới, hàm `fn_rating_for_percent` chọn mức cao nhất thỏa điều kiện nên không lọt khe tại mốc):

| Mức | Điều kiện | `min_percent` | `min_exclusive` |
| --- | --- | --- | --- |
| `EXCELLENT` | > 85% | 85 | true |
| `GOOD` | 65% ≤ x ≤ 85% | 65 | false |
| `PASS` | 50% ≤ x < 65% | 50 | false |
| `FAIL` | < 50% | 0 | false |

Đã kiểm thử các mốc: 49,99→FAIL · 50→PASS · 64,99→PASS · 65→GOOD · 85→GOOD · 85,01→EXCELLENT.

##### 6. `criteria` (Thang điểm ~30 tiêu chí / 300 điểm)

| Trường | Kiểu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| `id` | UUID | PK | |
| `period_id` | UUID | FK | Thang điểm thuộc đợt nào |
| `parent_id` | UUID | FK, Nullable | Nhóm cha (nếu chia mục con); trigger bảo đảm cùng đợt |
| `code` | VARCHAR | UK cùng `period_id` | Mã hiển thị (1, 1.1...) |
| `name` | TEXT | Not Null | Tên tiêu chí |
| `description` | TEXT | Nullable | Diễn giải |
| `max_score` | DECIMAL | > 0 | Điểm tối đa (thường 5–15), Admin chỉnh được |
| `evidence_requirement` | TEXT | Nullable | Yêu cầu minh chứng do Admin quy định |
| `allow_text` / `allow_file` / `allow_link` | BOOLEAN | Default true | Loại minh chứng được phép nhập (ký tự / file / link) |
| `evidence_required` | BOOLEAN | Default true | Có bắt buộc minh chứng không |
| `sort_order` | INT | Not Null | |
| `created_at` / `updated_at` | TIMESTAMP | Not Null | |

---

#### III. NHÓM 3: HỒ SƠ ĐƠN VỊ & THẨM ĐỊNH

##### 7. `evaluations` (Hồ sơ thi đua của 1 đơn vị / 1 đợt)

UNIQUE(`period_id`, `unit_id`) bảo đảm một hồ sơ mỗi đơn vị/kỳ, publish tạo theo số đơn vị hoạt động và VC09 cho tạo bù idempotent

| Trường | Kiểu | Mô tả |
| --- | --- | --- |
| `id` | UUID PK | |
| `period_id`, `unit_id` | UUID FK | |
| `status` | VARCHAR | `DRAFT` (đang làm dở) · `PENDING_REVIEW` (chờ duyệt, đã khóa) · `SUPPLEMENT_REQUESTED` (theo cửa sổ snapshot) · `SUPPLEMENT_SUBMITTED` (đã nộp bổ sung) · `SUPPLEMENT_EXPIRED` (hết hạn bổ sung, chờ thẩm định tiếp) · `FINALIZED` (đã chốt) |
| `submitted_at` | TIMESTAMP | Đơn vị bấm nộp |
| `auto_locked_at` | TIMESTAMP | Hệ thống Auto-lock khi hết hạn Giai đoạn 1 |
| `first_reviewed_at` | TIMESTAMP | Admin hoàn tất thẩm định lần 1 |
| `supplement_requested_at` | TIMESTAMP | Admin bấm "Yêu cầu bổ sung hồ sơ" |
| `supplement_start_at` | TIMESTAMP | Snapshot UTC giờ mở Admin chọn, chấp nhận mọi ngày trong tuần |
| `supplement_deadline` | TIMESTAMP | Snapshot UTC hạn kết thúc Admin chọn; start < deadline, không tính lại từ giờ gửi hoặc supplement_hours |
| `supplement_submitted_at` | TIMESTAMP | Đơn vị nộp bổ sung |
| `finalized_at` / `finalized_by_id` | TIMESTAMP / FK | Admin bấm "Khóa sổ/Chốt điểm" |
| `final_score`, `final_percent`, `final_rating` | DECIMAL / DECIMAL / VARCHAR | Kết quả chính thức, chốt khi khóa sổ (CHECK bắt buộc khi `FINALIZED`) |
| `created_at` / `updated_at` | TIMESTAMP | |

##### 8. `criterion_scores` (Điểm từng tiêu chí — giao diện side-by-side)

UNIQUE(`evaluation_id`, `criterion_id`).

| Trường | Kiểu | Mô tả |
| --- | --- | --- |
| `id` | UUID PK | |
| `evaluation_id`, `criterion_id` | UUID FK | |
| `self_score` | DECIMAL | Điểm cơ sở tự chấm (≤ `max_score`) |
| `self_note` | TEXT | Diễn giải văn bản thuần, VC09 giới hạn API 5000 ký tự, không xử lý HTML |
| `admin_score` | DECIMAL | Điểm Admin chấm (mặc định = tự chấm, Admin sửa được) |
| `admin_comment` | TEXT | Bình luận/ý kiến thẩm định. **Bắt buộc** (CHECK `criterion_scores_admin_reason_check`) khi `admin_score` khác `self_score` |
| `needs_supplement` | BOOLEAN | Chỉ lá được yêu cầu mới sửa trong `[supplement_start_at,supplement_deadline)` |
| `supplement_note` | TEXT | Nội dung yêu cầu bổ sung cho mục này |
| `reviewed_by_id`, `reviewed_at` | FK / TIMESTAMP | Admin thẩm định |
| `created_at` / `updated_at` | TIMESTAMP | |

**Trigger `check_criterion_score_rules`** bảo vệ nghiệp vụ ngay tại DB:
* Tiêu chí và hồ sơ phải cùng đợt; chỉ tiêu chí lá được chấm.
* `self_score` và `admin_score` không vượt `max_score`.
* Cơ sở chỉ sửa phần tự chấm khi DRAFT đã publish trong `[self_eval_start,self_eval_deadline)`, hoặc SUPPLEMENT_REQUESTED + đúng mục needs_supplement + trong snapshot `[supplement_start_at,supplement_deadline)`; API kiểm thêm phase và ownership, DB kiểm statement time

VC09 thêm migration `20261118090000_vc09_submit_window` bảo vệ UPDATE submitted_at tại statement ghi; không backfill hoặc sửa các migration đã áp dụng. Service khóa kỳ → hồ sơ, đọc statement_timestamp UTC sau khóa, reconcile DRAFT quá hạn bằng use-case chung với chuyển phase/VC11; status/history/audit/outbox nguyên tử, submitted_at giữ null khi hệ thống tự khóa. Tổng UNIT dùng selfScore Decimal, không lấy currentTotal có điểm Admin từ view

* Khi đơn vị sửa điểm tự chấm ở giai đoạn bổ sung, `admin_score`/`reviewed_*` tự reset về NULL để Admin chấm lại (tránh vi phạm ràng buộc lý do và tránh giữ điểm cũ).

**Điểm "trừ"** = `self_score - admin_score` (suy ra, không lưu thừa).

##### 9. `evidences` (Minh chứng đa phương tiện)

| Trường | Kiểu | Mô tả |
| --- | --- | --- |
| `id` | UUID PK | |
| `criterion_score_id` | UUID FK | Minh chứng thuộc dòng điểm nào |
| `uploader_id` | UUID FK | |
| `kind` | VARCHAR | `FILE` (ảnh JPG/PNG, PDF, Word) hoặc `LINK` (Fanpage/Website/Google Drive) |
| `round` | VARCHAR | `INITIAL` (Giai đoạn 1) hoặc `SUPPLEMENT` (Giai đoạn 3) |
| `file_name`, `mime_type`, `size_bytes`, `storage_path` | | Thông tin file (bắt buộc `file_name` + `storage_path` khi `FILE`) |
| `external_url` | VARCHAR | Bắt buộc khi `LINK` |
| `description` | TEXT | |
| `created_at` | TIMESTAMP | |

Một dòng điểm có **nhiều** minh chứng (hỗ trợ tải nhiều file); `mime_type` bị giới hạn ở các định dạng cho phép.

**Preview file:** `preview_status` (`NOT_REQUIRED` cho ảnh/PDF xem trực tiếp, `PENDING`/`READY`/`FAILED` cho file Word cần worker convert sang PDF) và `preview_path` (bản xem trước). Worker cập nhật 2 cột này vẫn được khi hồ sơ đã khóa.

**Trigger `check_evidence_edit_rules`** (INSERT / UPDATE / DELETE): chỉ cho thay đổi minh chứng khi DRAFT đã publish trong cửa sổ tự chấm (round INITIAL), hoặc SUPPLEMENT_REQUESTED + needs_supplement=true trong snapshot `[supplement_start_at,supplement_deadline)` (round SUPPLEMENT); không sửa/xóa minh chứng INITIAL trong vòng bổ sung hoặc chuyển minh chứng sang mục khác

##### 10. `evaluation_feedbacks` (Phản hồi / yêu cầu giải trình)

`id`, `evaluation_id` (FK), `author_id` (FK), `type` (`SUPPLEMENT_REQUEST` / `EXPLANATION_REQUEST` / `GENERAL` / `UNIT_REPLY`), `content`, `created_at`.

---

#### IV. NHÓM 4: NHẬT KÝ, THÔNG BÁO & XUẤT BÁO CÁO

##### 11. `status_histories`
Lịch sử chuyển trạng thái (chỉ INSERT). `actor_id` **NULL = hệ thống tự động** (Auto-lock, hết 48h). Trường: `evaluation_id`, `actor_id`, `from_status`, `to_status`, `comment`, `created_at`.

##### 12. `notifications`
`user_id`, `channel` (`SYSTEM` / `WEB_PUSH` / `EMAIL` / `ZALO_ZNS`), `type`, `title`, `body`, `ref_type`, `ref_id`, `is_read`, `scheduled_at` (nhắc hẹn giờ, VD "còn 24h"), `sent_at`, `created_at`.

##### 13. `web_push_subscriptions`
Lưu đăng ký Web Push theo từng trình duyệt/thiết bị: `id`, `user_id` (FK tới `users`), `endpoint` (unique), khóa `p256dh`/`auth`, `expiration_time`, `user_agent`, `created_at`, `updated_at`, `revoked_at`. Một user có thể đăng ký nhiều thiết bị; endpoint chỉ thuộc một tài khoản. Khi dịch vụ push trả `404`/`410`, backend thu hồi subscription tương ứng.

##### 14. `audit_logs`
Ai sửa (`actor_id`), hành vi (`action`), đối tượng (`entity`, `entity_id`), giá trị cũ → mới (`before`, `after` JSON), `ip`, thời điểm (`created_at`). Dùng để truy vết "sửa từ mấy điểm thành mấy điểm, lúc mấy giờ".

##### 15. `report_exports`
Lịch sử xuất báo cáo: `report_type` (`SUMMARY_ALL_UNITS` — Bảng tổng hợp 34 cơ sở; `UNIT_APPRAISAL_MINUTES` — Biên bản thẩm định từng đơn vị), `format` (`XLSX` / `PDF` / `DOCX`), `storage_path`, `period_id`, `evaluation_id`, `created_by_id`, `created_at`.

---

#### V. VIEW PHỤC VỤ TÍNH ĐIỂM REAL-TIME & DASHBOARD

| Đối tượng | Chức năng |
| --- | --- |
| `fn_rating_for_percent(period_id, %)` | Trả về mức xếp loại theo `rating_thresholds` |
| `v_evaluation_totals` | Tổng tự chấm (`self_total`), tổng điểm hiệu lực (`current_total` = điểm Admin nếu có, ngược lại tự chấm), `current_percent`, `suggested_rating` → **cộng dồn & gợi ý xếp loại tạm thời** |
| `v_leaderboard` | Bảng xếp hạng theo điểm giảm dần, kèm xếp loại để tô màu. `score_rank` = đồng hạng theo điểm; `rank` = thứ tự cuối cùng, **hòa điểm thì đơn vị nộp sớm hơn đứng trước** (`submitted_at`, hoặc `auto_locked_at` nếu bị khóa tự động), sau đó theo `sort_order` đơn vị |
| `v_criteria_deductions` | Mỗi tiêu chí có bao nhiêu đơn vị bị trừ điểm và tổng điểm bị trừ → biểu đồ điểm yếu chung |

**Dashboard tiến độ** truy vấn trực tiếp `evaluations.status`: Đã nộp = `PENDING_REVIEW`/`SUPPLEMENT_SUBMITTED`/`FINALIZED`, Chưa nộp = `DRAFT`, Chờ thẩm định bổ sung = `SUPPLEMENT_REQUESTED`/`SUPPLEMENT_SUBMITTED`. Phổ điểm dùng `v_evaluation_totals.current_total`.

---

### PHẦN 3: LUẬN ĐIỂM BẢO VỆ DATABASE

1. **Bám sát quy trình 4 giai đoạn:** `evaluation_periods.phase` + `evaluations.status` + các mốc thời gian (`auto_locked_at`, `supplement_deadline`, `finalized_at`) mô tả đầy đủ vòng đời hồ sơ.
2. **Khóa dữ liệu ngay tại DB:** Trigger chặn đơn vị sửa điểm sau khi bị Auto-lock hoặc ngoài các mục được yêu cầu bổ sung; CHECK ngăn chốt điểm khi chưa đủ kết quả.
3. **Tách biệt dữ liệu & cấu hình:** Thang điểm, mức xếp loại, số giờ bổ sung đều cấu hình theo đợt, Admin tự chỉnh mà không sửa code.
4. **Minh bạch & truy vết:** `status_histories` (có cả thao tác tự động của hệ thống) và `audit_logs` ghi nhận mọi thay đổi điểm; `report_exports` lưu biên bản đã xuất.
5. **Không dư thừa (3NF):** Điểm trừ, tổng điểm, xếp hạng được suy ra qua View, chỉ chốt lưu một lần khi khóa sổ.

### PHẦN 4: BỔ SUNG VC03 TRÊN SCHEMA HIỆN HÀNH

Migration `20261117120000_vc03_database_foundation` là nguồn triển khai cho các bổ sung dưới đây; phần mô tả 15 bảng ban đầu ở trên được giữ làm nền lịch sử và không đại diện đầy đủ schema hiện hành

| Bảng/cột | Ràng buộc và mục đích |
|---|---|
| `import_sessions` | Gắn phiên xem trước với Admin, digest tệp SHA-256, khóa idempotency và hạn dùng; rows/result là JSON chuẩn hóa, không chứa mật khẩu; chỉ trạng thái `CONFIRMED` mới được có `confirmed_at` và result |
| `onboarding_tokens` | Chỉ lưu token hash; purpose giới hạn `WEB_PUSH`, `EMAIL`, `ZALO_ZNS`; credential version và hạn dùng dương làm token hết hiệu lực khi tài khoản đổi credential |
| `credential_dispatches` | Payload credential chỉ lưu ciphertext, nonce, auth tag và key id; unique theo user/version để retry không gửi lặp một lần cấp credential |
| `credential_deliveries` | Theo dõi riêng từng kênh `WEB_PUSH`, `EMAIL`, `ZALO_ZNS`, trạng thái ổn định và lease nguyên tử; lỗi chỉ lưu error code, không lưu phản hồi thô provider |
| `zalo_connections` | Chỉ lưu cấu hình đã mã hóa cùng version/expiry/lock metadata; bảng không kích hoạt ZNS, không gọi API và không chứa token dạng rõ |
| `notification_deliveries` | Thêm `claimed_at`, `lease_until`, `claim_token`, `reason_code`; CHECK yêu cầu lease có đủ ba mốc/token và hạn lease sau giờ claim |
| `evaluations` | `supplement_start_at` cùng `supplement_deadline` là snapshot lịch mở/đóng; legacy row chỉ có deadline vẫn được giữ nguyên, lịch mới phải có start nhỏ hơn deadline; `supplement_hours` không dùng tính lịch mới |
| `criterion_scores` | `supplemented_at` chỉ được ghi khi nội dung tự chấm hoặc minh chứng trong lượt bổ sung thực sự thay đổi, không lấy `updated_at` làm bằng chứng |
| `users` | `credential_version` giữ giá trị `0` cho tài khoản cũ khi nâng cấp và có CHECK không âm để token chỉ tham chiếu phiên bản hợp lệ |

Trigger điểm và minh chứng dùng `statement_timestamp()` theo UTC của connection, cửa sổ bổ sung là `[supplement_start_at, supplement_deadline)`. Trigger trả câu tiếng Việt và mã rule ổn định trong diagnostic; dữ liệu lịch cũ không được tự backfill hoặc tính lại. Mọi FK mới dùng `NO ACTION`; lịch sử status/audit tiếp tục append-only. Migrations trước VC03 không bị chỉnh sửa.

### Sơ đồ quan hệ phần mở rộng VC03

```mermaid
erDiagram
    USERS ||--o{ IMPORT_SESSIONS : "quản lý"
    USERS ||--o{ ONBOARDING_TOKENS : "sở hữu"
    USERS ||--o{ CREDENTIAL_DISPATCHES : "nhận"
    CREDENTIAL_DISPATCHES ||--o{ CREDENTIAL_DELIVERIES : "gửi qua"
    USERS ||--o{ ZALO_CONNECTIONS : "cấu hình"
    USERS ||--o{ NOTIFICATIONS : "nhận"
    NOTIFICATIONS ||--o{ NOTIFICATION_DELIVERIES : "chuyển qua"
    UNITS ||--o| USERS : "gắn với"
    EVALUATION_PERIODS ||--o{ EVALUATIONS : "có"
    UNITS ||--o{ EVALUATIONS : "có"
    EVALUATIONS ||--o{ CRITERION_SCORES : "gồm"
    CRITERION_SCORES ||--o{ EVIDENCES : "có"
    CRITERION_SCORES ||--o{ EVIDENCE_UPLOADS : "dành chỗ"
    USERS ||--o{ EVIDENCE_UPLOADS : "tải lên"
```

Sơ đồ thể hiện khóa ngoại, không hàm ý xóa dây chuyền. `users.unit_id` được phép NULL và unique khi có giá trị; `evaluation_periods.year` unique. Thứ tự áp dụng SQL và định nghĩa CHECK/trigger chính xác nằm trong [các migration Prisma](../be/prisma/migrations/); [seminar_csdl.sql](./seminar_csdl.sql) là bản thiết kế lịch sử, không phải script tạo đầy đủ schema hiện hành

## VC10 — Reservation storage và minh chứng

[Migration mới](../be/prisma/migrations/20261118120000_vc10_evidence_uploads/migration.sql) bổ sung `evidence_uploads`, giữ nguyên dữ liệu và migration cũ

| Nhóm cột | Ý nghĩa/ràng buộc |
|---|---|
| id, criterion_score_id, uploader_id | UUID; score và user FK NoAction, không xóa dây chuyền |
| credential_version, round | Phiên bản xác thực lúc cấp URL, INITIAL/SUPPLEMENT do server suy ra |
| file_name, mime_type, size_bytes | Metadata server kiểm, tên tối đa 180, kích thước 1..10485760 byte |
| pending_path, final_path | Hai key unique do server cấp, không xuất ra contract |
| state | PENDING/CONFIRMED/DELETING; chỉ CONFIRMED có Evidence tương ứng cùng UUID |
| pending_purged | Mặc định false, sau cleanup CONFIRMED là true để không lặp xóa pending |
| expires_at, created_at | timestamp UTC, expires_at lớn hơn created_at; index state/expiry và score |

Reservation chưa phải minh chứng, được tính quota khi còn hạn; confirm FILE giữ idempotency bằng UUID phiên
DB/object storage dùng bù lỗi: giữ PENDING sau copy lỗi, tombstone DELETING sau xóa metadata, cleanup không xóa final của Evidence còn tồn tại
Trigger mới kiểm phase tại statement ghi; trigger cũ tiếp tục kiểm cửa sổ, round, bảo vệ INITIAL và đánh dấu supplementedAt
Giới hạn quota, kiểm file và quyền sở hữu được service thực hiện dưới khóa kỳ → hồ sơ, không mặc định SQL đã phân quyền
Chi tiết [contract VC10](./VC10_STORAGE_CONTRACT.md) và [vận hành storage](./VC10_STORAGE.md)

### Phiên xác thực

`refresh_tokens.session_id` là UUID nullable, có index `refresh_tokens_session_id_idx`. Bản ghi cũ có giá trị null không thể làm mới; người dùng cần đăng nhập lại sau migration. Khóa phiên Redis có TTL, không lưu token hay mật khẩu.

### Chiến lược đọc quan hệ

Generator Prisma Client bật `relationJoins`: PostgreSQL thực hiện JOIN và tổng hợp các quan hệ được chọn trong `include`/`select`. Cấu hình này giảm các lượt đọc tách rời và ghép dữ liệu tại Node; không đổi cấu trúc bảng hoặc quyền `seminar_app`, không cần migration mới. Chạy `db:generate` trước build để client nhận cấu hình. Các transaction nghiệp vụ tiếp tục giữ khóa kỳ trước hồ sơ và lấy giờ DB sau khi đã khóa.

GET chi tiết/tổng điểm đọc một snapshot JOIN và lấy giờ DB sau đó. Nếu snapshot cho thấy đã tới hạn tự chấm hoặc bổ sung, service mở lại transaction, lấy khóa theo thứ tự kỳ → hồ sơ rồi đọc lại dữ liệu và giờ DB trước khi reconcile. Các lệnh ghi luôn đi qua transaction khóa; snapshot đọc nhanh không được dùng để quyết định ghi và không được cache.

Snapshot tổng điểm dùng `select` cho ID/parentId tiêu chí và criterionId/selfScore; không tải diễn giải, minh chứng hay người thẩm định. Metadata kỳ/hồ sơ và ngưỡng vẫn nằm trong cùng snapshot. Phép cộng/xếp loại Decimal và projection kết quả chốt dùng chung với đường chi tiết.

Snapshot chi tiết không tải timestamp nội bộ của tiêu chí/score và chỉ chọn metadata minh chứng cần xuất API. Snapshot PUT lưu một ô lọc score theo criterionId sau khi đã khóa kỳ/hồ sơ; đọc tiêu chí đích/con trực tiếp để kiểm lá, giữ lịch đầy đủ để kiểm quyền, deadline và audit. Reconcile dùng metadata hồ sơ/kỳ, không phụ thuộc score; use-case nộp vẫn đọc toàn bộ score/minh chứng.

### Cache phân tán Phase 2

Không thêm bảng, migration hoặc quyền cho `seminar_app`; audit/history tiếp tục append-only. Khi bật Redis, chỉ cấu hình cây/ngưỡng đã công bố được tách khỏi snapshot hồ sơ và cache 10 phút theo kỳ. Phase, lịch và trạng thái hồ sơ vẫn đọc DB; thứ tự `lockPeriod` → khóa hồ sơ giữ nguyên, PUT một ô chỉ đưa tiêu chí đích/con vào context. Decimal/Date được phục hồi khi đọc L2 trước tính điểm; dashboard chỉ giữ JSON đã tuần tự hóa.

Payload dùng `ns:{namespace}:v{global}.{version}:...`, lease `lock:...` có TTL 5 giây. Bộ đếm `ver:ns:{namespace}` tăng bằng INCR, là loại key duy nhất không có TTL. Xóa logic bằng version, không SCAN/KEYS. Prisma chạy hiệu ứng cache sau COMMIT, gộp cùng namespace trong transaction và loại bỏ khi rollback; enqueue, scheduler và thao tác HTTP đều dùng cùng cơ chế. Kết nối Redis phục hồi tăng epoch để vô hiệu hóa dữ liệu đã cache trước thời gian gián đoạn. Dữ liệu hồ sơ riêng, token và mật khẩu không được đưa vào cache hoặc metric.

### Phase 3: worker và tính duy nhất của báo cáo

Không thêm schema/migration/quyền cho role `seminar_app`; outbox PostgreSQL tiếp tục là nguồn dữ liệu chuẩn, dùng SKIP LOCKED và lease cũ. BullMQ chỉ đánh thức use-case đang có. API cấp trước UUID ReportExport.id, worker kiểm bản ghi trước khi sinh tệp và khóa `pg_advisory_xact_lock(hashtextextended(exportId,0))` trong transaction metadata/audit để hai worker không tạo trùng. Mỗi lần thử ghi tệp có key riêng; lần thua khóa xóa tệp của chính mình, crash trước COMMIT để lại tệp mồ côi được dọn sau 24 giờ. Audit/history vẫn append-only. API và worker phải dùng chung database, queue prefix và kho private (volume chung hoặc Supabase).
