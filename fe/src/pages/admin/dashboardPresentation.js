import { EVALUATION_STATUS_LABELS } from "../../services/displayLabels";

/** Chỉ gồm đúng 6 trạng thái thực tế của hồ sơ trên dashboard, kèm tùy chọn "Tất cả trạng thái" (ADM-01, ADM-02) */
const DASHBOARD_STATUS_KEYS = [
  "DRAFT",
  "PENDING_REVIEW",
  "SUPPLEMENT_REQUESTED",
  "SUPPLEMENT_SUBMITTED",
  "SUPPLEMENT_EXPIRED",
  "FINALIZED",
];

export const DASHBOARD_STATUS_OPTIONS = [
  { value: "", label: "Tất cả trạng thái" },
  ...DASHBOARD_STATUS_KEYS.map((value) => ({ value, label: EVALUATION_STATUS_LABELS[value] })),
];

export const formatNumber = (value) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(value ?? 0);
export const formatScore = (value) => value == null ? "Chưa có kết quả" : formatNumber(value);
export const formatDate = (value) => value ? new Date(value).toLocaleString("vi-VN") : "—";
export const matchesName = (name, search) => {
  const normalize = (value) => (value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/gi, "d").toLocaleLowerCase("vi");
  return normalize(name).includes(normalize(search.trim()));
};
export const percentOf = (value, total) => total ? value / total * 100 : 0;
