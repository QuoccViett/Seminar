import { useState } from "react";
import { Alert, Button, Card, Checkbox, Form, Input, QRCode, Space, Typography } from "antd";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";
import { authService } from "../../services/authService";
import { SensitiveText } from "../../components/common/SensitiveField";
import OnboardingSteps from "../../components/auth/OnboardingSteps";
import { INPUT_LIMITS, otpOrRecoveryRules } from "../../services/inputValidation";
import styles from "./ChangePasswordPage.module.css";

const mfaPasswordRules = [
  { required: true, whitespace: true, message: "Vui lòng nhập mật khẩu hiện tại." },
  { max: INPUT_LIMITS.LOGIN_PASSWORD_MAX, message: "Mật khẩu không được quá 128 ký tự." },
];
import securityStyles from "./SecurityPage.module.css";

/** Seed và mã khôi phục chỉ ở bộ nhớ trang, không đưa vào Web Storage hoặc QR dịch vụ ngoài. */
export default function SecurityPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [setup, setSetup] = useState(null);
  const [codes, setCodes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  if (user?.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (user?.vneidLinkRequired) return <Navigate to="/vneid-link" replace />;
  if (user?.mfaAvailable === false) return <main className={styles.container}><Card className={`${styles.card} ${securityStyles.card}`}>
    <Typography.Title level={1} style={{fontSize:26}} className={securityStyles.title}>Xác thực hai bước</Typography.Title>
    <Alert type="info" showIcon title="Xác thực hai bước đang tạm tắt" description="Bạn có thể đăng nhập bằng tên đăng nhập và mật khẩu." />
    <Button onClick={() => navigate(user.role === "ADMIN" ? "/admin/dashboard" : "/unit/dashboard")}>Quay lại</Button>
  </Card></main>;

  const perform = async action => {
    setBusy(true);
    setError("");
    try { await action(); } catch (failure) { setError(failure.message || "Không thể cập nhật xác thực hai bước."); }
    finally { setBusy(false); }
  };
  const enabled = user?.mfaEnabled && !codes && !setup;
  return <main className={styles.container}><Card className={`${styles.card} ${securityStyles.card}`}>
    <Typography.Title level={1} style={{fontSize:26}} className={securityStyles.title}>Xác thực hai bước</Typography.Title>
    <OnboardingSteps user={user} currentStep="mfa" />
    {error && <Alert type="error" showIcon title={error} className={securityStyles.error} />}
    {codes ? <Space className={securityStyles.steps} orientation="vertical" style={{ width: "100%" }}>
      <Alert
        type="success"
        showIcon
        title="Đã bật xác thực hai bước"
        description={user?.vneidSubject
          ? "Lưu riêng các mã khôi phục dưới đây. Bạn đã hoàn tất đổi mật khẩu, liên kết VNeID và bật 2FA — từ lần đăng nhập sau chỉ cần bấm 'Đăng nhập bằng VNeID' và nhập mã 2FA, không cần nhập tên đăng nhập hay mật khẩu."
          : "Lưu riêng các mã dưới đây. Mỗi mã chỉ dùng một lần khi mất thiết bị xác thực; các mã chỉ hiển thị ở bước này."}
      />
      <pre role="region" tabIndex={0} aria-label="Mã khôi phục" className={securityStyles.recoveryCodes}>{codes.join("\n")}</pre>
      <Checkbox checked={saved} onChange={event => setSaved(event.target.checked)}>Tôi đã lưu mã khôi phục ở nơi an toàn</Checkbox>
      <Button
        type="primary"
        disabled={!saved}
        onClick={() => {
          const notice = user?.vneidSubject
            ? "Đã hoàn tất đổi mật khẩu, liên kết VNeID và bật 2FA. Từ bây giờ hãy bấm 'Đăng nhập bằng VNeID' và nhập mã 2FA."
            : undefined;
          setCodes(null);
          setSetup(null);
          logout(notice);
        }}
      >
        {user?.vneidSubject ? "Hoàn tất & đăng nhập bằng VNeID + 2FA" : "Đăng nhập lại"}
      </Button>
    </Space> : enabled ? <Space className={securityStyles.steps} orientation="vertical">
      <Alert type="success" title="Tài khoản đã bật xác thực hai bước" />
      <Typography.Paragraph>Giữ ứng dụng xác thực và các mã khôi phục ở nơi riêng tư. Chính sách quản trị có thể yêu cầu luôn bật tính năng này.</Typography.Paragraph>
      <Form name="mfa-replace" onFinish={values => perform(async () => setSetup(await authService.mfaReplace(values.password, values.otp)))} layout="vertical">
        <Form.Item name="password" label="Mật khẩu hiện tại" rules={mfaPasswordRules}><Input.Password autoComplete="current-password" maxLength={INPUT_LIMITS.LOGIN_PASSWORD_MAX} /></Form.Item>
        <Form.Item name="otp" label="Mã xác thực hoặc mã khôi phục" rules={otpOrRecoveryRules()}><Input autoComplete="one-time-code" maxLength={22} /></Form.Item>
        <Button htmlType="submit" type="primary" loading={busy}>Thiết lập thiết bị mới</Button>
      </Form>
      {!user?.mfaRequired && <Form name="mfa-disable" onFinish={values => perform(async () => { await authService.mfaDisable(values.password, values.otp); await logout(); })} layout="vertical">
        <Form.Item name="password" label="Mật khẩu hiện tại" rules={mfaPasswordRules}><Input.Password autoComplete="current-password" maxLength={INPUT_LIMITS.LOGIN_PASSWORD_MAX} /></Form.Item>
        <Form.Item name="otp" label="Mã xác thực hoặc mã khôi phục" rules={otpOrRecoveryRules()}><Input autoComplete="one-time-code" maxLength={22} /></Form.Item>
        <Button htmlType="submit" danger loading={busy}>Tắt xác thực hai bước</Button>
      </Form>}
      <Button onClick={() => navigate(user.role === "ADMIN" ? "/admin/dashboard" : "/unit/dashboard")}>Hủy</Button>
    </Space> : <Space className={securityStyles.steps} orientation="vertical" style={{ width: "100%" }}>
      <Alert type="info" showIcon title={user?.mfaEnrollmentRequired ? "Tài khoản này cần bật xác thực hai bước để tiếp tục" : "Thêm lớp bảo vệ cho tài khoản"} description="Dùng ứng dụng xác thực hỗ trợ mã thay đổi mỗi 30 giây. Không chia sẻ mã QR hoặc khóa thiết lập với người khác." />
      {!setup ? <Form name="mfa-setup" layout="vertical" onFinish={values => perform(async () => setSetup(await authService.mfaSetup(values.password)))}>
        <Form.Item name="password" label="Xác nhận mật khẩu hiện tại" rules={mfaPasswordRules}><Input.Password autoComplete="current-password" maxLength={INPUT_LIMITS.LOGIN_PASSWORD_MAX} /></Form.Item>
        <Button htmlType="submit" type="primary" loading={busy}>Thiết lập xác thực hai bước</Button>
      </Form> : <>
        <div className={securityStyles.qrCode} role="img" aria-label="Mã QR thiết lập xác thực hai bước"><QRCode aria-hidden="true" value={setup.otpauthUrl} size={200} type="svg" /></div>
        <Typography.Paragraph>Quét mã bằng ứng dụng xác thực hoặc nhập khóa thiết lập:</Typography.Paragraph>
        <SensitiveText value={setup.secret} label="khóa thiết lập" code />
        <Form name="mfa-enable" layout="vertical" onFinish={values => perform(async () => { const result = await authService.mfaEnable(values.otp); setSetup(null); setCodes(result.recoveryCodes); })}>
          <Form.Item name="otp" label="Mã sáu chữ số trong ứng dụng" rules={[{ required: true }, { pattern: /^\d{6}$/, message: "Nhập đúng sáu chữ số." }]}><Input autoComplete="one-time-code" inputMode="numeric" maxLength={6} /></Form.Item>
          <Button htmlType="submit" type="primary" loading={busy}>Xác nhận bật</Button>
        </Form>
      </>}
      {setup ? <Button disabled={busy} onClick={() => { setSetup(null); setError(""); }}>Hủy</Button>
        : !user?.mfaEnrollmentRequired && <Button onClick={() => navigate(user.role === "ADMIN" ? "/admin/dashboard" : "/unit/dashboard")}>Hủy</Button>}
      <Button onClick={logout}>Đăng xuất</Button>
    </Space>}
  </Card></main>;
}
