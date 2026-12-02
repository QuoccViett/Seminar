import { useState } from "react";
import { Alert, DatePicker, Modal, Space, Typography } from "antd";
import { evaluationPeriodService } from "../../services/evaluationPeriodService";

/** Một lịch chung cho toàn bộ danh sách chờ mở; backend tính lại hạn khi xác nhận. */
export default function SupplementTransitionModal({ periodId, options, onClose, onChanged }) {
  const [start, setStart] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const deadline = start?.add(options.supplementHours, "hour");
  async function confirm() {
    if (!start || busy) return;
    setBusy(true); setError("");
    try {
      await evaluationPeriodService.transitionPhase(periodId, "SUPPLEMENT", { supplementStartAt: `${start.format("YYYY-MM-DDTHH:mm:ss")}+07:00` });
      onClose();
      await onChanged();
    } catch (failure) { setError(failure.message || "Không thể mở bổ sung, vui lòng kiểm tra lại lịch và danh sách"); }
    finally { setBusy(false); }
  }
  return <Modal open title="Thiết lập lịch bổ sung chung" width={720} onCancel={() => { if (!busy) onClose(); }} closable={!busy} maskClosable={!busy} confirmLoading={busy} okText="Xác nhận mở bổ sung" cancelText="Quay lại" cancelButtonProps={{ disabled: busy }} okButtonProps={{ disabled: !start || !options.pendingSupplements?.length }} onOk={confirm}>
    <Space orientation="vertical" size={16} style={{ width: "100%" }}>
      <Typography.Text strong>Chờ mở bổ sung ({options.pendingSupplements?.length ?? 0} hồ sơ)</Typography.Text>
      {options.pendingSupplements?.map((item) => <div key={item.evaluationId}>
        <Typography.Text strong>{item.unitName} · {item.criteria.length} tiêu chí</Typography.Text>
        <ul>{item.criteria.map((criterion) => <li key={criterion.criterionId}>{criterion.code} · {criterion.name}: {criterion.note}</li>)}</ul>
      </div>)}
      <Typography.Text>Chọn giờ mở chung theo giờ Việt Nam. Thời lượng bổ sung của kỳ: {options.supplementHours} giờ.</Typography.Text>
      <DatePicker aria-label="Ngày giờ mở bổ sung chung" style={{ width: "100%" }} showTime={{ format: "HH:mm" }} format="DD/MM/YYYY HH:mm" placeholder="Giờ mở bổ sung (Việt Nam)" value={start} disabled={busy} onChange={setStart} />
      {deadline && <Alert type="info" showIcon title={`Hạn cuối chung: ${deadline.format("DD/MM/YYYY HH:mm")} (Việt Nam)`} description="Máy chủ kiểm tra lại giờ mở khi xác nhận. Lịch ở quá khứ sẽ bị từ chối." />}
      {error && <Alert type="error" showIcon title={error} />}
    </Space>
  </Modal>;
}
