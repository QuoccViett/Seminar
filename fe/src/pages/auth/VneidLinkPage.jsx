import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Card, Descriptions, Radio, Space, Spin, Tag, Typography, message } from "antd";
import { IdcardOutlined } from "@ant-design/icons";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";
import { authService } from "../../services/authService";
import { userService } from "../../services/userService";
import { SensitiveText } from "../../components/common/SensitiveField";
import OnboardingSteps from "../../components/auth/OnboardingSteps";
import styles from "./ChangePasswordPage.module.css";
import securityStyles from "./SecurityPage.module.css";

/** Bước liên kết định danh điện tử VNeID cá nhân (mô phỏng 10 hồ sơ mức 2).
 * Trong lần đăng nhập đầu tiên, người dùng đổi mật khẩu -> liên kết VNeID -> bật 2FA,
 * để từ lần đăng nhập thứ 2 trở đi có thể đăng nhập trực tiếp bằng VNeID + mã 2FA.
 */
export default function VneidLinkPage() {
  const { user, logout, refreshUser, updateUser } = useAuth();
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const cfg = await authService.getVneidConfig?.();
      const list = cfg?.enabled ? (cfg.demoAccounts ?? []) : [];
      setAccounts(list);
      const firstAvailable = list.find((item) => !item.linked);
      setSelected((current) => {
        if (current && list.some((item) => item.subject === current && !item.linked)) return current;
        return firstAvailable?.subject ?? null;
      });
    } catch (failure) {
      setError(failure?.message || "Không thể tải danh sách hồ sơ VNeID mô phỏng.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadConfig(); }, [loadConfig]);

  if (user?.mustChangePassword) return <Navigate to="/change-password" replace />;

  const nextRoute = (identity) => {
    if (identity?.mfaEnrollmentRequired) return "/security";
    return identity?.role === "ADMIN" ? "/admin/dashboard" : "/unit/dashboard";
  };

  if (user?.vneidAvailable === false) {
    return (
      <main className={styles.container}>
        <Card className={`${styles.card} ${securityStyles.card}`}>
          <Typography.Title level={1} style={{ fontSize: 26 }} className={securityStyles.title}>Liên kết định danh VNeID</Typography.Title>
          <Alert type="info" showIcon title="Cổng VNeID mô phỏng hiện đang tắt" description="Bạn có thể tiếp tục sử dụng hệ thống bằng tên đăng nhập, mật khẩu và xác thực hai bước." />
          <Button style={{ marginTop: 16 }} onClick={() => navigate(nextRoute(user), { replace: true })}>Tiếp tục</Button>
        </Card>
      </main>
    );
  }

  const availableAccounts = accounts.filter((item) => !item.linked);

  const handleLink = async () => {
    if (!selected || saving || !user?.id) return;
    setSaving(true);
    setError("");
    try {
      const updated = await userService.linkVneid(user.id, selected);
      let fresh = null;
      if (refreshUser) {
        try { fresh = await refreshUser(); } catch { /* dùng dữ liệu vừa cập nhật bên dưới */ }
      }
      const nextIdentity = fresh ?? {
        ...user,
        vneidSubject: updated?.vneidSubject ?? selected,
        vneidCitizenId: updated?.vneidCitizenId ?? null,
        vneidFullName: updated?.vneidFullName ?? null,
        vneidLevel: updated?.vneidLevel ?? 2,
        vneidLinkedAt: updated?.vneidLinkedAt ?? new Date().toISOString(),
        vneidLinked: true,
        vneidLinkRequired: false,
      };
      if (!fresh && updateUser) updateUser(nextIdentity);
      message.success("Đã liên kết định danh VNeID cá nhân thành công!");
      navigate(nextRoute(nextIdentity), { replace: true });
    } catch (failure) {
      setError(failure?.message || "Không thể liên kết định danh VNeID. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className={styles.container}>
      <Card className={`${styles.card} ${securityStyles.card}`} style={{ width: 620 }}>
        <Typography.Title level={1} style={{ fontSize: 26 }} className={securityStyles.title}>
          <IdcardOutlined style={{ marginRight: 8 }} />
          Liên kết định danh VNeID
        </Typography.Title>
        <OnboardingSteps user={user} currentStep="vneid" />
        {error && <Alert type="error" showIcon title={error} className={securityStyles.error} action={<Button size="small" onClick={() => void loadConfig()}>Thử lại</Button>} />}

        {user?.vneidSubject ? (
          <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
            <Alert
              type="success"
              showIcon
              title="Tài khoản đã liên kết định danh VNeID cá nhân"
              description={user.mfaEnrollmentRequired
                ? "Bước tiếp theo: thiết lập xác thực hai bước (2FA) để hoàn tất kích hoạt tài khoản."
                : "Từ lần đăng nhập sau, bạn có thể đăng nhập trực tiếp bằng VNeID và mã xác thực hai bước mà không cần nhập mật khẩu."}
            />
            <Descriptions column={1} bordered size="small">
              <Descriptions.Item label="Mức định danh"><Tag color="blue" icon={<IdcardOutlined />}>Mức {user.vneidLevel ?? 2}</Tag></Descriptions.Item>
              <Descriptions.Item label="Họ tên trên VNeID">{user.vneidFullName || "—"}</Descriptions.Item>
              <Descriptions.Item label="Số CCCD"><SensitiveText value={user.vneidCitizenId} label="CCCD VNeID" /></Descriptions.Item>
              <Descriptions.Item label="Thời điểm liên kết">{user.vneidLinkedAt ? new Date(user.vneidLinkedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—"}</Descriptions.Item>
            </Descriptions>
            <Button type="primary" block onClick={() => navigate(nextRoute(user), { replace: true })}>
              {user.mfaEnrollmentRequired ? "Tiếp tục bước 3: Bật xác thực hai bước" : "Về trang chính"}
            </Button>
          </Space>
        ) : (
          <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
            <Alert
              type="info"
              showIcon
              title={user?.vneidLinkRequired ? "Bắt buộc liên kết tài khoản VNeID cá nhân để tiếp tục" : "Liên kết tài khoản VNeID cá nhân (Mô phỏng)"}
              description="Chọn đúng hồ sơ VNeID mức 2 cá nhân của bạn trong danh sách 10 tài khoản mẫu chưa liên kết. Sau khi hoàn tất bước này và bật xác thực hai bước, lần đăng nhập thứ 2 trở đi bạn chỉ cần dùng VNeID + mã 2FA."
            />

            {loading ? (
              <div style={{ textAlign: "center", padding: 24 }}><Spin /> Đang tải danh sách VNeID mô phỏng...</div>
            ) : availableAccounts.length === 0 ? (
              <Alert
                type="warning"
                showIcon
                title="Tất cả 10 hồ sơ VNeID mẫu đã được liên kết"
                description="Môi trường demo hiện có 10 tài khoản VNeID mức 2 giả lập. Vui lòng liên hệ quản trị viên gỡ bớt liên kết trên tài khoản không sử dụng để tiếp tục."
              />
            ) : (
              <Radio.Group
                style={{ width: "100%" }}
                value={selected}
                onChange={(event) => { setSelected(event.target.value); setError(""); }}
              >
                <Space orientation="vertical" size={8} style={{ width: "100%", maxHeight: 320, overflowY: "auto", paddingRight: 4 }}>
                  {availableAccounts.map((item) => (
                    <div
                      key={item.subject}
                      style={{
                        border: selected === item.subject ? "1px solid var(--app-primary)" : "1px solid var(--app-border)",
                        background: selected === item.subject ? "var(--app-section)" : "var(--app-surface)",
                        borderRadius: 8,
                        padding: "10px 12px",
                      }}
                    >
                      <Radio value={item.subject} style={{ width: "100%" }}>
                        <Space orientation="vertical" size={2}>
                          <Space wrap size={6}>
                            <strong>{item.fullName}</strong>
                            <Tag color="blue">Mức {item.level}</Tag>
                            <Tag color="green">Sẵn sàng liên kết</Tag>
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
            )}

            <Button type="primary" block icon={<IdcardOutlined />} disabled={!selected || loading || availableAccounts.length === 0} loading={saving} onClick={handleLink}>
              Xác nhận liên kết VNeID
            </Button>
            {!user?.vneidLinkRequired && (
              <Button block disabled={saving} onClick={() => navigate(nextRoute(user), { replace: true })}>Quay lại</Button>
            )}
            <Button block disabled={saving} onClick={() => logout()}>Đăng xuất</Button>
          </Space>
        )}
      </Card>
    </main>
  );
}
