import { useCallback, useEffect, useRef, useState } from "react";
import { Form, Input, Button, Card, Typography, Alert, Divider, Modal, Radio, Space, Tag } from "antd";
import { UserOutlined, LockOutlined, SafetyCertificateOutlined, IdcardOutlined } from "@ant-design/icons";
import { useAuth } from "../../contexts/AuthContext";
import { authService } from "../../services/authService";
import { useNavigate, useLocation, Navigate } from "react-router-dom";
import styles from "./LoginPage.module.css";
import { applyFormError } from "../../services/formErrors";
import { SensitiveText } from "../../components/common/SensitiveField";
import {
  INPUT_LIMITS,
  loginPasswordRules,
  otpOrRecoveryRules,
  usernameRules,
} from "../../services/inputValidation";

const { Title } = Typography;

/** Mật khẩu chỉ gửi ở bước đầu; bước thứ hai giữ quyền xác thực hẹp trong bộ nhớ trang. */
export default function LoginPage() {
  const { login, loginWithVneid, verifyLoginMfa, user, sessionMessage } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [loading, setLoading] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [slowLogin, setSlowLogin] = useState(false);
  const submitting = useRef(false);
  const [challenge, setChallenge] = useState(null);
  const [otpError, setOtpError] = useState("");
  const [vneidConfig, setVneidConfig] = useState(null);
  const [vneidLoadError, setVneidLoadError] = useState("");
  const [vneidOpen, setVneidOpen] = useState(false);
  const [vneidSubject, setVneidSubject] = useState(null);
  const [vneidError, setVneidError] = useState("");
  const [form] = Form.useForm();
  const [otpForm] = Form.useForm();

  const loadVneidConfig = useCallback(async () => {
    try {
      const cfg = await authService.getVneidConfig?.();
      setVneidLoadError("");
      if (!cfg?.enabled) {
        setVneidConfig(null);
        return;
      }
      setVneidConfig(cfg);
      const firstActive = cfg.demoAccounts?.find((item) => item.linkedReady) ?? cfg.demoAccounts?.find((item) => item.linked && item.linkedActive) ?? cfg.demoAccounts?.[0];
      if (firstActive) setVneidSubject((current) => current ?? firstActive.subject);
    } catch {
      setVneidLoadError("Không tải được danh sách VNeID hoặc trạng thái liên kết tài khoản. Hãy kiểm tra máy chủ/cơ sở dữ liệu đã cập nhật migration mới nhất, rồi thử lại.");
    }
  }, []);

  useEffect(() => { void loadVneidConfig(); }, [loadVneidConfig]);

  useEffect(() => {
    if (!loading || challenge) return;
    const timer = setTimeout(() => setSlowLogin(true), 5000);
    return () => clearTimeout(timer);
  }, [loading, challenge]);

  /** Giữ cả query của direct URL sau đăng nhập, bỏ đường dẫn thuộc vai trò khác */
  const destination = (identity) => {
    if (identity.mustChangePassword) return "/change-password";
    if (identity.vneidLinkRequired) return "/vneid-link";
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

  const openVneidModal = () => {
    setVneidError("");
    setVneidOpen(true);
    void loadVneidConfig();
  };

  const submitVneidLogin = async () => {
    if (submitting.current || !vneidSubject) return;
    submitting.current = true;
    setVneidError("");
    setLoginError("");
    setLoading(true);
    try {
      const selected = vneidConfig?.demoAccounts?.find((item) => item.subject === vneidSubject);
      const result = await loginWithVneid(vneidSubject, { force: false });
      setVneidOpen(false);
      if (result.mfaRequired) {
        setOtpError("");
        setChallenge({ token: result.challengeToken, username: selected?.fullName || selected?.linkedUsername || "VNeID", viaVneid: true });
      } else {
        navigate(destination(result), { replace: true });
      }
    } catch (error) {
      setVneidError(error?.message || "Không thể đăng nhập bằng VNeID.");
    } finally {
      setSlowLogin(false);
      setLoading(false);
      submitting.current = false;
    }
  };

  const handleAutofillRepaint = (event) => {
    if (!event.animationName?.includes("onAutoFillStart")) return;
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    // Buộc Chromium vẽ lại văn bản autofill đúng cỡ chữ ngay lập tức mà không cần chờ người dùng click.
    target.style.fontSize = "18px";
    target.style.lineHeight = "26px";
    const previousZoom = target.style.zoom;
    target.style.zoom = "1.0001";
    window.requestAnimationFrame(() => {
      target.style.zoom = previousZoom;
    });
  };

  return (
    <main className={styles.container}>
      <Card className={`${styles.card} login-card`}>
        <div className={styles.header}>
          {challenge && <SafetyCertificateOutlined className={styles.securityIcon} />}
          <Title level={1} style={{fontSize:26}}>{challenge ? "Xác thực hai bước" : "Đăng Nhập Hệ Thống"}</Title>
          {challenge && <Typography.Paragraph>
            {challenge.viaVneid
              ? <>Đã xác minh VNeID cho <strong>{challenge.username}</strong>. Nhập mã từ ứng dụng xác thực hai bước hoặc mã khôi phục để hoàn tất đăng nhập.</>
              : <>Nhập mã từ ứng dụng xác thực hoặc mã khôi phục để đăng nhập tài khoản <strong>{challenge.username}</strong>.</>}
          </Typography.Paragraph>}
        </div>

        {/* Thông báo trong Auth sống qua điều hướng guard, location chỉ bổ sung lời nhắc từ trang trước */}
        {!challenge && !loading && !loginError && (sessionMessage || location.state?.message) && (() => {
          const noticeText = sessionMessage || location.state.message;
          const noticeType = noticeText.startsWith("Đã hoàn tất") ? "success" : "warning";
          return <Alert title={noticeText} type={noticeType} showIcon className={styles.alert} />;
        })()}
        {slowLogin && <div role="status" className={styles.alert}>Máy chủ phản hồi chậm. Vui lòng chờ, bạn không cần bấm đăng nhập lại.</div>}
        {loginError && <Alert title={loginError} type="error" showIcon className={styles.alert} />}
        {vneidLoadError && (
          <Alert
            title={vneidLoadError}
            type="error"
            showIcon
            className={styles.alert}
            action={<Button size="small" onClick={() => void loadVneidConfig()}>Thử lại</Button>}
          />
        )}

        {challenge ? <>
          {otpError && <Alert title={otpError} type="error" showIcon className={styles.alert} />}
          <Form form={otpForm} name="login-mfa" onFinish={verifyCode} size="large" layout="vertical">
            <Form.Item name="otp" label="Mã xác thực hoặc mã khôi phục" rules={otpOrRecoveryRules("Nhập mã từ ứng dụng xác thực hoặc mã khôi phục.")}>
              <Input placeholder="Mã 6 chữ số hoặc mã khôi phục" autoComplete="one-time-code" maxLength={22} autoFocus />
            </Form.Item>
            <Form.Item><Button type="primary" htmlType="submit" className={styles.submitBtn} loading={loading}>Xác thực</Button></Form.Item>
            <Button block onClick={cancelVerification} disabled={loading}>Hủy</Button>
          </Form>
        </> : <Form form={form} name="login" onFinish={onFinish} onValuesChange={() => setLoginError("")} size="large" layout="vertical">
          <Form.Item name="username" label="Tên đăng nhập" rules={usernameRules("Vui lòng nhập tên đăng nhập!")}>
            <Input prefix={<UserOutlined />} placeholder="Tên đăng nhập" autoComplete="username" maxLength={INPUT_LIMITS.USERNAME_MAX} onAnimationStart={handleAutofillRepaint} />
          </Form.Item>

          <Form.Item name="password" label="Mật khẩu" rules={loginPasswordRules()}>
            <Input.Password prefix={<LockOutlined />} placeholder="Mật khẩu" autoComplete="current-password" maxLength={INPUT_LIMITS.LOGIN_PASSWORD_MAX} onAnimationStart={handleAutofillRepaint} />
          </Form.Item>

          <Form.Item style={{ marginBottom: 0 }}>
            <Button type="primary" htmlType="submit" className={styles.submitBtn} loading={loading}>
              Đăng nhập
            </Button>
          </Form.Item>
          {vneidConfig?.enabled && (
            <>
              <Divider plain style={{ marginBlock: 16 }}>Hoặc</Divider>
              <Button block icon={<IdcardOutlined />} disabled={loading} onClick={openVneidModal}>
                Đăng nhập bằng VNeID (Mô phỏng)
              </Button>
            </>
          )}
        </Form>}
      </Card>
      <Modal
        open={vneidOpen}
        title="Đăng nhập bằng định danh điện tử VNeID (Mô phỏng)"
        width={640}
        okText="Xác nhận đăng nhập VNeID"
        cancelText="Hủy"
        confirmLoading={loading}
        okButtonProps={{ disabled: !vneidSubject }}
        onOk={submitVneidLogin}
        onCancel={() => { if (!loading) setVneidOpen(false); }}
      >
        <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
          <Alert
            type="info"
            showIcon
            title="Cổng VNeID mô phỏng (10 tài khoản công dân mẫu mức 2)"
            description="Lần đăng nhập đầu tiên, hãy dùng tên đăng nhập và mật khẩu đã cấp qua email để đổi mật khẩu, liên kết VNeID cá nhân và bật xác thực 2 bước. Từ lần đăng nhập thứ 2 trở đi, chọn VNeID cá nhân tại đây và nhập mã 2FA (không cần mật khẩu)."
          />
          {vneidError && <Alert type="error" showIcon title={vneidError} />}
          <Radio.Group
            style={{ width: "100%" }}
            value={vneidSubject}
            onChange={(event) => { setVneidSubject(event.target.value); setVneidError(""); }}
          >
            <Space orientation="vertical" size={8} style={{ width: "100%", maxHeight: 360, overflowY: "auto", paddingRight: 4 }}>
              {(vneidConfig?.demoAccounts ?? []).map((item) => (
                <div
                  key={item.subject}
                  style={{
                    border: vneidSubject === item.subject ? "1px solid var(--app-primary)" : "1px solid var(--app-border)",
                    background: vneidSubject === item.subject ? "var(--app-section)" : "var(--app-surface)",
                    borderRadius: 8,
                    padding: "10px 12px",
                  }}
                >
                  <Radio value={item.subject} style={{ width: "100%" }}>
                    <Space orientation="vertical" size={2}>
                      <Space wrap size={6}>
                        <strong>{item.fullName}</strong>
                        <Tag color="blue">Mức {item.level}</Tag>
                        {item.linked ? (
                          !item.linkedActive ? (
                            <Tag color="red">Tài khoản đang khóa</Tag>
                          ) : item.linkedMustOnboard ? (
                            <Tag color="orange">Cần hoàn tất đăng nhập lần đầu</Tag>
                          ) : (
                            <Tag color="green">
                              Sẵn sàng · {item.linkedRole === "ADMIN" ? "Quản trị viên" : item.linkedUnitName || "Đơn vị"}
                            </Tag>
                          )
                        ) : (
                          <Tag>Chưa liên kết</Tag>
                        )}
                      </Space>
                      <Space wrap size={8}>
                        <span>CCCD: <SensitiveText value={item.citizenId} label={`CCCD ${item.fullName}`} /></span>
                        <Typography.Text type="secondary">Ngày sinh: {item.dateOfBirth}</Typography.Text>
                      </Space>
                    </Space>
                  </Radio>
                </div>
              ))}
            </Space>
          </Radio.Group>
        </Space>
      </Modal>
    </main>
  );
}
