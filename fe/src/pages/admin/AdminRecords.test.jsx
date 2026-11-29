import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import AdminRecords from "./AdminRecords";
import { evaluationPeriodService } from "../../services/evaluationPeriodService";
import * as evaluations from "../../services/evaluationService";

vi.mock("../../services/evaluationPeriodService", () => ({ evaluationPeriodService: { getEvaluationPeriods: vi.fn(), getPhaseOptions: vi.fn() } }));
vi.mock("../../services/evaluationService", () => ({ listEvaluations: vi.fn(), getReview: vi.fn(), getScoreSummary: vi.fn(), previewFinalize: vi.fn(), finalizeEvaluations: vi.fn() }));
vi.mock("../../components/records/FeedbackPanel", () => ({ default: () => null }));
vi.mock("../../components/records/ReviewCard", () => ({ default: ({ record, onDirtyChange }) => <>
  <button onClick={() => onDirtyChange(record.id, true)}>Sửa điểm chưa lưu</button>
  <button onClick={() => onDirtyChange(record.id, false)}>Đã lưu điểm</button>
</> }));

const record = { id: "evaluation", period: { id: "period", name: "Kỳ kiểm thử", phase: "FINAL_REVIEW" }, unit: { id: "unit", code: "DV01", name: "Đơn vị kiểm thử" }, status: "PENDING_REVIEW", permissions: { canFinalize: true } };
const upperButton = () => screen.getByRole("button", { name: /Xem trước và chốt đã chọn/u });
const checkbox = (name = record.unit.name) => within(screen.getByText(name).closest("tr")).getByRole("checkbox");
const mount = () => render(<MemoryRouter><AdminRecords /></MemoryRouter>);

beforeEach(() => {
  sessionStorage.clear();
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValue({ items: [record.period], total: 1 });
  evaluationPeriodService.getPhaseOptions.mockResolvedValue({ phase: "FINAL_REVIEW", options: [] });
  evaluations.listEvaluations.mockResolvedValue({ items: [record], total: 1 });
  evaluations.getReview.mockResolvedValue(record);
  evaluations.getScoreSummary.mockResolvedValue({});
  evaluations.previewFinalize.mockResolvedValue({ results: [{ evaluationId: record.id, ok: true, data: { canFinalize: true, unitName: record.unit.name } }] });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

test.each(["SETUP", "SELF_EVAL", "FIRST_REVIEW", "SUPPLEMENT", "CLOSED"])("khóa chọn và nút chốt phía trên khi kỳ ở %s", async (phase) => {
  evaluations.listEvaluations.mockResolvedValue({ items: [{ ...record, period: { ...record.period, phase }, permissions: { canFinalize: false } }], total: 1 });
  mount();
  await screen.findByText(record.unit.name);
  expect(checkbox()).toBeDisabled();
  expect(upperButton()).toBeDisabled();
  fireEvent.click(upperButton());
  expect(evaluations.previewFinalize).not.toHaveBeenCalled();
});

test.each(["FINALIZED", "DRAFT", "SUPPLEMENT_REQUESTED"])("khóa hồ sơ %s dù đã đến thẩm định cuối", async (status) => {
  evaluations.listEvaluations.mockResolvedValue({ items: [{ ...record, status, permissions: { canFinalize: false } }], total: 1 });
  mount();
  await screen.findByText(record.unit.name);
  expect(checkbox()).toBeDisabled();
  expect(upperButton()).toBeDisabled();
});

test("chỉ gọi xem trước sau khi chọn hồ sơ có quyền chốt từ API", async () => {
  mount();
  await screen.findByText(record.unit.name);
  expect(upperButton()).toBeDisabled();
  fireEvent.click(checkbox());
  expect(upperButton()).toBeEnabled();
  fireEvent.click(upperButton());
  await waitFor(() => expect(evaluations.previewFinalize).toHaveBeenCalledWith([record.id]));
});

test("làm mới hồ sơ đã chốt phải khóa nút trên và bỏ lựa chọn cũ", async () => {
  mount();
  await screen.findByText(record.unit.name);
  fireEvent.click(checkbox());
  expect(upperButton()).toBeEnabled();
  evaluations.listEvaluations.mockResolvedValue({ items: [{ ...record, status: "FINALIZED", permissions: { canFinalize: false } }], total: 1 });
  fireEvent.click(screen.getByRole("button", { name: "Làm mới" }));
  await waitFor(() => expect(checkbox()).toBeDisabled());
  expect(upperButton()).toBeDisabled();
  await waitFor(() => expect(upperButton()).toHaveTextContent("(0)"));
  expect(evaluations.previewFinalize).not.toHaveBeenCalled();
});

test("tải lại danh sách thất bại phải khóa nút chốt và xóa lựa chọn cũ", async () => {
  mount();
  await screen.findByText(record.unit.name);
  fireEvent.click(checkbox());
  evaluations.listEvaluations.mockRejectedValue(new Error("Không thể tải danh sách hồ sơ"));
  fireEvent.click(screen.getByRole("button", { name: "Làm mới" }));
  await screen.findByText("Không thể tải danh sách hồ sơ");
  expect(upperButton()).toBeDisabled();
  expect(upperButton()).toHaveTextContent("(0)");
});

test("nút trên khóa khi hồ sơ đang chọn còn nháp điểm, mở lại sau khi lưu", async () => {
  mount();
  await screen.findByText(record.unit.name);
  fireEvent.click(checkbox());
  fireEvent.click(screen.getByRole("button", { name: "Thẩm định DV01" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sửa điểm chưa lưu" }));
  expect(upperButton()).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Đã lưu điểm" }));
  await waitFor(() => expect(upperButton()).toBeEnabled());
});

test("giữ quyền và các ID đã chọn qua phân trang", async () => {
  const other = { ...record, id: "other", unit: { ...record.unit, code: "DV02", name: "Đơn vị trang hai" } };
  evaluations.listEvaluations.mockImplementation(async ({ page }) => ({ items: [page === 1 ? record : other], total: 21 }));
  mount();
  await screen.findByText(record.unit.name);
  fireEvent.click(checkbox());
  fireEvent.click(screen.getByRole("button", { name: "Trang 2" }));
  await screen.findByText(other.unit.name);
  fireEvent.click(checkbox(other.unit.name));
  fireEvent.click(upperButton());
  await waitFor(() => expect(evaluations.previewFinalize).toHaveBeenCalledWith([record.id, other.id]));
});
