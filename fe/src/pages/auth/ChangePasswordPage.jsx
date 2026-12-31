import { useRef, useState } from "react";
import { Form, Input, Button, Card, Typography, message } from "antd";
import { LockOutlined } from "@ant-design/icons";
import { useAuth } from "../../contexts/AuthContext";
import { useNavigate } from "react-router-dom";
import OnboardingSteps from "../../components/auth/OnboardingSteps";
import styles from "./ChangePasswordPage.module.css";

const { Title } = Typography;

/** Biểu mẫu đổi mật khẩu cho tài khoản hiện tại, hỗ trợ cả bắt buộc lần đầu và đổi chủ động
 * Chính sách chi tiết do backend kiểm, FE chỉ kiểm sơ bộ độ dài và xác nhận để hỗ trợ nhập liệu
 */
export default function ChangePasswordPage() {
  const { changePassword, user } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);
  const [form] = Form.useForm();

  /** Gửi mật khẩu tới backend sau khi kiểm tra xác nhận, rồi điều hướng theo vai trò đã đăng nhập
   * Mọi lỗi từ backend được hiển thị bằng tiếng Việt và trạng thái tải luôn được kết thúc
   */
  const onFinish = async (values) => {
    if (values.newPassword !== values.confirmPassword) {
      return message.error("Mật khẩu xác nhận không khớp!");
    }
    
    if (submitting.current) return;
    submitting.current = true; setLoading(true);
    try {
      const updated = await changePassword(values.currentPassword, values.newPassword);
      message.success("Đổi mật khẩu thành công!");
      const nextRoute = updated?.vneidLinkRequired
        ? "/vneid-link"
        : updated?.mfaEnrollmentRequired
          ? "/security"
          : (updated?.role ?? user.role) === "ADMIN" ? "/admin/dashboard" : "/unit/dashboard";
      navigate(nextRoute, { replace: true });
    } catch (error) {
      // Gắn lỗi vào đúng trường nếu backend trả chi tiết, đồng thời giữ thông báo tổng quát
      if (Array.isArray(error.fieldErrors)) {
        form.setFields(error.fieldErrors.map((item) => ({ name: item.field, errors: item.messages ?? [] })));
      }
      message.error(error.message || "Đổi mật khẩu thất bại");
    } finally {
      submitting.current = false; setLoading(false);
    }
  };

  return (
    <main className={styles.container}>
      <Card className={styles.card}>
        <div className={styles.header}>
          <Title level={1} style={{fontSize:26}}>Đổi Mật Khẩu</Title>
          <OnboardingSteps user={user} currentStep="password" />
          <p className={styles.subtitle}>{user.mustChangePassword ? "Bạn cần đổi mật khẩu trước khi tiếp tục kích hoạt tài khoản" : "Đổi mật khẩu cho tài khoản đang đăng nhập"}</p>
          <p>Mật khẩu mới có ít nhất 8 ký tự, gồm chữ và số, khác tên đăng nhập và mật khẩu cũ, không dùng mật khẩu phổ biến hoặc 123456</p>
        </div>

        <Form layout="vertical" form={form} name="change-password" onFinish={onFinish} size="large">
          <Form.Item label="Mật khẩu hiện tại" name="currentPassword" rules={[{ required: true, message: "Vui lòng nhập mật khẩu hiện tại!" }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="current-password" placeholder="Mật khẩu hiện tại" />
          </Form.Item>

          <Form.Item label="Mật khẩu mới" name="newPassword" rules={[{ required: true, message: "Vui lòng nhập mật khẩu mới!" }, { validator: (_, value) => !value || [...value].length >= 8 ? Promise.resolve() : Promise.reject(new Error("Mật khẩu mới phải có ít nhất 8 ký tự.")) }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="new-password" placeholder="Mật khẩu mới" />
          </Form.Item>

          <Form.Item label="Xác nhận mật khẩu mới" name="confirmPassword" rules={[{ required: true, message: "Vui lòng xác nhận mật khẩu mới!" }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="new-password" placeholder="Xác nhận mật khẩu mới" />
          </Form.Item>

          <Form.Item>
            <Button type="primary" htmlType="submit" className={styles.submitBtn} loading={loading}>
              Xác nhận đổi
            </Button>
          </Form.Item>
        </Form>
      </Card>
    </main>
  );
}
