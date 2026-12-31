import { Steps } from "antd";

/** Hiển thị tiến độ 3 bước kích hoạt bắt buộc cho lần đăng nhập đầu tiên:
 * 1. Đổi mật khẩu -> 2. Liên kết VNeID cá nhân -> 3. Bật xác thực hai bước (2FA).
 */
export default function OnboardingSteps({ user, currentStep }) {
  const showVneid = Boolean(user?.vneidRequired || user?.vneidLinkRequired || currentStep === "vneid");
  const showMfa = Boolean(user?.mfaRequired || user?.mfaEnrollmentRequired || currentStep === "mfa");
  const isOnboarding = Boolean(user?.mustChangePassword || user?.vneidLinkRequired || user?.mfaEnrollmentRequired);
  if (!isOnboarding) return null;

  const items = [
    { key: "password", title: "Đổi mật khẩu" },
    ...(showVneid ? [{ key: "vneid", title: "Liên kết VNeID" }] : []),
    ...(showMfa ? [{ key: "mfa", title: "Xác thực 2 bước" }] : []),
  ];
  const current = Math.max(0, items.findIndex((item) => item.key === currentStep));
  return <Steps size="small" current={current} items={items.map(({ title }) => ({ title }))} style={{ marginBottom: 20 }} />;
}
