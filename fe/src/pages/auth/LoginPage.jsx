import { useState } from "react";
import { Form, Input, Button, Card, Typography, message, Alert, Modal } from "antd";
import { UserOutlined, LockOutlined, SafetyCertificateOutlined } from "@ant-design/icons";
import { useAuth } from "../../contexts/AuthContext";
import { authService } from "../../services/authService";
import { useNavigate, useLocation, Navigate } from "react-router-dom";
import styles from "./LoginPage.module.css"; 
import { applyFormError } from "../../services/formErrors";

const { Title } = Typography;

/** Mật khẩu chỉ gửi ở bước đầu; bước thứ hai giữ quyền xác thực hẹp trong bộ nhớ trang. */
export default function LoginPage() {
  const { login, verifyLoginMfa, user, sessionMessage } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [loading, setLoading] = useState(false);
  const [challenge, setChallenge] = useState(null);
  const [otpError, setOtpError] = useState("");
  const [form] = Form.useForm();
  const [otpForm] = Form.useForm();

  /** Giữ cả query của direct URL sau đăng nhập, bỏ đường dẫn thuộc vai trò khác */
  const destination = (identity) => {
    if (identity.mustChangePassword) return "/change-password";
    if (identity.mfaEnrollmentRequired) return "/security";
    const prefix = identity.role === "ADMIN" ? "/admin/" : "/unit/";
    const from = location.state?.from;
    return from?.pathname?.startsWith(prefix) ? `${from.pathname}${from.search ?? ""}` : identity.role === "ADMIN" ? "/admin/dashboard" : "/unit/dashboard";
  };

  if (user) {
    return <Navigate to={destination(user)} replace />;
  }

  const confirmSession = (retry) => Modal.confirm({
    title: "Tài khoản của bạn vẫn còn phiên đăng nhập trước đó. Nếu tiếp tục, phiên trước sẽ kết thúc. Bạn có muốn tiếp tục không?",
    okText: "Đồng ý", cancelText: "Hủy", onOk: retry,
  });

  const onFinish = async (values, force = false) => {
    setLoading(true);
    try {
      const result = await login(values.username, values.password, { force });
      if (result.mfaRequired) {
        form.resetFields(["password"]);
        setOtpError("");
        setChallenge({ token: result.challengeToken, username: values.username });
      } else navigate(destination(result), { replace: true });
    } catch (error) {
      if (error.status === 409 && error.code === "SESSION_ACTIVE_ELSEWHERE") confirmSession(() => onFinish(values, true));
      else message.error(applyFormError(form, error, "Đăng nhập thất bại"));
    } finally {
      setLoading(false);
    }
  };

  const verifyCode = async (values, force = false) => {
    setLoading(true);
    setOtpError("");
    try {
      const identity = await verifyLoginMfa(challenge.token, values.otp.trim(), { force });
      navigate(destination(identity), { replace: true });
    } catch (error) {
      if (error.status === 409 && error.code === "SESSION_ACTIVE_ELSEWHERE") confirmSession(() => verifyCode(values, true));
      else {
        const text = applyFormError(otpForm, error, "Không thể xác thực. Vui lòng thử lại.");
        setOtpError(text);
        if (error.code === "MFA_INVALID") otpForm.setFields([{ name: "otp", errors: [text] }]);
      }
    } finally { setLoading(false); }
  };

  const cancelVerification = () => {
    authService.cancelLoginMfa(challenge.token).catch(() => {});
    setChallenge(null);
    setOtpError("");
    otpForm.resetFields();
  };

  return (
    <div className={styles.container}>
      <Card className={styles.card}>
        <div className={styles.header}>
          {challenge && <SafetyCertificateOutlined className={styles.securityIcon} />}
          <Title level={3}>{challenge ? "Xác thực hai bước" : "Đăng Nhập Hệ Thống"}</Title>
          {challenge && <Typography.Paragraph>Nhập mã từ ứng dụng xác thực hoặc mã khôi phục để đăng nhập tài khoản <strong>{challenge.username}</strong>.</Typography.Paragraph>}
        </div>

        {/* Thông báo trong Auth sống qua điều hướng guard, location chỉ bổ sung lời nhắc từ trang trước */}
        {!challenge && (sessionMessage || location.state?.message) && (
          <Alert title={sessionMessage || location.state.message} type="warning" showIcon className={styles.alert} />
        )}

        {challenge ? <>
          {otpError && <Alert title={otpError} type="error" showIcon className={styles.alert} />}
          <Form form={otpForm} name="login-mfa" onFinish={verifyCode} size="large" layout="vertical">
            <Form.Item name="otp" label="Mã xác thực hoặc mã khôi phục" rules={[{ required: true, message: "Nhập mã từ ứng dụng xác thực hoặc mã khôi phục." }]}>
              <Input placeholder="Mã 6 chữ số hoặc mã khôi phục" autoComplete="one-time-code" maxLength={22} autoFocus />
            </Form.Item>
            <Form.Item><Button type="primary" htmlType="submit" className={styles.submitBtn} loading={loading}>Xác thực</Button></Form.Item>
            <Button block onClick={cancelVerification} disabled={loading}>Hủy</Button>
          </Form>
        </> : <Form form={form} name="login" onFinish={onFinish} size="large" layout="vertical">
          <Form.Item name="username" label="Tên đăng nhập" rules={[{ required: true, message: "Vui lòng nhập tên đăng nhập!" }]}>
            <Input prefix={<UserOutlined />} placeholder="Tên đăng nhập" autoComplete="username" />
          </Form.Item>

          <Form.Item name="password" label="Mật khẩu" rules={[{ required: true, message: "Vui lòng nhập mật khẩu!" }]}>
            <Input.Password prefix={<LockOutlined />} placeholder="Mật khẩu" autoComplete="current-password" />
          </Form.Item>

          <Form.Item>
            <Button type="primary" htmlType="submit" className={styles.submitBtn} loading={loading}>
              Đăng nhập
            </Button>
          </Form.Item>
        </Form>}
      </Card>
    </div>
  );
}
