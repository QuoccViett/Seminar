# Chuẩn bị máy chủ cho hệ thống đánh giá, xếp loại

**Đề xuất để triển khai thử tại doanh nghiệp:** cấp một máy chủ hoặc máy ảo Linux 64-bit, **4 vCPU, RAM 16 GB, SSD 100 GB** có thể mở rộng. Máy chạy liên tục trong thời gian sử dụng và xử lý báo cáo, không tự ngủ khi ít truy cập.

Đây là cấu hình khởi điểm cho phương án tự vận hành trên một máy, không phải cấu hình máy của người đăng nhập. Nếu đã có hạ tầng ảo hóa, doanh nghiệp có thể cấp máy ảo thay vì mua máy vật lý.

| Hạng mục | Doanh nghiệp chuẩn bị |
| --- | --- |
| Hệ điều hành | Linux còn được hỗ trợ, ví dụ Ubuntu Server 24.04 LTS. Cài Docker Engine và Docker Compose v2 hoặc cấp quyền cho đội triển khai cài đặt. |
| Tên miền và mạng | Một tên miền trỏ tới máy chủ, ví dụ `danhgia.congty.vn`. Cho phép truy cập HTTPS (443) từ mạng người dùng; mở HTTP (80) nếu dùng cấu hình chuyển hướng và cấp chứng chỉ mặc định. Không mở PostgreSQL hoặc Redis ra Internet. |
| Tệp minh chứng và báo cáo | Chọn ổ lưu trữ bền vững có mã hóa hoặc kho riêng tư như Supabase Storage. Tính thêm dung lượng theo số hồ sơ, số tệp mỗi hồ sơ và thời gian lưu. |
| Sao lưu | Bố trí nơi lưu bản sao ngoài máy chủ cho cả cơ sở dữ liệu và tệp. Chỉ định người phụ trách sao lưu, giữ khóa và thử phục hồi. |
| Bàn giao | Cung cấp địa chỉ máy, tên miền, đầu mối kỹ thuật và quyền truy cập quản trị qua VPN hoặc kênh bảo mật của doanh nghiệp. Không ghi mật khẩu vào phiếu này. |

**Trước khi chốt cấu hình:** cho biết số người dự kiến thao tác cùng lúc vào cuối kỳ, dung lượng minh chứng trung bình và số năm cần lưu. Ví dụ, 1.000 hồ sơ × 5 tệp × 4 MB cần khoảng 20 GB mỗi kỳ, chưa tính báo cáo, dữ liệu hệ thống và bản sao lưu.

Đội triển khai sẽ cài ứng dụng, PostgreSQL, Redis và proxy HTTPS theo [cấu hình triển khai](../deploy/compose.yml), sau đó kiểm tra đăng nhập, lưu điểm, nộp hồ sơ và xuất báo cáo. [Kết quả thử tải hiện có](./kiem-thu-seminar.md) chưa xác nhận cấu hình tối thiểu hoặc khả năng phục vụ 1.000 người thao tác đồng thời. Cần thử lại trên máy được cấp trước khi nghiệm thu mức tải đó.
