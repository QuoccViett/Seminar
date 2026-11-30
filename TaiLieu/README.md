# Tài liệu bàn giao demo Seminar

Cập nhật ngày 30/11/2026. Bộ tài liệu này mô tả cấu hình demo miễn phí và mã nguồn hiện tại, phục vụ báo cáo học phần.

- [Kiến trúc và triển khai](./DEPLOY_VERCEL_RENDER.md): chạy local bằng Docker; frontend Vercel, backend Render Free tự chạy BullMQ.
- [Bảo mật đang áp dụng](./SECURITY_REMEDIATION.md): cơ chế, vị trí mã nguồn và phạm vi sử dụng để trích dẫn trong báo cáo.
- [Kết quả kiểm tra bàn giao](./BAN_GIAO_2026-11-30.md): kết quả kiểm thực tế và các giới hạn còn lại.

Redis và PostgreSQL là tiến trình hạ tầng. Module/service NestJS kết nối tới chúng; consumer BullMQ chạy trong cùng ứng dụng HTTP. Chạy local bằng Docker không cần tạo dịch vụ worker trên cloud. Cấu hình demo không sử dụng RabbitMQ, Meilisearch hoặc dịch vụ quét virus bên ngoài.

Thư mục `E:/Seminar/TaiLieu` trên máy chủ dự án được đồng bộ các tài liệu bàn giao này. Các kết quả VC/Phase cũ trong thư mục đó là lịch sử kiểm thử, không thay thế phạm vi và trạng thái release được ghi ở đây.
