import { Modal } from "antd";

export default function UsageRequirements({ open, onClose }) {
  return (
    <Modal
      title="Cấu hình sử dụng"
      open={open}
      onCancel={onClose}
      onOk={onClose}
      okText="Đóng"
      cancelButtonProps={{ style: { display: "none" } }}
    >
      <p>
        <strong>Mức dự kiến cho máy truy cập</strong> (chưa xác nhận là mức tối thiểu): CPU 2 nhân, RAM 4 GB, màn hình 1366 × 768.
      </p>
      <p>
        Dùng Chrome hoặc Edge, bật JavaScript và cookie cho trang này. Cần kết nối mạng ổn định để lưu điểm, nộp hồ sơ và tải minh
        chứng.
      </p>
      <p>
        Đã kiểm tra bố cục bằng Chromium ở 1366 × 768. Kết quả này không xác nhận hiệu năng trên máy 4 GB. Hệ thống không chặn
        thiết bị khác.
      </p>
    </Modal>
  );
}
