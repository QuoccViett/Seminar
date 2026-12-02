import { Select } from "antd";
import { PHASE_LABELS } from "../../services/displayLabels";

/** Luôn nhận biết giai đoạn hiện tại; quyền chuyển và lý do khóa lấy từ máy chủ. */
export default function PeriodPhaseSelect({ phase, options, value, disabled, onChange }) {
  const phases = options.some((item) => item.phase === phase) ? options : [{ phase, allowed: false }, ...options];
  return <Select
    aria-label="Giai đoạn muốn chuyển"
    className="phase-transition-select"
    classNames={{ popup: { root: "phase-transition-options" } }}
    style={{ width: 300 }}
    styles={{ content: { opacity: 1 } }}
    listHeight={352}
    disabled={disabled}
    value={value ?? phase}
    options={phases.map((item) => {
      const current = item.phase === phase;
      return {
        value: item.phase,
        label: PHASE_LABELS[item.phase] ?? item.phase,
        disabled: current || !item.allowed,
        current,
        allowed: !current && item.allowed,
        className: current ? "phase-option-current" : item.allowed ? "phase-option-available" : "phase-option-locked",
        title: current ? "Giai đoạn hiện tại của kỳ đánh giá" : item.message,
      };
    })}
    labelRender={({ label, value: selected }) => selected === phase
      ? <span className="phase-current-label">{label}<span className="phase-option-badge">Hiện tại</span></span>
      : label}
    optionRender={({ label, data }) => <div className="phase-option-content" aria-current={data.current ? "step" : undefined}>
      <span>{label}</span>
      <span className="phase-option-badge">{data.current ? "Hiện tại" : data.allowed ? "Có thể chuyển" : "Đang khóa"}</span>
    </div>}
    onChange={onChange}
  />;
}
