import { PAGE_SIZE } from "../../services/pagination";
import PaginatedTable from "../../components/common/PaginatedTable";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Form, Input, InputNumber, Modal, Radio, Select, Space, Switch, Tag, Typography, message } from "antd";
import { EditOutlined, IdcardOutlined, SwapOutlined } from "@ant-design/icons";
import { unitService } from "../../services/unitService";
import { authService } from "../../services/authService";
import PageHeader from "../../components/common/PageHeader";
import { SensitiveInput } from "../../components/common/SensitiveField";
import styles from "./AdminUnits.module.css";
import { applyFormError } from "../../services/formErrors";
import {
  emailRules,
  fullNameRules,
  INPUT_LIMITS,
  phoneRules,
  unitCodeRules,
  unitNameRules,
  usernameRules,
} from "../../services/inputValidation";

const UNIT_TYPES = [
  { value: "CONG_AN_QUAN_HUYEN", label: "Công an quận/huyện" },
  { value: "PHONG_NGHIEP_VU", label: "Phòng nghiệp vụ" },
  { value: "DON_VI_TRUC_THUOC", label: "Đơn vị trực thuộc" },
];

/** Hiển thị lỗi trường từ backend trên form để người quản trị sửa đúng đầu vào
 * Lỗi không có trường được báo bằng thông điệp tiếng Việt đã chuẩn hóa ở apiClient
 */
function showFormError(error, form) {
  message.error(applyFormError(form, error, "Không thể lưu đơn vị. Vui lòng thử lại."));
}

/** Quản trị danh sách đơn vị bằng API thật với tìm kiếm, phân trang và form tạo/sửa
 * Trạng thái khóa chỉ đổi qua PATCH, hồ sơ cũ vẫn được backend giữ nguyên
 */
export default function AdminUnits() {
  const [form] = Form.useForm();
  const [handoverForm] = Form.useForm();
  const handoverMode = Form.useWatch("mode", handoverForm) ?? "NEW_ACCOUNT";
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
  const [handoverUnit, setHandoverUnit] = useState(null);
  const [handoverUsers, setHandoverUsers] = useState([]);
  const [vneidAccounts, setVneidAccounts] = useState([]);
  const [handoverLoading, setHandoverLoading] = useState(false);
  const [handoverSaving, setHandoverSaving] = useState(false);

  /** Tải trang đơn vị theo bộ lọc đang chọn và giữ trạng thái lỗi rõ ràng
   * Kết quả rỗng được Table hiển thị; các lệnh gọi đều đi qua backend thật
   * Lỗi có cảnh báo và nút thử lại cố định, phiên bản yêu cầu bỏ phản hồi cũ khi đổi bộ lọc nhanh
   */
  async function load(nextPage = page, nextSize = pageSize, nextQ = q) {
    const version = ++loadVersion.current;
    setLoading(true); setLoadError("");
    try {
      const result = await unitService.getUnits({ page: nextPage, pageSize: nextSize, q: nextQ });
      if (version === loadVersion.current) { setUnits(result.items ?? []); setTotal(result.total ?? 0); }
    } catch (error) {
      if (version === loadVersion.current) setLoadError(error.message || "Không thể tải danh sách đơn vị.");
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }

  useEffect(() => {
    // Tải trang đầu khi mở màn, thay đổi bộ lọc sẽ gọi load từ sự kiện tương ứng
    load(1, PAGE_SIZE, "");
  }, []);

  /** Mở form với dữ liệu hiện có hoặc form trống, tránh giữ dữ liệu bản ghi trước
   * Khi sửa, chỉ các trường trong contract được nạp lên form
   */
  function openForm(unit = null) {
    setEditing(unit);
    form.resetFields();
    form.setFieldsValue(unit ? { code: unit.code, name: unit.name, unitType: unit.unitType, sortOrder: unit.sortOrder, isActive: unit.isActive } : { sortOrder: 0, isActive: true });
    setOpen(true);
  }

  /** Gửi form tạo hoặc sửa, báo lỗi từng trường và chỉ đóng sau khi backend xác nhận
   * Không tự suy đoán kết quả thành công từ dữ liệu đang hiển thị trên màn
   */
  const savingRef = useRef(false);
  async function save(values, confirmed = false) {
    if (savingRef.current) return;
    if (editing?.isActive && !values.isActive && !confirmed) {
      Modal.confirm({ title: "Khóa đơn vị " + editing.code + " · " + editing.name + "?",
        content: "Tài khoản thuộc đơn vị sẽ không thể vào hồ sơ. Dữ liệu đã lưu được giữ nguyên.",
        okText: "Khóa đơn vị", cancelText: "Quay lại", okButtonProps: { danger: true },
        onOk: () => save(values, true) });
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const payload = { ...values, name: values.name.trim() };
      if (editing) await unitService.updateUnit(editing.id, payload);
      else await unitService.createUnit(payload);
      message.success(editing ? "Đã cập nhật đơn vị." : "Đã tạo đơn vị.");
      setOpen(false);
      await load(editing ? page : 1, pageSize, q);
      if (!editing) setPage(1);
    } catch (error) {
      showFormError(error, form);
    } finally {
      savingRef.current = false; setSaving(false);
    }
  }

  /** Tìm mã hoặc tên đơn vị từ backend và quay về trang đầu để không bỏ sót kết quả
   * Chuỗi trống bỏ lọc theo cùng contract với service
   */
  function search(value) {
    setQ(value);
    setPage(1);
    load(1, pageSize, value);
  }

  async function openHandover(unit) {
    setHandoverUnit(unit);
    setHandoverUsers([]);
    setHandoverLoading(true);
    handoverForm.resetFields();
    handoverForm.setFieldsValue({ mode: "NEW_ACCOUNT" });
    try {
      const [usersResult, vneidCfg] = await Promise.all([
        unitService.getUnitUsers(unit.id),
        authService.getVneidConfig?.().catch(() => ({ enabled: false, demoAccounts: [] })),
      ]);
      setHandoverUsers(usersResult.items ?? []);
      setVneidAccounts(vneidCfg?.enabled ? (vneidCfg.demoAccounts ?? []) : []);
    } catch (error) {
      message.error(error.message || "Không thể tải danh sách cán bộ thuộc đơn vị.");
    } finally {
      setHandoverLoading(false);
    }
  }

  async function submitHandover(values) {
    if (!handoverUnit || handoverSaving) return;
    setHandoverSaving(true);
    try {
      const payload = values.mode === "REACTIVATE_EXISTING"
        ? {
            mode: "REACTIVATE_EXISTING",
            targetUserId: values.targetUserId,
            ...(values.vneidSubject ? { vneidSubject: values.vneidSubject } : {}),
            ...(values.reason?.trim() ? { reason: values.reason.trim() } : {}),
          }
        : {
            mode: "NEW_ACCOUNT",
            username: values.username?.trim(),
            fullName: values.fullName?.trim(),
            email: values.email?.trim() || null,
            phone: values.phone?.trim() || null,
            ...(values.vneidSubject ? { vneidSubject: values.vneidSubject } : {}),
            ...(values.reason?.trim() ? { reason: values.reason.trim() } : {}),
          };
      const result = await unitService.handoverUnit(handoverUnit.id, payload);
      message.success(`Đã bàn giao đơn vị ${handoverUnit.code} cho ${result.activeUser?.fullName ?? "cán bộ tiếp nhận"}.`);
      setHandoverUnit(null);
      await load(page, pageSize, q);
    } catch (error) {
      message.error(applyFormError(handoverForm, error, "Không thể bàn giao người phụ trách đơn vị."));
    } finally {
      setHandoverSaving(false);
    }
  }

  const inactiveUnitUsers = handoverUsers.filter((item) => !item.isActive);
  const availableVneids = vneidAccounts.filter((item) => !item.linked);

  const columns = [
    { title: "Mã đơn vị", dataIndex: "code", key: "code" },
    { title: "Tên đơn vị", dataIndex: "name", key: "name" },
    { title: "Loại", dataIndex: "unitType", key: "unitType", render: (value) => UNIT_TYPES.find((item) => item.value === value)?.label ?? "Chưa phân loại" },
    {
      title: "Người phụ trách hiện tại",
      key: "activeUser",
      render: (_, unit) => unit.activeUser ? (
        <Space orientation="vertical" size={2}>
          <strong>{unit.activeUser.fullName}</strong>
          <Typography.Text type="secondary">@{unit.activeUser.username}</Typography.Text>
          <Space wrap size={4}>
            {unit.activeUser.vneidSubject && <Tag color="blue" icon={<IdcardOutlined />}>VNeID mức {unit.activeUser.vneidLevel ?? 2}</Tag>}
            {unit.accountCount > 1 && <Tag>{unit.accountCount} tài khoản lịch sử</Tag>}
          </Space>
        </Space>
      ) : (
        <Space orientation="vertical" size={2}>
          <Tag>Chưa có người phụ trách</Tag>
          {unit.accountCount > 0 && <Typography.Text type="secondary">{unit.accountCount} tài khoản đã khóa</Typography.Text>}
        </Space>
      ),
    },
    { title: "Trạng thái", dataIndex: "isActive", key: "isActive", render: (value) => <Tag color={value ? "green" : "red"}>{value ? "Đang hoạt động" : "Đã khóa"}</Tag> },
    {
      title: "Hành động",
      key: "action",
      render: (_, unit) => (
        <Space wrap size={8}>
          <Button icon={<EditOutlined />} onClick={() => openForm(unit)}>Sửa</Button>
          <Button icon={<SwapOutlined />} disabled={!unit.isActive} onClick={() => openHandover(unit)}>Bàn giao</Button>
        </Space>
      ),
    },
  ];

  return <div className={styles.pageContainer}>
    {/* Thanh tìm kiếm và nút tạo điều khiển dữ liệu từ API */}
    <div className={styles.toolbar}><PageHeader title="Quản lý đơn vị" searchPlaceholder="Tìm mã hoặc tên đơn vị" onSearch={search} onAdd={() => openForm()} addButtonText="Thêm đơn vị" /></div>
    {loadError && <Alert type="error" title={loadError} showIcon action={<Button onClick={() => load()}>Thử tải lại đơn vị</Button>} />}
    <div className={styles.tableContainer}>
      <PaginatedTable columns={columns} dataSource={units} rowKey="id" loading={loading} locale={{ emptyText: loadError ? "Chưa tải được danh sách đơn vị" : "Không có đơn vị phù hợp" }} pagination={{ current: page, pageSize, total, onChange: (p) => { setPage(p); load(p, PAGE_SIZE, q); }, showTotal: (count) => `${count} đơn vị` }} />
    </div>
    {/* Cùng một form tạo và sửa để giữ quy tắc kiểm tra dữ liệu nhất quán */}
    <Modal title={editing ? "Sửa đơn vị" : "Thêm đơn vị"} open={open} confirmLoading={saving} okText="Lưu" cancelText="Hủy" onOk={() => form.submit()} onCancel={() => setOpen(false)}>
      <Form name="admin-unit-form" form={form} layout="vertical" onFinish={save}>
        <Form.Item name="code" label="Mã đơn vị" rules={unitCodeRules()}><Input maxLength={INPUT_LIMITS.UNIT_CODE_MAX} /></Form.Item>
        <Form.Item name="name" label="Tên đơn vị" rules={unitNameRules()}><Input maxLength={INPUT_LIMITS.UNIT_NAME_MAX} /></Form.Item>
        <Form.Item name="unitType" label="Loại đơn vị"><Select allowClear options={UNIT_TYPES} placeholder="Chọn loại đơn vị" /></Form.Item>
        <Form.Item name="sortOrder" label="Thứ tự" rules={[{ required: true, message: "Vui lòng nhập thứ tự." }]}><InputNumber min={0} precision={0} style={{ width: "100%" }} /></Form.Item>
        <Form.Item name="isActive" label="Hoạt động" valuePropName="checked"><Switch /></Form.Item>
      </Form>
    </Modal>
    <Modal
      title={handoverUnit ? `Bàn giao người phụ trách — ${handoverUnit.code} · ${handoverUnit.name}` : "Bàn giao người phụ trách"}
      open={Boolean(handoverUnit)}
      width={620}
      confirmLoading={handoverSaving}
      okText="Xác nhận bàn giao"
      cancelText="Hủy"
      onOk={() => handoverForm.submit()}
      onCancel={() => { if (!handoverSaving) setHandoverUnit(null); }}
    >
      <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        {handoverUnit?.activeUser ? (
          <Alert
            type="warning"
            showIcon
            title={`Người phụ trách hiện tại: ${handoverUnit.activeUser.fullName} (@${handoverUnit.activeUser.username})`}
            description="Khi xác nhận bàn giao, tài khoản hiện tại sẽ tự động bị khóa và thu hồi toàn bộ phiên đăng nhập; toàn bộ lịch sử thao tác và hồ sơ thi đua của đơn vị được giữ nguyên."
          />
        ) : (
          <Alert
            type="info"
            showIcon
            title="Đơn vị hiện chưa có người phụ trách đang hoạt động"
            description="Bạn có thể cấp tài khoản mới hoặc mở lại tài khoản cán bộ cũ đã từng phụ trách đơn vị này."
          />
        )}
        <Form form={handoverForm} layout="vertical" onFinish={submitHandover} disabled={handoverLoading || handoverSaving}>
          <Form.Item name="mode" label="Hình thức bàn giao" rules={[{ required: true }]}>
            <Radio.Group>
              <Space orientation="vertical">
                <Radio value="NEW_ACCOUNT">Cấp tài khoản mới cho cán bộ tiếp nhận</Radio>
                <Radio value="REACTIVATE_EXISTING" disabled={inactiveUnitUsers.length === 0}>
                  Mở lại tài khoản cán bộ cũ của đơn vị {inactiveUnitUsers.length ? `(${inactiveUnitUsers.length} tài khoản đã khóa)` : "(chưa có tài khoản cũ)"}
                </Radio>
              </Space>
            </Radio.Group>
          </Form.Item>

          {handoverMode === "NEW_ACCOUNT" ? (
            <>
              <Form.Item name="username" label="Tên đăng nhập mới" rules={usernameRules("Vui lòng nhập tên đăng nhập mới.")}>
                <Input maxLength={INPUT_LIMITS.USERNAME_MAX} placeholder="Ví dụ: coso01_canbo2" />
              </Form.Item>
              <Form.Item name="fullName" label="Họ và tên cán bộ tiếp nhận" rules={fullNameRules()}>
                <Input maxLength={INPUT_LIMITS.FULL_NAME_MAX} />
              </Form.Item>
              <Form.Item name="email" label="Email" rules={emailRules()}>
                <SensitiveInput label="email" maxLength={INPUT_LIMITS.EMAIL_MAX} resetKey={`handover-${handoverUnit?.id ?? ""}`} />
              </Form.Item>
              <Form.Item name="phone" label="Số điện thoại" rules={phoneRules()}>
                <SensitiveInput label="số điện thoại" minLength={INPUT_LIMITS.PHONE_LENGTH} maxLength={INPUT_LIMITS.PHONE_LENGTH} pattern="[0-9]{10}" inputMode="numeric" resetKey={`handover-${handoverUnit?.id ?? ""}`} />
              </Form.Item>
            </>
          ) : (
            <Form.Item name="targetUserId" label="Chọn tài khoản cán bộ cũ cần mở lại" rules={[{ required: true, message: "Vui lòng chọn tài khoản cán bộ cũ." }]}>
              <Select
                placeholder="Chọn tài khoản đã khóa thuộc đơn vị"
                options={inactiveUnitUsers.map((item) => ({
                  value: item.id,
                  label: `${item.fullName} (@${item.username})${item.vneidSubject ? ` · VNeID mức ${item.vneidLevel ?? 2}` : ""}`,
                }))}
              />
            </Form.Item>
          )}

          {availableVneids.length > 0 && (
            <Form.Item name="vneidSubject" label="Liên kết VNeID mô phỏng (tùy chọn)">
              <Select
                allowClear
                placeholder="Chọn hồ sơ VNeID mức 2 chưa liên kết (nếu cần)"
                options={availableVneids.map((item) => ({
                  value: item.subject,
                  label: `${item.fullName} — CCCD ***${item.citizenId.slice(-4)} (Mức ${item.level})`,
                }))}
              />
            </Form.Item>
          )}

          <Form.Item name="reason" label="Lý do bàn giao (ghi vào nhật ký)">
            <Input.TextArea rows={2} maxLength={500} placeholder="Ví dụ: Cán bộ cũ chuyển công tác / quay lại phụ trách" />
          </Form.Item>
        </Form>
      </Space>
    </Modal>
  </div>;
}
