import { PAGE_SIZE } from "../../services/pagination";
import PaginatedTable from "../../components/common/PaginatedTable";
import { SensitiveInput, SensitiveText } from "../../components/common/SensitiveField";
import { useEffect, useRef, useState } from "react";
import { CHANNEL_LABELS, ROLE_LABELS, FIELD_LABELS, UNIT_TYPE_LABELS, DELIVERY_STATUS_LABELS, displayLabel, deliveryDescription, systemMessage } from "../../services/displayLabels";
import { Alert, Button, Form, Input, InputNumber, Modal, Select, Space, Tag, Upload, message } from "antd";
import { DownloadOutlined, EditOutlined, IdcardOutlined, LockOutlined, UnlockOutlined, KeyOutlined, UploadOutlined } from "@ant-design/icons";
import { userService } from "../../services/userService";
import { unitService } from "../../services/unitService";
import { authService } from "../../services/authService";
import PageHeader from "../../components/common/PageHeader";
import styles from "./AdminUsers.module.css";
import { applyFormError } from "../../services/formErrors";
import { generateAccountRows, fillAccountImportTemplate } from "../../services/accountImportWorkbook";
import {
  emailRules,
  fullNameRules,
  INPUT_LIMITS,
  phoneRules,
  usernameRules,
} from "../../services/inputValidation";

/** Chỉ hiển thị kết quả cấp tài khoản và gửi nền, không đọc hoặc phản chiếu mật khẩu từ API. */
function showProvisioningResult(result, title) {
  const emailQueued = result.credentialEmailStatus === "QUEUED";
  const emailMessage = emailQueued
    ? <>Email chứa tên đăng nhập, mật khẩu và liên kết đăng nhập đã được xếp gửi tự động{result.email ? <> đến <SensitiveText value={result.email} label="email nhận thông tin đăng nhập" /></> : ""}. Xem “Trạng thái gửi” để theo dõi kết quả.</>
    : result.credentialEmailStatus === "NOT_REQUESTED"
      ? "Tài khoản chưa có email để nhận thông tin đăng nhập. Hãy bổ sung email rồi dùng “Gửi lại email đăng nhập”."
      : result.credentialEmailStatus === "NOT_CONFIGURED"
        ? "Email chưa được gửi vì kênh gửi chưa sẵn sàng. Kiểm tra cấu hình gửi thư rồi dùng “Gửi lại email đăng nhập”."
        : "Xem “Trạng thái gửi” để kiểm tra email cấp tài khoản.";
  Modal.info({
    title,
    content: <Space orientation="vertical">
      {result.username && <span>Tên đăng nhập: <strong>{result.username}</strong></span>}
      <Alert type={emailQueued ? "info" : "warning"} title={emailMessage} showIcon />
      <span>Lần đăng nhập đầu tiên, người dùng đăng nhập bằng tên đăng nhập và mật khẩu tạm để đổi mật khẩu, liên kết định danh VNeID cá nhân và bật xác thực hai bước; từ lần thứ 2 trở đi có thể đăng nhập trực tiếp bằng VNeID + 2FA.</span>
    </Space>,
    okText: "Đóng",
  });
}

/** Gắn lỗi từng trường từ backend lên form và dùng thông điệp tiếng Việt đã chuẩn hóa
 * Trường không có lỗi riêng vẫn giữ dữ liệu để quản trị viên sửa mà không nhập lại
 */
function showFormError(error, form) {
  message.error(applyFormError(form, error, "Không thể lưu tài khoản. Vui lòng thử lại."));
}

/** Quản trị tài khoản bằng các API VC04 và hiển thị trạng thái cấp mật khẩu trung thực
 * Import Excel kéo thả gọi preview/confirm thật, lỗi từng dòng được giữ để sửa hoặc tải lại
 */
export default function AdminUsers() {
  const [form] = Form.useForm();
  const [bulkForm] = Form.useForm();
  const role = Form.useWatch("role", form);
  const [users, setUsers] = useState([]);
  const [units, setUnits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const loadVersion = useRef(0);
  const [saving, setSaving] = useState(false);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = PAGE_SIZE;
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(false);
  const [hasFormErrors, setHasFormErrors] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importKey, setImportKey] = useState(null);
  const [onlyErrors,setOnlyErrors] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [importResult, setImportResult] = useState(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importConfirming, setImportConfirming] = useState(false);
  const [generatedRows, setGeneratedRows] = useState([]);
  const [downloadLoading, setDownloadLoading] = useState(false);
  const [sendingEmail, setSendingEmail] = useState({});
  const [vneidAccounts, setVneidAccounts] = useState([]);
  const [vneidTarget, setVneidTarget] = useState(null);
  const [selectedVneid, setSelectedVneid] = useState(null);
  const [vneidSaving, setVneidSaving] = useState(false);
  const importVersion = useRef(0);

  /** Tải tài khoản từ backend theo trang và từ khóa, không lọc cục bộ trên một trang
   * Khi lỗi, giữ bảng cũ cùng cảnh báo cố định và nút thử lại để không nhầm lỗi mạng với danh sách rỗng
   * Chỉ phản hồi của yêu cầu mới nhất được cập nhật bảng khi đổi trang hoặc tìm kiếm liên tiếp
   */
  async function load(nextPage = page, nextSize = pageSize, nextQ = q) {
    const version = ++loadVersion.current;
    setLoading(true); setLoadError("");
    try {
      const result = await userService.getUsers({ page: nextPage, pageSize: nextSize, q: nextQ });
      if (version === loadVersion.current) { setUsers(result.items ?? []); setTotal(result.total ?? 0); }
    } catch (error) {
      if (version === loadVersion.current) setLoadError(error.message || "Không thể tải danh sách tài khoản.");
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }

  /** Tải các đơn vị hoạt động để form UNIT chỉ chọn được đơn vị đủ điều kiện
   * Ô tìm kiếm gửi q lên backend khi gõ để tìm trong dữ liệu thực
   */
  async function loadUnits(search = "") {
    try {
      const result = await unitService.getUnits({ page: 1, pageSize: 100, isActive: true, q: search });
      setUnits(result.items ?? []);
    } catch (error) {
      message.error(error.message || "Không thể tải đơn vị cho tài khoản.");
    }
  }

  async function loadVneidConfig() {
    try {
      const cfg = await authService.getVneidConfig?.();
      setVneidAccounts(cfg?.enabled ? (cfg.demoAccounts ?? []) : []);
    } catch {
      setVneidAccounts([]);
    }
  }

  useEffect(() => {
    // Tải trang đầu và danh sách đơn vị khi vào màn quản trị
    load(1, PAGE_SIZE, "");
    loadUnits();
    loadVneidConfig();
  }, []);

  /** Tìm tài khoản trên backend, bắt đầu lại ở trang đầu để kết quả không bị bỏ sót
   * q trống được backend hiểu là bỏ điều kiện tìm kiếm
   */
  function search(value) {
    setQ(value);
    setPage(1);
    load(1, pageSize, value);
  }

  /** Mở form tạo hoặc sửa và nạp duy nhất các trường cho phép theo API contract
   * Username, vai trò và đơn vị cố định sau khi tạo tài khoản
   */
  function openForm(user = null) {
    setEditing(user);
    setHasFormErrors(false);
    if (user?.unit && !units.some((unit) => unit.id === user.unit.id)) setUnits((current) => [...current, user.unit]);
    form.resetFields();
    form.setFieldsValue(user ? { fullName: user.fullName, email: user.email, phone: user.phone, role: user.role, unitId: user.unitId } : { role: "UNIT" });
    if (!user) void loadVneidConfig();
    setOpen(true);
  }

  async function openVneidModal(user) {
    setVneidTarget(user);
    setSelectedVneid(user.vneidSubject ?? null);
    await loadVneidConfig();
  }

  async function saveVneidLink(subject) {
    if (!vneidTarget || vneidSaving) return;
    setVneidSaving(true);
    try {
      await userService.linkVneid(vneidTarget.id, subject);
      message.success(subject ? "Đã liên kết định danh VNeID mô phỏng." : "Đã gỡ liên kết VNeID.");
      setVneidTarget(null);
      await Promise.all([load(page, pageSize, q), loadVneidConfig()]);
    } catch (error) {
      message.error(error.message || "Không thể cập nhật liên kết VNeID.");
    } finally {
      setVneidSaving(false);
    }
  }

  /** Lưu form qua POST hoặc PATCH, sau đó tải lại bảng và thông báo trạng thái gửi nền
   * Nếu backend từ chối thì giữ modal mở và gắn lỗi trường lên form
   */
  async function save(values) {
    setSaving(true);
    try {
      const payload = editing
        ? {
            fullName: values.fullName.trim(),
            email: values.email?.trim() || null,
            phone: values.phone?.trim() || null,
          }
        : {
            ...values,
            fullName: values.fullName.trim(),
            unitId: values.role === "ADMIN" ? null : values.unitId,
            email: values.email?.trim() || null,
            phone: values.phone?.trim() || null,
          };
      const result = editing ? await userService.updateUser(editing.id, payload) : await userService.createUser(payload);
      message.success(editing ? "Đã cập nhật tài khoản." : "Đã tạo tài khoản.");
      setOpen(false);
      await load(editing ? page : 1, pageSize, q);
      if (!editing) {
        setPage(1);
        showProvisioningResult(result, "Đã tạo tài khoản");
      }
    } catch (error) {
      showFormError(error, form);
      setHasFormErrors(form.getFieldsError().some((field) => field.errors.length > 0));
    } finally {
      setSaving(false);
    }
  }

  /** Xác nhận thay đổi trạng thái trước khi gọi route thu hồi phiên của backend
   * Lỗi tự khóa hoặc ADMIN cuối được hiển thị nguyên văn tiếng Việt từ API
   */
  function toggleStatus(user) {
    Modal.confirm({
      title: user.isActive ? "Khóa tài khoản" : "Mở tài khoản",
      content: `Xác nhận ${user.isActive ? "khóa" : "mở"} tài khoản ${user.username}?`,
      okText: "Xác nhận", cancelText: "Hủy", okButtonProps: { danger: user.isActive },
      onOk: async () => {
        try {
          await userService.toggleUserStatus(user.id, !user.isActive);
          message.success("Đã cập nhật trạng thái tài khoản.");
          await load();
        } catch (error) {
          message.error(error.message || "Không thể đổi trạng thái tài khoản.");
        }
      },
    });
  }

  /** Đặt lại mật khẩu, thu hồi phiên và chỉ thông báo trạng thái gửi email. */
  function resetPassword(user) {
    Modal.confirm({
      title: "Đặt lại mật khẩu",
      content: `Đặt lại mật khẩu cho ${user.username} và thu hồi các phiên hiện tại?`,
      okText: "Đặt lại", cancelText: "Hủy",
      onOk: async () => {
        try {
          const result = await userService.resetPassword(user.id);
          showProvisioningResult(result, "Đã đặt lại mật khẩu");
          await load();
        } catch (error) {
          message.error(error.message || "Không thể đặt lại mật khẩu.");
        }
      },
    });
  }

  /** Xem kết quả từng kênh từ backend, bao gồm chờ đăng ký Push và ZNS chưa kích hoạt */
  async function showDeliveryStatus(user) {
    try {
      const result = await userService.getCredentialStatus(user.id);
      Modal.info({ title: `Trạng thái gửi: ${user.username}`, content: <Space orientation="vertical">
        <span>{result.mustChangePassword === false ? "Người dùng đã đổi mật khẩu; không thể gửi lại mật khẩu ban đầu." : result.status === "NOT_CONFIGURED" ? "Chưa có lượt gửi thông tin đăng nhập. Kiểm tra cấu hình rồi dùng “Gửi lại email đăng nhập”." : result.allRequiredChannelsSent ? "Các kênh được yêu cầu đã tiếp nhận." : "Còn kênh chưa tiếp nhận thông tin đăng nhập."}</span>
        {result.channels.map((item) => <span key={item.channel}>{displayLabel(CHANNEL_LABELS, item.channel, "Kênh khác")}: {deliveryDescription(item)}</span>)}
        <span>Zalo ZNS: Chưa kích hoạt</span>
      </Space>, okText: "Đóng" });
    } catch (error) { message.error(error.message || "Không thể tải trạng thái gửi thông tin đăng nhập."); }
  }

  /** Tải workbook mẫu do backend sinh và chuyển byte response thành thao tác tải xuống của trình duyệt
   * Không dựng mẫu riêng ở FE để giữ nguyên thứ tự cột, tên sheet và định dạng phone do parser chấp nhận
   * Nếu API lỗi thì giữ nguyên modal và báo câu tiếng Việt để người dùng có thể thử lại
   */
  async function downloadImportTemplate() {
    try {
      const response = await userService.downloadImportTemplate();
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "mau-nhap-tai-khoan-unit.xlsx";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      message.error(error.message || "Không thể tải tệp mẫu nhập tài khoản.");
    }
  }

  /** Tạo bản nháp cục bộ; chỉ workbook tải lên và được xác nhận mới tạo tài khoản. */
  function generateBulkPreview(values) {
    try {
      const rows = generateAccountRows(values);
      selectImportFile(null);
      setGeneratedRows(rows);
    } catch (error) {
      message.error(error.message);
    }
  }

  async function downloadBulkPreview() {
    if (!generatedRows.length) return;
    setDownloadLoading(true);
    try {
      const response = await userService.downloadImportTemplate();
      const blob = await fillAccountImportTemplate(response.data, generatedRows);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "xem-truoc-tai-khoan-hang-loat.xlsx";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      message.error(error.message || "Không thể tải bản xem trước tài khoản.");
    } finally {
      setDownloadLoading(false);
    }
  }

  /** Ghi nhận file người dùng vừa chọn hoặc xóa file hiện tại
   * Mọi thay đổi tệp đều xóa importId và kết quả cũ để confirm không thể dùng preview của workbook trước
   * Việc chọn/kéo thả chỉ đổi state cục bộ, không gọi API tạo tài khoản
   */
  function selectImportFile(file) {
    if (file && (!/\.xlsx$/i.test(file.name) || file.size > 5 * 1024 * 1024)) {
      message.error("Chọn tệp .xlsx dung lượng tối đa 5 MB.");
      return false;
    }
    importVersion.current += 1;
    setImportFile(file);
    setImportKey(file ? `${Date.now()}-${Math.random().toString(36).slice(2)}` : null);
    setImportPreview(null);
    setImportResult(null);
    return true;
  }

  /** Gửi file XLSX lên parser thật của backend và nhận lỗi theo số dòng/cột
   * Đầu vào là File đang chọn; mỗi File giữ một khóa idempotency để retry mạng trả cùng phiên preview
   * Chỉ lưu response chuẩn hóa trong state phiên hiện tại, không đưa workbook hoặc credential vào local/session storage
   */
  async function previewImport() {
    if (!importFile) return;
    const version = importVersion.current;
    setImportLoading(true);
    try {
      const result = await userService.previewImport(importFile, importKey);
      if (version !== importVersion.current) return;
      setImportPreview(result);
      setImportResult(null);
    } catch (error) {
      if (version === importVersion.current) message.error(error.message || "Không thể xem trước tệp Excel.");
    } finally {
      setImportLoading(false);
    }
  }

  /** Xác nhận đúng ImportSession server đã cấp sau khi mọi dòng preview hợp lệ
   * Đầu ra là số tài khoản/đơn vị cùng delivery theo từng kênh; backend mới là nơi quyết định giao dịch và trạng thái
   * Lỗi theo đường dẫn rows[n].field được gắn lại vào dòng, còn session hết hạn yêu cầu tải lên xem trước lại
   */
  async function confirmImport() {
    if (!importPreview || importPreview.invalidRows !== 0 || importPreview.validRows === 0) return;
    setImportConfirming(true);
    try {
      const result = await userService.confirmImport(importPreview.importId);
      setImportResult(result);
      message.success(`Đã tạo ${result.createdCount} tài khoản đơn vị.`);
      await load(1, pageSize, q);
      setPage(1);
    } catch (error) {
      if (error.fieldErrors?.length) {
        setImportPreview((current) => current ? { ...current, rows: current.rows.map((row) => {
          const rowErrors = error.fieldErrors.flatMap((detail) => {
            const match = /^rows\[(\d+)\]\.(.+)$/.exec(detail.field ?? "");
            return match && Number(match[1]) === row.rowNumber ? detail.messages.map((message) => ({ field: match[2], code: "IMPORT_VALIDATION_FAILED", message })) : [];
          });
          return rowErrors.length ? { ...row, errors: [...row.errors, ...rowErrors] } : row;
        }), invalidRows: Math.max(current.invalidRows, error.fieldErrors.length), validRows: 0 } : current);
      }
      message.error(error.message || "Không thể xác nhận nhập tài khoản.");
    } finally {
      setImportConfirming(false);
    }
  }

  /** Đóng modal và bỏ dữ liệu tạm chỉ tồn tại trong state component
   * ImportSession chưa xác nhận vẫn tự hết hạn phía server sau TTL, nên đóng giao diện không tạo hoặc xóa tài khoản
   */
  function closeImport() {
    if (importConfirming) return;
    importVersion.current += 1;
    setImportOpen(false);
    setImportFile(null);
    setImportKey(null);
    setImportPreview(null);
    setImportResult(null);
    setGeneratedRows([]);
    bulkForm.resetFields();
  }

  /** Gửi lại khi người dùng chưa đổi mật khẩu; lần gửi đầu luôn được xếp tự động. */
  async function resendEmail(user, onResent) {
    if (!user.email) { message.error("Tài khoản chưa có địa chỉ email."); return; }
    const userId = user.id ?? user.userId;
    if (sendingEmail[userId]) return;
    setSendingEmail((current) => ({ ...current, [userId]: true }));
    try {
      const result = await userService.resendCredentialEmail(userId, user.email);
      onResent?.(result);
      message.success("Đã xếp gửi lại email đăng nhập. Xem “Trạng thái gửi” để theo dõi kết quả.");
    } catch (error) {
      message.error(error.message || "Không thể gửi lại email đăng nhập.");
    } finally {
      setSendingEmail((current) => ({ ...current, [userId]: false }));
    }
  }

  /** Tải trạng thái mới nhất của một tài khoản theo yêu cầu rõ ràng từ quản trị viên
   * API chỉ đọc delivery đã lưu và cập nhật bảng; không tạo lần gửi mới, phù hợp theo dõi nhiều dòng mà không spam request
   * Lỗi đọc không xóa kết quả trước đó để trạng thái đã nhận vẫn còn hiển thị
   */
  async function refreshImportedStatus(account) {
    try {
      const result = await userService.getCredentialStatus(account.userId);
      applyImportedDeliveryStatus(account.userId, result);
    } catch (error) {
      message.error(error.message || "Không thể làm mới trạng thái gửi thông tin đăng nhập.");
    }
  }

  /** Đề nghị backend xếp lại một kênh đang FAILED sau khi quản trị viên chọn retry
   * Đầu vào là tài khoản trong kết quả import và kênh cụ thể; backend xác thực TTL hoặc subscription Push
   * Không tự chạy lại provider từ FE; sau khi xếp thành công, đọc lại trạng thái do worker lưu
   */
  async function retryImportedChannel(account, channel) {
    try {
      await userService.retryCredentialDelivery(account.userId, channel);
      await refreshImportedStatus(account);
      message.success(`Đã xếp lại kênh ${displayLabel(CHANNEL_LABELS, channel, "đã chọn")} cho ${account.username}.`);
    } catch (error) {
      message.error(error.message || "Không thể thử lại kênh gửi thông tin đăng nhập.");
    }
  }

  /** Thay trạng thái các delivery sau khi Admin yêu cầu gửi lại hoặc làm mới
   * Đầu vào là userId và response an toàn của API; thay đúng một account trong kết quả, không suy diễn SENT từ thao tác xác nhận
   * Kênh chỉ được xem là đã gửi khi response hoặc lần làm mới sau đó có status SENT
   */
  function applyImportedDeliveryStatus(userId, result) {
    setImportResult((current) => current ? { ...current, accounts: current.accounts.map((item) => item.userId === userId ? { ...item, credentialStatus: result.status, channels: result.channels, ...(typeof result.mustChangePassword === "boolean" ? { mustChangePassword: result.mustChangePassword } : {}) } : item) } : current);
  }

  const columns = [
    { title: "Tên đăng nhập", dataIndex: "username", key: "username" },
    { title: "Họ và tên", dataIndex: "fullName", key: "fullName" },
    { title: "Quyền", dataIndex: "role", key: "role", render: (value) => displayLabel(ROLE_LABELS, value, "Vai trò chưa xác định") },
    { title: "Đơn vị", key: "unit", render: (_, user) => user.unit?.name ?? "Toàn hệ thống" },
    {
      title: "Định danh VNeID",
      key: "vneid",
      render: (_, user) => user.vneidSubject ? (
        <Space orientation="vertical" size={2}>
          <Tag color="blue" icon={<IdcardOutlined />}>Mức {user.vneidLevel ?? 2}</Tag>
          <SensitiveText value={user.vneidCitizenId} label="CCCD VNeID" />
        </Space>
      ) : <Tag>Chưa liên kết</Tag>,
    },
    { title: "Trạng thái", key: "status", render: (_, user) => <Space orientation="vertical"><Tag color={user.isActive ? "green" : "red"}>{user.isActive ? "Đang hoạt động" : "Đã khóa"}</Tag>{user.mustChangePassword && <Tag color="orange">Phải đổi mật khẩu</Tag>}{!user.credentialsSentAt && <Tag>Chưa gửi thông tin đăng nhập</Tag>}</Space> },
    { title: "Hành động", key: "action", width: 230, render: (_, user) => <div className={styles.accountActions}>
      <div className={styles.accountActionRow}><Button icon={<EditOutlined />} onClick={() => openForm(user)}>Sửa</Button><Button icon={user.isActive ? <LockOutlined /> : <UnlockOutlined />} onClick={() => toggleStatus(user)}>{user.isActive ? "Khóa" : "Mở"}</Button></div>
      <Button icon={<KeyOutlined />} onClick={() => resetPassword(user)}>Đặt lại mật khẩu</Button>
      <Button icon={<IdcardOutlined />} onClick={() => openVneidModal(user)}>{user.vneidSubject ? "Đổi / Gỡ VNeID" : "Liên kết VNeID"}</Button>
      <Button onClick={() => showDeliveryStatus(user)}>Trạng thái gửi</Button>
      <Button disabled={!user.email || !user.mustChangePassword} loading={sendingEmail[user.id]} onClick={() => resendEmail(user)}>Gửi lại email đăng nhập</Button>
    </div> },
  ];

  return <div className={styles.pageContainer}>
    {/* Tìm kiếm gọi q trên backend, Import kéo thả chỉ ghi sau bước xem trước và xác nhận */}
    <div className={styles.toolbar}><div className={styles.toolbarHeader}><PageHeader title="Quản lý tài khoản" searchPlaceholder="Tìm tên đăng nhập, họ tên hoặc email" onSearch={search} onAdd={() => openForm()} addButtonText="Thêm tài khoản" /></div><Button className={styles.importButton} icon={<UploadOutlined />} onClick={() => setImportOpen(true)}>Tạo hàng loạt / Import Excel</Button></div>
    {loadError && <Alert type="error" title={loadError} showIcon action={<Button onClick={() => load()}>Thử tải lại tài khoản</Button>} />}
    <div className={styles.tableContainer}><PaginatedTable columns={columns} dataSource={users} rowKey="id" loading={loading} locale={{ emptyText: loadError ? "Chưa tải được danh sách tài khoản" : "Không có tài khoản phù hợp" }} pagination={{ current: page, pageSize, total, onChange: (p) => { setPage(p); load(p, PAGE_SIZE, q); }, showTotal: (count) => `${count} tài khoản` }} /></div>
    {/* Form không gửi isActive hoặc mật khẩu cũ; backend quyết định allowlist cuối cùng */}
    <Modal title={editing ? "Sửa tài khoản" : "Thêm tài khoản"} open={open} confirmLoading={saving} okText="Lưu" cancelText="Hủy" okButtonProps={{ disabled: saving || hasFormErrors }} onOk={() => form.submit()} onCancel={() => setOpen(false)}>
      <Form name="admin-user-form" form={form} layout="vertical" validateTrigger={["onChange", "onBlur"]} onFieldsChange={() => setHasFormErrors(form.getFieldsError().some((field) => field.errors.length > 0))} onFinish={save}>
        {!editing && <Form.Item name="username" label="Tên đăng nhập" rules={usernameRules()}><Input maxLength={INPUT_LIMITS.USERNAME_MAX} /></Form.Item>}
        <Form.Item name="fullName" label="Họ và tên" rules={fullNameRules()}><Input maxLength={INPUT_LIMITS.FULL_NAME_MAX} /></Form.Item>
        <Form.Item name="email" label="Email" rules={emailRules()}><SensitiveInput label="email" maxLength={INPUT_LIMITS.EMAIL_MAX} resetKey={`${open}-${editing?.id ?? "new"}`} /></Form.Item>
        <Form.Item name="phone" label="Số điện thoại" rules={phoneRules()}><SensitiveInput label="số điện thoại" minLength={INPUT_LIMITS.PHONE_LENGTH} maxLength={INPUT_LIMITS.PHONE_LENGTH} pattern="[0-9]{10}" inputMode="numeric" resetKey={`${open}-${editing?.id ?? "new"}`} /></Form.Item>
        <Form.Item name="role" label="Vai trò" rules={[{ required: true, message: "Vui lòng chọn vai trò." }]}><Select disabled={Boolean(editing)} options={[{ value: "ADMIN", label: "Quản trị viên" }, { value: "UNIT", label: "Đơn vị tự chấm" }]} /></Form.Item>
        {role === "UNIT" && <Form.Item name="unitId" label="Đơn vị" rules={editing ? [] : [{ required: true, message: "Vui lòng chọn đơn vị." }]}><Select disabled={Boolean(editing)} showSearch filterOption={false} onSearch={loadUnits} options={units.map((unit) => ({ value: unit.id, label: `${unit.code} — ${unit.name}` }))} placeholder="Tìm và chọn đơn vị" /></Form.Item>}
        {!editing && vneidAccounts.some((item) => !item.linked) && (
          <Form.Item name="vneidSubject" label="Liên kết VNeID mô phỏng (tùy chọn)">
            <Select
              allowClear
              placeholder="Chọn hồ sơ VNeID mức 2 chưa liên kết"
              options={vneidAccounts.filter((item) => !item.linked).map((item) => ({
                value: item.subject,
                label: `${item.fullName} — CCCD ***${item.citizenId.slice(-4)} (Mức ${item.level})`,
              }))}
            />
          </Form.Item>
        )}
      </Form>
    </Modal>
    <Modal
      title={vneidTarget ? `Liên kết VNeID — ${vneidTarget.fullName} (@${vneidTarget.username})` : "Liên kết VNeID"}
      open={Boolean(vneidTarget)}
      confirmLoading={vneidSaving}
      okText="Lưu liên kết VNeID"
      cancelText="Đóng"
      okButtonProps={{ disabled: !selectedVneid || selectedVneid === vneidTarget?.vneidSubject }}
      onOk={() => saveVneidLink(selectedVneid)}
      onCancel={() => { if (!vneidSaving) setVneidTarget(null); }}
    >
      <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        <Alert
          type="info"
          showIcon
          title="Định danh VNeID mô phỏng (10 hồ sơ công dân mẫu mức 2)"
          description="Mỗi tài khoản VNeID chỉ gắn với 1 tài khoản cá nhân để bảo toàn lịch sử kiểm toán và bàn giao."
        />
        {vneidTarget?.vneidSubject && (
          <Space wrap>
            <span>Đang liên kết: <strong>{vneidTarget.vneidFullName}</strong> (<SensitiveText value={vneidTarget.vneidCitizenId} label="CCCD hiện tại" />)</span>
            <Button danger size="small" loading={vneidSaving} onClick={() => saveVneidLink(null)}>Gỡ liên kết VNeID</Button>
          </Space>
        )}
        <Select
          style={{ width: "100%" }}
          allowClear
          placeholder="Chọn 1 trong 10 tài khoản VNeID mẫu chưa liên kết"
          value={selectedVneid}
          onChange={setSelectedVneid}
          options={vneidAccounts
            .filter((item) => !item.linked || item.subject === vneidTarget?.vneidSubject)
            .map((item) => ({
              value: item.subject,
              label: `${item.fullName} — CCCD ***${item.citizenId.slice(-4)} (Mức ${item.level})${item.subject === vneidTarget?.vneidSubject ? " · Đang gắn" : ""}`,
            }))}
        />
      </Space>
    </Modal>
    {/* Khu vực này chỉ chọn file và gọi backend preview; sự kiện thả không tự ghi tài khoản */}
    <Modal title="Tạo tài khoản đơn vị hàng loạt" open={importOpen} width={1100} confirmLoading={importConfirming} okText="Xác nhận tạo tài khoản" cancelText="Đóng" onOk={confirmImport} onCancel={closeImport} mask={{ closable: !importConfirming }} closable={!importConfirming} cancelButtonProps={{ disabled: importConfirming }} okButtonProps={{ "aria-label": "Xác nhận tạo tài khoản", "aria-busy": importConfirming, disabled: importConfirming || !importPreview || importPreview.validRows === 0 || importPreview.invalidRows > 0 || !!importResult }}>
      <Space orientation="vertical" style={{ width: "100%" }} size="middle">
        <Alert type="info" showIcon title="Nhập số lượng để tạo bản xem trước, tải Excel về bổ sung email và chỉnh thông tin, rồi nhập lại tệp để tạo tài khoản." />
        <Form name="bulk-account-preview" form={bulkForm} layout="vertical" initialValues={{ quantity: 10, startNumber: 1, prefix: "coso", namePrefix: "Đơn vị", unitType: "DON_VI_TRUC_THUOC" }} onFinish={generateBulkPreview} disabled={importConfirming}>
          <div className={styles.bulkFields}>
            <Form.Item name="quantity" label="Số lượng tài khoản" rules={[{ required: true, message: "Nhập số lượng từ 1 đến 100." }, { type: "integer", min: 1, max: 100, message: "Số lượng phải là số nguyên từ 1 đến 100." }]}><InputNumber min={1} max={100} precision={0} /></Form.Item>
            <Form.Item name="startNumber" label="Số bắt đầu" rules={[{ required: true, message: "Nhập số bắt đầu." }, { type: "integer", min: 1, max: 999999, message: "Số bắt đầu phải từ 1 đến 999999." }]}><InputNumber min={1} max={999999} precision={0} /></Form.Item>
            <Form.Item name="prefix" label="Tiền tố tên đăng nhập" rules={[{ required: true, whitespace: true, message: "Nhập tiền tố." }, { pattern: /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/, message: "Dùng tối đa 40 chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang." }]}><Input maxLength={40} /></Form.Item>
            <Form.Item name="namePrefix" label="Tiền tố tên đơn vị" rules={[{ required: true, whitespace: true, message: "Nhập tiền tố tên đơn vị." }]}><Input maxLength={150} /></Form.Item>
            <Form.Item name="unitType" label="Loại đơn vị" rules={[{ required: true, message: "Chọn loại đơn vị." }]}><Select options={Object.entries(UNIT_TYPE_LABELS).map(([value, label]) => ({ value, label }))} /></Form.Item>
          </div>
          <Button htmlType="submit" disabled={importLoading || importConfirming}>Tạo bản xem trước</Button>
        </Form>
        {generatedRows.length > 0 && <>
          <Space wrap><strong>{generatedRows.length} tài khoản dự kiến</strong><Button icon={<DownloadOutlined />} loading={downloadLoading} disabled={importConfirming} onClick={downloadBulkPreview}>Tải bản xem trước Excel</Button><span>Bổ sung email thật trong Excel trước khi nhập lại.</span></Space>
          <PaginatedTable size="small" rowKey="rowNumber" dataSource={generatedRows} scroll={{ x: 850 }} columns={[
            { title: "STT", render: (_, row) => row.rowNumber - 1, width: 60 }, { title: "Mã đơn vị", dataIndex: "unitCode" }, { title: "Tên đơn vị", dataIndex: "unitName" }, { title: "Tên đăng nhập", dataIndex: "username" }, { title: "Họ và tên", dataIndex: "fullName" }, { title: "Email", render: (_, row) => row.email ? <SensitiveText value={row.email} label="email" /> : <Tag color="orange">Bổ sung trong Excel</Tag> },
          ]} />
        </>}
        <Space wrap><Button onClick={downloadImportTemplate} disabled={importConfirming}>Tải tệp mẫu</Button><span>Nhập lại tệp đã chỉnh sửa: XLSX tối đa 5 MiB và 100 dòng.</span></Space>
        <Upload.Dragger disabled={importConfirming || importLoading} accept=".xlsx" maxCount={1} fileList={importFile ? [{ uid: "import-file", name: importFile.name, status: "done" }] : []} beforeUpload={(file) => selectImportFile(file) ? false : Upload.LIST_IGNORE} onRemove={() => { selectImportFile(null); return true; }} showUploadList>
          <p><UploadOutlined /></p><p>Kéo thả tệp Excel vào đây hoặc bấm để chọn</p><p>Chọn tệp không tạo tài khoản; cần xem trước rồi xác nhận</p>
        </Upload.Dragger>
        {importFile && <Space wrap><Button type="primary" loading={importLoading} disabled={importConfirming || !!importResult} onClick={previewImport}>Xem trước và kiểm tra</Button><Button disabled={importLoading || importConfirming} onClick={() => selectImportFile(null)}>Xóa tệp</Button></Space>}
        {importPreview && <>
          <div>{`Phiên xem trước đến ${new Date(importPreview.expiresAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}: ${importPreview.totalRows} dòng, ${importPreview.validRows} hợp lệ, ${importPreview.invalidRows} có lỗi`}</div>
          {!!importPreview.invalidRows && <label><input type="checkbox" checked={onlyErrors} onChange={e=>setOnlyErrors(e.target.checked)} /> Chỉ dòng lỗi</label>}
          <PaginatedTable size="small" key={importPreview.importId+String(onlyErrors)} rowKey="rowNumber" dataSource={importPreview.invalidRows && onlyErrors ? importPreview.rows.filter(row=>row.errors.length) : importPreview.rows} scroll={{ x: 900 }} columns={[
            { title: "Dòng", dataIndex: "rowNumber", width: 70 }, { title: "Mã đơn vị", dataIndex: "unitCode" }, { title: "Tên đơn vị", dataIndex: "unitName" }, { title: "Tên đăng nhập", dataIndex: "username" }, { title: "Họ và tên", dataIndex: "fullName" }, { title: "Email", dataIndex: "email", render: (value) => <SensitiveText value={value} label="email" /> }, { title: "Điện thoại", dataIndex: "phone", render: (value) => <SensitiveText value={value} label="số điện thoại" /> },
            { title: "Lỗi", key: "errors", render: (_, row) => row.errors.map((item, index) => <div key={`${item.code}-${index}`}><Tag color="red">Cần sửa</Tag>{displayLabel(FIELD_LABELS, item.field, "Dữ liệu dòng")}: {systemMessage(item.message, "Dữ liệu không hợp lệ, vui lòng kiểm tra lại")}</div>) },
          ]} />
        </>}
        {importResult && <>
          <div>{`Đã tạo ${importResult.createdCount} tài khoản và ${importResult.unitsCreated} đơn vị mới. Tiến độ: ${importResult.accounts.length}/${importPreview?.totalRows ?? importResult.accounts.length} tài khoản đã xử lý.`}</div>
          <PaginatedTable size="small" rowKey="userId" dataSource={importResult.accounts} scroll={{ x: 1000 }} columns={[
            { title: "Dòng", dataIndex: "rowNumber" }, { title: "Đơn vị", dataIndex: "unitCode" }, { title: "Tên đăng nhập", dataIndex: "username" }, { title: "Thông tin đăng nhập", dataIndex: "credentialStatus", render: (status) => displayLabel(DELIVERY_STATUS_LABELS, status, status === "COMPLETED" ? "Đã đổi mật khẩu" : status === "EXPIRED" ? "Đã hết hạn gửi" : "Đã dừng gửi") },
            { title: "Email", key: "email", render: (_, row) => { const delivery = row.channels.find((item) => item.channel === "EMAIL"); return <Space direction="vertical"><span>{deliveryDescription(delivery)}</span><Button size="small" disabled={!row.email || row.mustChangePassword === false} loading={sendingEmail[row.userId]} onClick={() => resendEmail(row, (result) => applyImportedDeliveryStatus(row.userId, result))}>Gửi lại email đăng nhập</Button></Space>; } },
            { title: "Web Push", key: "push", render: (_, row) => { const delivery = row.channels.find((item) => item.channel === "WEB_PUSH"); return <Space direction="vertical"><span>{deliveryDescription(delivery)}</span>{delivery?.status === "FAILED" && <Button size="small" onClick={() => retryImportedChannel(row, "WEB_PUSH")}>Thử lại Web Push</Button>}</Space>; } }, { title: "Zalo ZNS", render: () => "Chưa kích hoạt" }, { title: "Tiến độ", render: (_, row) => <Button size="small" onClick={() => refreshImportedStatus(row)}>Cập nhật trạng thái</Button> },
          ]} />
        </>}
      </Space>
    </Modal>
  </div>;
}
