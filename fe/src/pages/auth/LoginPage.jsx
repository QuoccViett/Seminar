import { useEffect, useRef, useState } from "react";
import { Form, Input, Button, Card, Typography, Alert } from "antd";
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
  const [loginError, setLoginError] = useState("");
  const [slowLogin, setSlowLogin] = useState(false);
  const submitting = useRef(false);
  const [challenge, setChallenge] = useState(null);
  const [otpError, setOtpError] = useState("");
  const [form] = Form.useForm();
  const [otpForm] = Form.useForm();

  useEffect(() => {
    if (!loading || challenge) return;
    const timer = setTimeout(() => setSlowLogin(true), 5000);
    return () => clearTimeout(timer);
  }, [loading, challenge]);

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

  const onFinish = async (values) => {
    if (submitting.current) return;
    submitting.current = true;
    setLoginError("");
    setLoading(true);
    try {
      const result = await login(values.username, values.password, { force: false });
      if (result.mfaRequired) {
        form.resetFields(["password"]);
        setOtpError("");
        setChallenge({ token: result.challengeToken, username: values.username });
      } else navigate(destination(result), { replace: true });
    } catch (error) {
      setLoginError(applyFormError(form, error, "Đăng nhập thất bại"));
    } finally {
      setSlowLogin(false);
      setLoading(false);
      submitting.current = false;
    }
  };

  const verifyCode = async (values) => {
    if (submitting.current) return;
    submitting.current = true;
    setLoading(true);
    setOtpError("");
    try {
      const identity = await verifyLoginMfa(challenge.token, values.otp.trim(), { force: false });
      navigate(destination(identity), { replace: true });
    } catch (error) {
      const text = applyFormError(otpForm, error, "Không thể xác thực. Vui lòng thử lại.");
      setOtpError(text);
      if (error.code === "MFA_INVALID") otpForm.setFields([{ name: "otp", errors: [text] }]);
    } finally { setLoading(false); submitting.current = false; }
  };

  const cancelVerification = () => {
    authService.cancelLoginMfa(challenge.token).catch(() => {});
    setChallenge(null);
    setOtpError("");
    otpForm.resetFields();
  };

  return (
    <main className={styles.container}>
      <Card className={styles.card}>
        <div className={styles.header}>
          {challenge && <SafetyCertificateOutlined className={styles.securityIcon} />}
          <Title level={1} style={{fontSize:26}}>{challenge ? "Xác thực hai bước" : "Đăng Nhập Hệ Thống"}</Title>
          {challenge && <Typography.Paragraph>Nhập mã từ ứng dụng xác thực hoặc mã khôi phục để đăng nhập tài khoản <strong>{challenge.username}</strong>.</Typography.Paragraph>}
        </div>

        {/* Thông báo trong Auth sống qua điều hướng guard, location chỉ bổ sung lời nhắc từ trang trước */}
        {!challenge && !loading && !loginError && (sessionMessage || location.state?.message) && (
          <Alert title={sessionMessage || location.state.message} type="warning" showIcon className={styles.alert} />
        )}
        {slowLogin && <div role="status" className={styles.alert}>Máy chủ phản hồi chậm. Vui lòng chờ, bạn không cần bấm đăng nhập lại.</div>}
        {loginError && <Alert title={loginError} type="error" showIcon className={styles.alert} />}

        {challenge ? <>
          {otpError && <Alert title={otpError} type="error" showIcon className={styles.alert} />}
          <Form form={otpForm} name="login-mfa" onFinish={verifyCode} size="large" layout="vertical">
            <Form.Item name="otp" label="Mã xác thực hoặc mã khôi phục" rules={[{ required: true, message: "Nhập mã từ ứng dụng xác thực hoặc mã khôi phục." }]}>
              <Input placeholder="Mã 6 chữ số hoặc mã khôi phục" autoComplete="one-time-code" maxLength={22} autoFocus />
            </Form.Item>
            <Form.Item><Button type="primary" htmlType="submit" className={styles.submitBtn} loading={loading}>Xác thực</Button></Form.Item>
            <Button block onClick={cancelVerification} disabled={loading}>Hủy</Button>
          </Form>
        </> : <Form form={form} name="login" onFinish={onFinish} onValuesChange={() => setLoginError("")} size="large" layout="vertical">
          <Form.Item name="username" label="Tên đăng nhập" rules={[{ required: true, message: "Vui lòng nhập tên đăng nhập!" }]}>
            <Input prefix={<UserOutlined />} placeholder="Tên đăng nhập" autoComplete="username" />
          </Form.Item>

          <Form.Item name="password" label="Mật khẩu" rules={[{ required: true, message: "Vui lòng nhập mật khẩu!" }]}>
            <Input.Password prefix={<LockOutlined />} placeholder="Mật khẩu" autoComplete="current-password" />
          </Form.Item>

          <Form.Item style={{ marginBottom: 0 }}>
            <Button type="primary" htmlType="submit" className={styles.submitBtn} loading={loading}>
              Đăng nhập
            </Button>
          </Form.Item>
        </Form>}
      </Card>
    </main>
  );
}
