import { Link } from "react-router-dom";
import { getCurrentUser } from "../services/session";
import AppPagination from "../components/common/AppPagination";
import { PAGE_SIZE } from "../services/pagination";
import { useCallback, useEffect, useRef, useState } from "react";
import { CHANNEL_LABELS, displayLabel, deliveryDescription, notificationBody } from "../services/displayLabels";
import { Alert, Button, Card, List, Modal, Space, Switch, Tag, Typography, message } from "antd";
import { MessageOutlined } from "@ant-design/icons";
import { createTestNotification, getNotificationDeliveries, getNotificationPreferences, listNotifications, markAllNotificationsRead, markNotificationRead, updateNotificationPreferences } from "../services/notificationService";
import { enableWebPush, disableWebPush } from "../services/webPush";
import { getAccessToken } from "../services/session";
import ZaloZnsDemoModal from "../components/notifications/ZaloZnsDemoModal";

const { Text, Title } = Typography;
const OPTIONAL_CHANNELS = ["WEB_PUSH", "EMAIL", "ZALO_ZNS"];

/** Hiển thị hộp thư thật và tùy chọn kênh cho phiên đang đăng nhập
 * Tải lại khi quay về tab để giảm độ trễ; mọi kết quả quyền và trạng thái ZNS do backend quyết định
 */
export default function NotificationInbox() {
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState("all");
  const [data, setData] = useState({ items: [], total: 0, pageSize: PAGE_SIZE });
  const [preferences, setPreferences] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [zaloDemoOpen, setZaloDemoOpen] = useState(false);
  const requestVersion = useRef(0);
  const available = (channel) => channel === "WEB_PUSH" ? preferences?.webPushAvailable !== false
    : channel === "EMAIL" ? preferences?.emailAvailable !== false : Boolean(preferences?.zaloZnsAvailable);
  const isZaloMock = preferences?.zaloZnsMode === "mock";

  /** Tải danh sách và tùy chọn độc lập để lỗi một phần vẫn hiện rõ, không hiển thị dữ liệu giả */
  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    setError("");
    try {
      const [inbox, settings] = await Promise.all([
        listNotifications({ page, pageSize: PAGE_SIZE, ...(filter === "all" ? {} : { isRead: filter }) }),
        getNotificationPreferences(),
      ]);
      if (version === requestVersion.current) { setData(inbox); setPreferences(settings); }
    } catch (failure) {
      if (version === requestVersion.current) setError(failure.message || "Không thể tải hộp thư thông báo.");
    } finally { if (version === requestVersion.current) setLoading(false); }
  }, [page, filter]);

  /** Tải khi đổi trang hoặc bộ lọc và khi tab lấy lại tiêu điểm; dọn listener khi unmount */
  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", refresh);
    return () => { ++requestVersion.current; document.removeEventListener("visibilitychange", refresh); };
  }, [load]);

  /** Ghi một kênh rồi dùng phản hồi backend làm nguồn trạng thái, kể cả khi ZNS bị từ chối */
  async function changeChannel(channel, enabled) {
    setBusy(true);
    try {
      // Bật Push chỉ khi trình duyệt đã đăng ký thành công với backend theo đúng phiên hiện tại
      if (channel === "WEB_PUSH" && enabled) await enableWebPush(getAccessToken());
      if (channel === "WEB_PUSH" && !enabled) await disableWebPush(getAccessToken());
      setPreferences(await updateNotificationPreferences({ [channel]: enabled }));
      message.success("Đã cập nhật tùy chọn thông báo.");
    } catch (failure) { message.error(failure.message || "Không thể cập nhật tùy chọn thông báo."); }
    finally { setBusy(false); }
  }

  /** Đăng ký thêm thiết bị khi preference đã bật nhưng tài khoản chưa có subscription trên máy này */
  async function registerCurrentDevice() {
    setBusy(true);
    try { await enableWebPush(getAccessToken()); message.success("Đã đăng ký thiết bị nhận thông báo đẩy."); }
    catch (failure) { message.error(failure.message || "Không thể đăng ký thiết bị."); }
    finally { setBusy(false); }
  }

  /** Tạo thông báo thử trong DB rồi tải lại; không mô tả xếp hàng là đã gửi thành công */
  async function testChannel(channel) {
    setBusy(true);
    try {
      await createTestNotification(channel);
      message.success("Đã tiếp nhận thông báo kiểm tra.");
      await load();
      window.dispatchEvent(new Event("notifications:changed"));
    } catch (failure) { message.error(failure.message || "Không thể tạo thông báo kiểm tra."); }
    finally { setBusy(false); }
  }

  /** Đánh dấu một bản ghi và lấy lại danh sách từ server để số chưa đọc nhất quán */
  async function readOne(id) {
    try { await markNotificationRead(id); await load(); window.dispatchEvent(new Event("notifications:changed")); }
    catch (failure) { message.error(failure.message || "Không thể đánh dấu thông báo."); }
  }

  /** Đọc toàn bộ hộp thư của mình; backend tính số cập nhật thay vì FE tự suy ra */
  async function readAll() {
    try { await markAllNotificationsRead(); await load(); window.dispatchEvent(new Event("notifications:changed")); }
    catch (failure) { message.error(failure.message || "Không thể đánh dấu tất cả thông báo."); }
  }

  /** Xem kết quả thật của worker theo kênh; SENT chỉ nghĩa nhà cung cấp đã tiếp nhận request */
  async function showDeliveries(id) {
    try {
      const result = await getNotificationDeliveries(id);
      Modal.info({ title: "Trạng thái gửi thông báo", content: <Space direction="vertical">{result.channels.length ? result.channels.map((item) => <Text key={item.channel}>{displayLabel(CHANNEL_LABELS, item.channel, "Kênh khác")}: {deliveryDescription(item)}</Text>) : <Text>Chỉ có thông báo trong hộp thư hệ thống.</Text>}</Space>, okText: "Đóng" });
    } catch (failure) { message.error(failure.message || "Không thể tải trạng thái gửi thông báo."); }
  }

  return <Space direction="vertical" size="large" style={{ width: "100%" }}>
    <Title level={2}>Hộp thư thông báo</Title>
    {error && <Alert type="error" showIcon message={error} action={<Button onClick={load}>Thử lại</Button>} />}
    <Card title="Tùy chọn nhận thông báo" extra={<Button onClick={() => testChannel("SYSTEM")} disabled={busy}>Kiểm tra hộp thư</Button>}>
      <Space direction="vertical" size="middle">
        <Text>Hộp thư hệ thống luôn bật</Text>
        {OPTIONAL_CHANNELS.map((channel) => <Space key={channel} wrap>
          <Switch checked={available(channel) && Boolean(preferences?.[channel])} disabled={busy || !preferences || !available(channel)} onChange={(enabled) => changeChannel(channel, enabled)} aria-label={CHANNEL_LABELS[channel]} />
          <Text>{CHANNEL_LABELS[channel]}</Text>
          {channel === "WEB_PUSH" && available(channel) && preferences?.WEB_PUSH && <Button size="small" disabled={busy} onClick={registerCurrentDevice}>Đăng ký thiết bị này</Button>}
          {channel === "ZALO_ZNS" && isZaloMock && <>
            <Tag color="blue">Mô phỏng demo</Tag>
            {preferences?.zaloPhoneConfigured === false && <Tag color="orange">Chưa có SĐT nhận Zalo</Tag>}
            {preferences?.ZALO_ZNS && <Button size="small" disabled={busy} onClick={async () => { await testChannel("ZALO_ZNS"); setZaloDemoOpen(true); }}>Gửi thử Zalo ZNS</Button>}
            <Button size="small" icon={<MessageOutlined />} onClick={() => setZaloDemoOpen(true)}>Xem hộp thư Zalo mô phỏng</Button>
          </>}
          {!available(channel) && <Tag>{channel === "ZALO_ZNS" ? "Chưa kích hoạt" : "Chưa kích hoạt trên máy chủ"}</Tag>}
        </Space>)}
      </Space>
    </Card>
    {typeof Notification !== "undefined" && Notification.permission === "denied" && <Alert type="info" title="Trình duyệt đang chặn thông báo. Mở quyền của trang trong thanh địa chỉ để cho phép, sau đó đăng ký lại thiết bị." />}
    <Card title={<Title level={3} style={{margin:0,fontSize:18}}>Thông báo</Title>} extra={<Space>
      <Button onClick={() => { setPage(1); setFilter(filter === "false" ? "all" : "false"); }}>{filter === "false" ? "Xem tất cả" : "Chưa đọc"}</Button>
      <Button onClick={readAll}>Đánh dấu đã đọc tất cả</Button>
    </Space>}>
      <List loading={loading} locale={{ emptyText: "Chưa có thông báo." }} dataSource={data.items} renderItem={(item) => <List.Item actions={[...(item.refType === "EVALUATION" && item.refId && getCurrentUser()?.role === "UNIT" ? [<Link key="record" to={`/unit/records?evaluationId=${encodeURIComponent(item.refId)}`}>Mở hồ sơ</Link>] : []),<Button key="delivery" type="link" onClick={() => showDeliveries(item.id)}>Trạng thái gửi</Button>, ...(!item.isRead ? [<Button key="read" type="link" onClick={() => readOne(item.id)}>Đánh dấu đã đọc</Button>] : [])]}>
        <List.Item.Meta title={<Space><Text strong={!item.isRead}>{item.title}</Text>{!item.isRead && <Tag color="blue">Mới</Tag>}</Space>} description={<Space direction="vertical"><Text>{notificationBody(item)}</Text><Text type="secondary">{new Date(item.createdAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</Text></Space>} />
      </List.Item>} />
      <AppPagination current={page} total={data.total} onChange={setPage} loading={loading} />
    </Card>
    {isZaloMock && (
      <ZaloZnsDemoModal
        open={zaloDemoOpen}
        onClose={() => setZaloDemoOpen(false)}
        isAdmin={getCurrentUser()?.role === "ADMIN"}
        znsEnabled={Boolean(preferences?.ZALO_ZNS)}
        onAfterSend={() => { void load(); window.dispatchEvent(new Event("notifications:changed")); }}
      />
    )}
  </Space>;
}
