import { useRef, useState } from "react";
import { Form, Input, Button, Card, Typography, message } from "antd";
import { LockOutlined } from "@ant-design/icons";
import { useAuth } from "../../contexts/AuthContext";
import { useNavigate } from "react-router-dom";
import OnboardingSteps from "../../components/auth/OnboardingSteps";
import { INPUT_LIMITS, PASSWORD_POLICY_DESCRIPTION, validateStrongPassword } from "../../services/inputValidation";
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
          <p>{PASSWORD_POLICY_DESCRIPTION}</p>
        </div>

        <Form layout="vertical" form={form} name="change-password" onFinish={onFinish} size="large">
          <Form.Item label="Mật khẩu hiện tại" name="currentPassword" rules={[{ required: true, whitespace: true, message: "Vui lòng nhập mật khẩu hiện tại!" }, { max: INPUT_LIMITS.LOGIN_PASSWORD_MAX, message: "Mật khẩu hiện tại không được quá 128 ký tự." }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="current-password" maxLength={INPUT_LIMITS.LOGIN_PASSWORD_MAX} placeholder="Mật khẩu hiện tại" />
          </Form.Item>

          <Form.Item
            label="Mật khẩu mới"
            name="newPassword"
            dependencies={["currentPassword"]}
            rules={[
              { required: true, whitespace: true, message: "Vui lòng nhập mật khẩu mới!" },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value) return Promise.resolve();
                  const strengthError = validateStrongPassword(value, user?.username);
                  if (strengthError) return Promise.reject(new Error(strengthError));
                  if (value === getFieldValue("currentPassword")) {
                    return Promise.reject(new Error("Mật khẩu mới không được trùng mật khẩu hiện tại."));
                  }
                  return Promise.resolve();
                },
              }),
            ]}
          >
            <Input.Password prefix={<LockOutlined />} autoComplete="new-password" maxLength={INPUT_LIMITS.NEW_PASSWORD_MAX_BYTES} placeholder="Mật khẩu mới" />
          </Form.Item>

          <Form.Item
            label="Xác nhận mật khẩu mới"
            name="confirmPassword"
            dependencies={["newPassword"]}
            rules={[
              { required: true, whitespace: true, message: "Vui lòng xác nhận mật khẩu mới!" },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || value === getFieldValue("newPassword")) return Promise.resolve();
                  return Promise.reject(new Error("Mật khẩu xác nhận không khớp!"));
                },
              }),
            ]}
          >
            <Input.Password prefix={<LockOutlined />} autoComplete="new-password" maxLength={INPUT_LIMITS.NEW_PASSWORD_MAX_BYTES} placeholder="Xác nhận mật khẩu mới" />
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
