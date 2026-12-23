# Kiểm tra trải nghiệm hệ thống đánh giá

**Chưa kiểm chứng với người dùng 25–40 tuổi.** Đây là đánh giá chuyên môn, đọc mã và thao tác Chromium trên dữ liệu giả trong máy thử; không phải khảo sát người dùng hoặc chứng nhận WCAG.

## Phạm vi và cách đo

- Gốc main `13b99f69c60bf4b74675d1dd153af7308d8bc8ce`. Trước sửa FE, kiểm tra routes, guards, layouts, các dịch vụ và chụp ảnh hai vai trò trên localhost. Hai kỳ 2099 (tự chấm) và 2098 (thẩm định), 12 đơn vị, 30 lá/hồ sơ. Kỳ 2099 có nhóm, kỳ 2098 phẳng. Không dùng tài khoản thật. Vùng hồng là mặt nạ khi chụp. Ảnh dashboard lúc đầu có khung trắng do lazy loading; đã chụp lại từ mã FE gốc xuất riêng bằng git archive sau khi chờ nội dung thật. Không dùng ảnh trắng làm bằng chứng.
- Không có skill Product Design · Audit trong phiên. Đã tra danh mục qua Plugin Management, đọc [quy trình công khai](https://github.com/openai/plugins/blob/main/plugins/product-design/skills/audit/SKILL.md), không cài plugin cá nhân. Đối chiếu nhiệm vụ → ảnh → trở ngại → khôi phục. Dùng Web Design Guidelines với bản quy tắc kèm skill (Vercel 434b7f9), Playwright 1.65.1 và Chromium 159.0.8154.6. Bổ sung @axe-core/playwright tại be, không tắt quy tắc. Node 22.23.2, npm 11.11.0, Windows i5-12450H, 8 nhân/12 luồng, RAM khả dụng hệ điều hành 23,7 GiB. Không giới hạn máy khách xuống 2 nhân/4 GB.
- [Ảnh gốc](evidence/ux/before/) · [Sau sửa](evidence/ux/after/) · [quét trước](evidence/ux/before/results.json) · [quét sau](evidence/ux/after/results.json). Kích thước ghép cặp 1366 × 768, cùng hình thức truy cập và dữ liệu giả cùng loại; giờ, số chuông và log có thể khác. Không lấy thời gian Playwright làm thời gian của người thật.

## Bản đồ và phát hiện

| Vai trò / màn hình | Vấn đề và cách tái hiện | Thay đổi hoặc phần giữ lại | Kiểm tra |
|---|---|---|---|
| Chung /, /login | P1 thiếu main/h1 | [LoginPage](../fe/src/pages/auth/LoginPage.jsx) có main/h1, cho dán OTP, mật khẩu và hiển thị lỗi tại chỗ. Hướng dẫn máy truy cập chỉ còn trong menu tài khoản sau đăng nhập. | [trước](evidence/ux/before/login.png) / [ảnh kiểm thử cũ](evidence/ux/after/login.png); Tab tới mật khẩu, Enter đăng nhập |
| /change-password, /security | P1 nhãn biến mất khi nhập, nhấn hai lần | [đổi mật khẩu](../fe/src/pages/auth/ChangePasswordPage.jsx) thêm nhãn, autocomplete, khóa gửi; bảo mật giữ trường OTP/mã khôi phục, đổi h1 | Unit/HTTP, quét màn hình ban đầu; không chụp phần bí mật |
| /onboarding/web-push, /403, * | P1 tránh đi sai vai trò | Giữ guard, public token riêng, đường quay về đúng quyền; không buộc đăng ký trình duyệt | Đã quét 403, 404 và link mời không hợp lệ; chưa thử mời thật |
| ADMIN/UNIT khung chung | P1 tên nút tài khoản không chứa nhãn hiển thị, h1 thiếu, khó bỏ qua menu | [AdminLayout](../fe/src/layouts/AdminLayout.jsx), [UnitLayout](../fe/src/layouts/UnitLayout.jsx): skip link, tiêu đề, tên truy cập, trợ giúp; [bảng chung](../fe/src/components/common/PaginatedTable.jsx) vùng cuộn có nhãn | Xem JSON axe; hai vai trò không dùng chung menu |
| ADMIN /admin/dashboard | P1 không đọc được tiến độ theo ngày | [ProgressTrend](../fe/src/pages/admin/ProgressTrend.jsx) có nét, chú giải, bảng, thử lại; giữ bốn thẻ, ba tab và liên kết lọc | [trước](evidence/ux/before/admin-dashboard.png) / [sau](evidence/ux/after/admin-dashboard.png) / [biểu đồ](evidence/ux/after/trend.png); kiểm mốc qua 00:00 bằng unit |
| /admin/users | P1 Excel nhiều dòng phải tự dò lỗi | [AdminUsers](../fe/src/pages/admin/AdminUsers.jsx) lọc chỉ lỗi, giữ dòng gốc, xem trước, xác nhận và tình trạng gửi tách khỏi tạo | Mở và quét; VC16 thử mạng gián đoạn, preview sai và đúng |
| /admin/units | P1 đổi hoạt động thiếu nhắc đúng đơn vị | [AdminUnits](../fe/src/pages/admin/AdminUnits.jsx) khóa lặp, xác nhận mã và tên khi vô hiệu hóa; giữ trang tìm kiếm | Mở, quét và sửa đơn vị thật trong VC16; chưa bao phủ hết hộp thoại |
| /admin/config | P0 lịch xác nhận không dùng hạn Admin chọn | [lịch chung](../fe/src/components/records/SupplementTransitionModal.jsx), nhãn chương mục, lọc lỗi [nhập tiêu chí](../fe/src/components/admin/CriteriaImport.jsx); giữ kiểm tổng điểm, khóa kỳ và ngưỡng | VC08, VC12, VC17 HTTP; quét trang chính |
| /admin/records | P0 không lưu theo lựa chọn, lý do/kết quả ngoài khung, mất hướng dẫn khi đổi hồ sơ | [ReviewCard](../fe/src/components/records/ReviewCard.jsx) chọn độc lập, lưu có phạm vi, lỗi dẫn tới ô, hướng dẫn trong RAM; [AdminRecords](../fe/src/pages/admin/AdminRecords.jsx) dùng summary, từ chối kết quả cũ, quay về danh sách | [danh sách gốc](evidence/ux/before/admin-records.png) / [sau](evidence/ux/after/admin-records.png); ca 1, 2 bên dưới |
| /admin/audit-log | P1 lần mở đầu truy vấn không giới hạn ngày | [AdminAuditLog](../fe/src/pages/admin/AdminAuditLog.jsx) form + HTTP lấy sáu ngày trước từ 00:00 và hôm nay, giờ Việt Nam; giữ tra ngày cũ, phân trang và chi tiết | [trước](evidence/ux/before/admin-audit-log.png) / [sau](evidence/ux/after/admin-audit-log.png); test ranh giới năm |
| /admin/reports | P2 khó hiểu nút tải bị khóa | Giải thích trạng thái; giữ tải metadata mới, retry và kiểm quyền | VC16 tải và đọc XLSX, VC17 kiểm báo cáo |
| /admin/notifications và /unit/notifications | P1 thông báo không mở đúng đối tượng | [Hộp thư](../fe/src/pages/NotificationInbox.jsx) liên kết hồ sơ UNIT, gợi ý nếu trình duyệt chặn, sửa phân cấp heading; giữ bộ lọc chưa đọc, tình trạng gửi | Hai vai trò đã mở, axe, xem trạng thái giao; chưa phát push ra ngoài |
| UNIT /unit/dashboard | P0 đang xem kỳ cũ nhưng nút nhập bỏ kỳ | [UnitDashboard](../fe/src/pages/unit/UnitDashboard.jsx) truyền đúng ID, dùng summary khi có, thêm số thiếu | [trước](evidence/ux/before/unit-dashboard.png) / [sau](evidence/ux/after/unit-dashboard.png) |
| /unit/records | P0 nháp hoàn nguyên vẫn gửi, thiếu hướng tới lỗi | [UnitRecords](../fe/src/pages/unit/UnitRecords.jsx) xác minh liên kết, không rơi về kỳ khác; [SelfEvaluationCard](../fe/src/components/records/SelfEvaluationCard.jsx) lọc, giữ cha, tổng và nháp; [EvidencePanel](../fe/src/components/records/EvidencePanel.jsx) tên, vòng, quota, trước/sau, thử riêng tệp | [trước](evidence/ux/before/unit-records.png) / [sau](evidence/ux/after/unit-records.png); [5−2=3](evidence/ux/after/unit.json) |
| /unit/profile | P2 tên truy cập trên menu không khớp sau đổi tên | Giữ form theo quyền, kiểm điện thoại và cập nhật phiên; menu dùng tên hiện tại | VC16 kiểm số điện thoại, lưu, F5; chưa kiểm chứng mọi lỗi mạng |
| Cả hai vai trò, phiên | P0 heartbeat/refresh có thể giữ phiên không thao tác | [SessionNotice](../fe/src/components/common/SessionNotice.jsx) ở provider, hoạt động chủ động, cảnh báo và thoát; sửa reduced motion để không giữ modal ở opacity 0 | [đồng hồ thật](evidence/ux/after/idle.json) / [ảnh cảnh báo](evidence/ux/after/idle.png), hết phiên rồi F5 vẫn ở login |

## Chạy qua hai vai trò trên trình duyệt

[VC16: 24/24 bước trên Chromium, không mock backend](evidence/ux/after/vc16.json) với PostgreSQL riêng đã tạo 10 tiêu chí × 10 qua UI, công bố, đổi mật khẩu, chỉnh hồ sơ cá nhân, xử lý tệp Excel sai rồi đúng, thay đổi trạng thái tài khoản, lưu nháp qua chuyển trang, thử mất mạng, chậm mạng, tải PDF, mở bằng Enter và đóng bằng Escape, trao đổi, nộp, duyệt, yêu cầu bổ sung và mở lịch thứ Bảy 23:00–23:45. Preview và thời hạn trả về khớp nhau. Fixture chỉ rút ngắn thời gian đợi sau kích hoạt. UNIT sửa A, B bị khóa; ADMIN chấm lại A sau chuyển thẩm định cuối. Đã kiểm kết quả 84/100 ở cả hai vai trò và DB. Các kỳ của từng ca chuẩn bị độc lập; không tuyên bố mọi bước xuất phát từ một kỳ duy nhất.

**Lỗi đã tái hiện và sửa trong lượt chạy lại:** VC16 dừng lúc quay lại từ 404 do trang lỗi xuất hiện trước khi xoay cookie xong; chờ khôi phục phiên trước khi đưa link theo vai trò. Kiểm lại chuyển hướng 403/404, quay về dashboard, sửa dòng gần hạn, DB tự khóa và không ghi mất điểm cũ, vô hiệu hóa tài khoản và chuyển về đăng nhập. Đã cập nhật selector cũ cho viền nút, thông báo kênh chưa cấu hình, nhãn dialog PDF, tab xếp hạng/phân tích, hai mốc lịch và xác thực login/start. Đã kiểm nút trợ giúp trả focus; đã thử Tab, Enter, Escape, nhập liệu và chuyển trang. Không có kết luận về mọi tổ hợp bàn phím.

**Kiểm bổ sung:** [lượt đầu](evidence/ux/after/shared-first-scan.json) có lỗi landmark/heading ở bảo mật, push, menu và trang lỗi. Sau sửa, [lượt chạy lại](evidence/ux/after/shared.json) kiểm 8 trạng thái: đăng nhập thiếu trường, cấu hình, push không có token, menu, đổi mật khẩu, bảo mật, 403, 404; không phát hiện vi phạm. Dùng Enter mở trợ giúp, Escape đóng và xác nhận trả focus. Mở tab cùng phiên, tương tác ở tab hai cập nhật deadline ở tab một và logout ở cả hai. Không thử chia sẻ token hay đưa token vào Web Storage.

## So sánh luồng chấm

![Chấm trước thay đổi](evidence/ux/before/review.png)
![Chấm sau thay đổi](evidence/ux/after/review.png)

1. Mở đúng kỳ, chọn đơn vị, đọc điểm và diễn giải. Trước: ReviewCard.jsx:139 đặt bảng 1200 px, khung còn khoảng 930 px. Phải dịch ngang mới thấy lý do. Sau: các cột cùng khung, điểm đã duyệt khác điểm gợi ý. [Đo kích thước](evidence/ux/after/layout.json) tại 1366, 1536, 1920, 768, 390, 320 CSS px: chênh lệch scrollWidth−clientWidth lớn nhất của bảng chấm và main là 0. [Màn hẹp](evidence/ux/after/review-mobile.png). Không suy rộng cho mọi modal hoặc zoom chữ 200%.
2. [Ca 1](evidence/ux/after/accept.json): chọn tất cả rồi bỏ 5, một yêu cầu nhận 25; chỉnh 3 kèm lý do, đánh dấu hai yêu cầu, nút hoàn tất bị khóa khi 28/30; lưu lẻ 2, lưu hướng dẫn, hoàn tất. DB có 30 audit chấm, 2 mục chờ. Chưa đo thời gian xem tệp như người thực.
3. [Ca 2](evidence/ux/after/batch.json): 30 lá, số trang 6/3/2/1, quay lại 5; chọn 8, lọc ẩn, xác nhận phạm vi, máy chủ chỉ nhận 7. [Lỗi C8](evidence/ux/after/batch-error.png). Một lần kích hoạt hiển thị trang 2 và focus ô lý do. Nhập bằng bàn phím, lần gửi tiếp chỉ 1.
4. UNIT nhập 5 điểm, trả 2 về null, một yêu cầu 3 dòng. Không gửi khi đang gõ. Kiểm tra mất mạng và thiếu minh chứng phải dùng hồ sơ DRAFT chưa hết hạn; không dùng hồ sơ đã đóng để suy diễn khả năng ghi.

| Chỉ số | Gốc | Sau | Căn cứ |
|---|---:|---:|---|
| Số trang 30 lá mặc định | 6 | 3 | Mã gốc cố định 5; Playwright kiểm 10 |
| Lệnh chấp nhận một tập 25 không thay 5 còn lại | Chưa có | 1 HTTP | Không tính accept-all là tương đương |
| Lần kích hoạt từ lỗi đến ô bị ẩn | Chưa có | 1 | Focus thật được kiểm tra |
| UNIT sửa 5, trả 2 | Mã cũ giữ cả 5; không đo tốc độ | 1 PUT, 3 dòng | Theo dõi yêu cầu trình duyệt |
| Số phát hiện axe theo cặp trạng thái/quy tắc | 32 ở 14 trạng thái (13 serious, 19 moderate) | 0 ở 15 trạng thái | JSON trên; không phải 32 lỗi mã độc lập |

Xác nhận thêm cho lệnh có mục ngoài màn hình là chủ đích để tránh lưu nhầm. Chưa đo đầy đủ số lần cuộn, click, nhập và thời gian con người với cùng tệp. Thời gian tự động từng ca trong JSON gồm cả chờ mạng, kiểm tra và quét, không phải tỷ lệ tiết kiệm. Chưa thử trình đọc màn hình, chưa xác nhận toàn bộ WCAG 2.2 AA, chưa kiểm hết mọi hover/zoom, mọi modal, upload ngắt giữa chừng và cạnh tranh refresh trên nhiều máy. Thử lại bằng [hướng dẫn](./kiem-thu-seminar.md).

**Kịch bản thử người thật, chưa tiến hành:** người mới ADMIN tự tìm hồ sơ, giải thích sự khác nhau giữa chọn chấm/chọn bổ sung và dừng ở 28/30; người thường dùng làm ca 25+3+2 và sửa lỗi bị ẩn. Người mới UNIT chọn kỳ cũ, xác định hạn và bổ sung đúng mục; người thường dùng hoàn nguyên 2/5, kiểm tra PDF, mất mạng rồi khôi phục và nộp một lần. Ghi số lần nhầm đối tượng, lỗi chặn, mất nháp, thời gian đọc minh chứng riêng, số lần nhờ giúp và kết quả DB. Không liên hệ ai khi chưa được phép.
