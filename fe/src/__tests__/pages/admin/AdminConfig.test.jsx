import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Modal, message } from "antd";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import AdminConfig from "../../../pages/admin/AdminConfig";
import { evaluationPeriodService } from "../../../services/evaluationPeriodService";
import { criteriaService } from "../../../services/criteriaService";

vi.mock("antd", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, Tabs: ({ items, activeKey, onChange }) => <>
    <div role="tablist">{items.map((item) => <button key={item.key} role="tab" aria-selected={item.key === activeKey} disabled={item.disabled} onClick={() => onChange(item.key)}>{item.label}</button>)}</div>
    {items.find((item) => item.key === activeKey)?.children}
  </> };
});
vi.mock("../../../services/evaluationPeriodService", () => ({ evaluationPeriodService: {
  getEvaluationPeriods: vi.fn(), createEvaluationPeriod: vi.fn(), updateEvaluationPeriod: vi.fn(), saveThresholds: vi.fn(),
} }));
vi.mock("../../../services/criteriaService", () => ({ criteriaService: { getCriteria: vi.fn(), createCriteria: vi.fn(), updateCriteria: vi.fn() } }));

const period = { id: "period", name: "Kỳ kiểm thử", year: 2027, phase: "SETUP", maxTotalScore: 300, publishedAt: null, selfEvalStart: "2099-11-28T03:00:00Z", selfEvalDeadline: "2099-11-28T05:00:00Z" };
const criterion = { id: "tc1", code: "TC01", name: "Tiêu chí thứ nhất", parentId: null, maxScore: 10, sortOrder: 1 };
beforeEach(() => {
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValue({ items: [period], total: 1 });
  evaluationPeriodService.updateEvaluationPeriod.mockResolvedValue(period);
  evaluationPeriodService.saveThresholds.mockResolvedValue([]);
  criteriaService.getCriteria.mockResolvedValue([criterion]);
});
afterEach(() => { Modal.destroyAll(); message.destroy(); cleanup(); vi.resetAllMocks(); });

test("lịch quá khứ chặn lưu kỳ và không chuyển sang tiêu chí", async () => {
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValue({ items: [{ ...period, selfEvalStart: "2001-11-28T03:00:00Z" }], total: 1 });
  render(<AdminConfig />);
  fireEvent.click(await screen.findByRole("button", { name: /Cấu hình/u }));
  fireEvent.click(await screen.findByRole("button", { name: /Lưu và chuyển sang Tiêu chí/u }));
  expect(await screen.findByText("Thời gian bắt đầu phải sau thời gian hiện tại")).toBeInTheDocument();
  expect(evaluationPeriodService.updateEvaluationPeriod).not.toHaveBeenCalled();
});

async function openCriteria() {
  render(<AdminConfig />);
  fireEvent.click(await screen.findByRole("button", { name: /Cấu hình/u }));
  await waitFor(() => expect(criteriaService.getCriteria).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("tab", { name: "3. Tiêu chí chấm điểm" }));
}

test("tổng điểm nháp sửa được và giữ nguyên giá trị 100 khi mở lại", async () => {
  const configured = { ...period, maxTotalScore: 100 };
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValue({ items: [configured], total: 1 });
  evaluationPeriodService.updateEvaluationPeriod.mockResolvedValue({ ...configured, maxTotalScore: 200 });
  render(<AdminConfig />);
  fireEvent.click(await screen.findByRole("button", { name: /Cấu hình/u }));
  const total = screen.getByRole("spinbutton", { name: /Tổng điểm tối đa/u });
  expect(Number(total.value)).toBe(100); expect(total).toBeEnabled();
  fireEvent.change(total, { target: { value: "200" } });
  fireEvent.click(screen.getByRole("button", { name: /Lưu và chuyển sang Tiêu chí/u }));
  await waitFor(() => expect(evaluationPeriodService.updateEvaluationPeriod).toHaveBeenCalledWith("period", expect.objectContaining({ maxTotalScore: 200 })));
});

test("thêm tiêu chí phẳng 5–15, không có ô cha, minh chứng mặc định tùy chọn", async () => {
  await openCriteria();
  fireEvent.click(await screen.findByRole("button", { name: /Thêm tiêu chí/u }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.queryByLabelText("Tiêu chí cha")).not.toBeInTheDocument();
  expect(dialog.getByLabelText("Bắt buộc minh chứng")).not.toBeChecked();
  fireEvent.change(dialog.getByLabelText("Mã tiêu chí"), { target: { value: "TC02" } });
  fireEvent.change(dialog.getByLabelText("Tên tiêu chí"), { target: { value: "Nội dung kỳ này" } });
  expect(dialog.getByLabelText("Điểm tối đa (5–15)")).toHaveAttribute("aria-valuemin", "5");
  expect(dialog.getByLabelText("Điểm tối đa (5–15)")).toHaveAttribute("aria-valuemax", "15");
  fireEvent.change(dialog.getByLabelText("Điểm tối đa (5–15)"), { target: { value: "10" } });
  fireEvent.click(dialog.getByRole("button", { name: "Lưu tiêu chí" }));
  await waitFor(() => expect(criteriaService.createCriteria).toHaveBeenCalledWith("period", expect.objectContaining({ maxScore: 10, parentId: null, evidenceRequired: false })));
});

test("sửa tiêu chí không cộng trùng điểm, tổng cấu hình không vượt 300", async () => {
  const others = Array.from({ length: 29 }, (_, i) => ({ id: `other-${i}`, code: `M${i}`, name: "Tiêu chí", parentId: null, maxScore: 10 }));
  criteriaService.getCriteria.mockResolvedValue([criterion, ...others]);
  await openCriteria();
  fireEvent.click(await screen.findByRole("button", { name: "Sửa tiêu chí TC01" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Điểm tối đa (5–15)"), { target: { value: "11" } });
  fireEvent.click(dialog.getByRole("button", { name: "Lưu tiêu chí" }));
  expect(await dialog.findByText("Tổng điểm tối đa các tiêu chí không được vượt 300 điểm")).toBeInTheDocument();
  expect(criteriaService.updateCriteria).not.toHaveBeenCalled();
  fireEvent.change(dialog.getByLabelText("Điểm tối đa (5–15)"), { target: { value: "10" } });
  fireEvent.click(dialog.getByRole("button", { name: "Lưu tiêu chí" }));
  await waitFor(() => expect(criteriaService.updateCriteria).toHaveBeenCalledWith("period", "tc1", expect.objectContaining({ maxScore: 10, parentId: null })));
});
