import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Empty, Modal, Segmented, Space, Spin, Tag, Typography, message } from "antd";
import { CheckCircleOutlined, MessageOutlined, ReloadOutlined, SendOutlined } from "@ant-design/icons";
import { Link, useInRouterContext } from "react-router-dom";
import AppPagination from "../common/AppPagination";
import { SensitiveText } from "../common/SensitiveField";
import { createTestNotification, getZaloDemoMessages } from "../../services/notificationService";
import { deliveryDescription, notificationBody } from "../../services/displayLabels";
import styles from "./ZaloZnsDemoModal.module.css";

const { Text } = Typography;
const DEMO_PAGE_SIZE = 10;

function statusTag(status) {
  if (status === "SENT") return <Tag color="green" icon={<CheckCircleOutlined />}>Đã gửi ZNS (Mô phỏng)</Tag>;
  if (status === "PENDING") return <Tag color="blue">Đang chờ gửi</Tag>;
  if (status === "SKIPPED") return <Tag color="orange">Đã bỏ qua</Tag>;
  return <Tag color="red">Gửi thất bại</Tag>;
}

/** Hộp thư Zalo OA / ZNS mô phỏng phục vụ trình diễn demo.
 * Hiển thị đúng các bản ghi NotificationDelivery (channel=ZALO_ZNS) đã đi qua hàng đợi và provider mô phỏng,
 * che số điện thoại người nhận mặc định qua SensitiveText.
 */
export default function ZaloZnsDemoModal({ open, onClose, isAdmin, znsEnabled, onAfterSend }) {
  const inRouter = useInRouterContext();
  const [page, setPage] = useState(1);
  const [scope, setScope] = useState("mine");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState({ enabled: true, oaName: "", hasPhone: true, items: [], total: 0 });

  const load = useCallback(async (nextPage = page, nextScope = scope) => {
    setLoading(true);
    setError("");
    try {
      const result = await getZaloDemoMessages({ page: nextPage, pageSize: DEMO_PAGE_SIZE, scope: nextScope });
      setData(result);
    } catch (failure) {
      setError(failure?.message || "Không thể tải hộp thư Zalo ZNS mô phỏng.");
    } finally {
      setLoading(false);
    }
  }, [page, scope]);

  useEffect(() => {
    if (open) void load(page, scope);
  }, [open, page, scope, load]);

  async function sendDemoTest() {
    if (sending) return;
    setSending(true);
    try {
      await createTestNotification("ZALO_ZNS");
      message.success("Đã gửi tin Zalo ZNS mô phỏng.");
      setPage(1);
      await load(1, scope);
      onAfterSend?.();
    } catch (failure) {
      message.error(failure?.message || "Không thể gửi tin Zalo ZNS mô phỏng.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={760}
      title={
        <Space size={8}>
          <MessageOutlined style={{ color: "#0068ff" }} />
          <span>Hộp thư Zalo ZNS mô phỏng (Demo)</span>
          <Tag color="blue">ZALO_ZNS_MODE=mock</Tag>
        </Space>
      }
      footer={<Button onClick={onClose}>Đóng</Button>}
    >
      <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        <Alert
          type="info"
          showIcon
          title="Kênh thông báo Zalo OA / ZNS đang chạy ở chế độ mô phỏng demo"
          description="Mọi thông báo nghiệp vụ (công bố kỳ, chuyển giai đoạn, yêu cầu bổ sung, chốt kết quả, tin kiểm tra) đều đi qua hàng đợi và provider ZNS thật rồi hiển thị tại đây mà không phát sinh phí OA. Khi doanh nghiệp triển khai thật, chỉ cần đặt ZALO_ZNS_MODE=disabled, bật ZALO_ZNS_ENABLED=true và cấu hình ZALO_APP_ID, ZALO_APP_SECRET, ZALO_OA_ID, ZALO_TEMPLATE_MAP."
        />

        {data.enabled && !data.hasPhone && (
          <Alert
            type="warning"
            showIcon
            title="Tài khoản hiện tại chưa có số điện thoại nhận Zalo ZNS"
            description="Theo đúng chuẩn Zalo ZNS, tin nhắn tới tài khoản chưa có số điện thoại hợp lệ sẽ ở trạng thái Đã bỏ qua (thiếu số điện thoại). Hãy cập nhật số điện thoại rồi bấm gửi thử lại."
            action={
              inRouter ? (
                <Link to={isAdmin ? "/admin/users" : "/unit/profile"} onClick={() => onClose?.()}>
                  <Button size="small">{isAdmin ? "Cập nhật trong Quản lý tài khoản" : "Cập nhật Hồ sơ cá nhân"}</Button>
                </Link>
              ) : null
            }
          />
        )}

        <Space wrap style={{ width: "100%", justifyContent: "space-between" }}>
          <Space wrap>
            <Button
              type="primary"
              icon={<SendOutlined />}
              loading={sending}
              disabled={!znsEnabled || !data.enabled}
              onClick={sendDemoTest}
            >
              Gửi thử tin Zalo ZNS
            </Button>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(page, scope)}>
              Làm mới
            </Button>
            {!znsEnabled && <Text type="secondary">Hãy bật công tắc Zalo ZNS trước khi gửi thử.</Text>}
          </Space>
          {isAdmin && (
            <Segmented
              value={scope}
              onChange={(value) => { setScope(value); setPage(1); }}
              options={[
                { value: "mine", label: "Tin của tôi" },
                { value: "all", label: "Toàn hệ thống (Admin)" },
              ]}
            />
          )}
        </Space>

        {error && <Alert type="error" showIcon title={error} action={<Button size="small" onClick={() => void load(page, scope)}>Thử lại</Button>} />}

        {loading && !data.items?.length ? (
          <div style={{ textAlign: "center", padding: 32 }}><Spin /> Đang tải hộp thư Zalo ZNS mô phỏng...</div>
        ) : !data.items?.length ? (
          <Empty description="Chưa có thông báo Zalo ZNS nào. Hãy bấm 'Gửi thử tin Zalo ZNS' hoặc thực hiện thao tác nghiệp vụ (công bố kỳ, thẩm định, bổ sung) để xem tin ZNS gửi tới đây." />
        ) : (
          <div className={styles.feed}>
            {data.items.map((item) => (
              <article key={item.deliveryId} className={styles.znsCard}>
                <div className={styles.znsHeader}>
                  <div className={styles.oaIdentity}>
                    <span className={styles.oaBadge}>Zalo OA</span>
                    <span>{data.oaName || "Ban Thanh niên CATP · Zalo OA (Mô phỏng)"}</span>
                  </div>
                  {statusTag(item.status)}
                </div>
                <div className={styles.znsBody}>
                  <div className={styles.znsMeta}>
                    <Tag color="geekblue">Mẫu ZNS: {item.templateName} ({item.templateId})</Tag>
                    <span>
                      Người nhận: <strong>{item.recipient.fullName}</strong>
                      {item.recipient.unitName ? ` · ${item.recipient.unitName}` : ""}
                    </span>
                    <span>
                      SĐT Zalo:{" "}
                      {item.recipient.phone ? (
                        <SensitiveText value={item.recipient.phone} label={`số điện thoại Zalo của ${item.recipient.fullName}`} nowrap />
                      ) : (
                        <Tag color="orange">Chưa có SĐT</Tag>
                      )}
                    </span>
                  </div>
                  <h4 className={styles.znsTitle}>{item.title}</h4>
                  <p className={styles.znsText}>{notificationBody(item)}</p>
                  {item.status !== "SENT" && (item.reasonCode || item.lastError) && (
                    <Text type="warning">Trạng thái chi tiết: {deliveryDescription(item)}</Text>
                  )}
                </div>
                <div className={styles.znsFooter}>
                  <span>Mã giao dịch ZNS: <code>{item.providerMessageId || "Chưa cấp"}</code></span>
                  <span>
                    {item.sentAt
                      ? `Đã gửi lúc ${new Date(item.sentAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`
                      : `Tạo lúc ${new Date(item.createdAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`}
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}

        <AppPagination current={page} pageSize={DEMO_PAGE_SIZE} total={data.total ?? 0} onChange={setPage} loading={loading} />
      </Space>
    </Modal>
  );
}
