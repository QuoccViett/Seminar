import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import AdminRecords from "../../../pages/admin/AdminRecords";
import { evaluationPeriodService } from "../../../services/evaluationPeriodService";
import * as evaluations from "../../../services/evaluationService";

vi.mock("../../../services/evaluationPeriodService", () => ({ evaluationPeriodService: { getEvaluationPeriods: vi.fn(), getPhaseOptions: vi.fn() } }));
vi.mock("../../../services/evaluationService", () => ({ listEvaluations: vi.fn(), getReview: vi.fn(), getScoreSummary: vi.fn(), previewFinalize: vi.fn(), finalizeEvaluations: vi.fn() }));
vi.mock("../../../components/records/FeedbackPanel", () => ({ default: () => null }));
vi.mock("../../../components/records/ReviewCard", () => ({ default: ({ record, onDirtyChange, onReload }) => <>
  <button onClick={() => onDirtyChange(record.id, true)}>Sửa điểm chưa lưu</button>
  <button onClick={() => onDirtyChange(record.id, false)}>Đã lưu điểm</button>
  <button onClick={onReload}>Hoàn tất lượt chấm</button>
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

test("giai đoạn hiện tại không kích hoạt chuyển, đích hợp lệ mới mở nút và làm mới thu hồi lựa chọn cũ", async () => {
  const phaseOptions = { phase: "FIRST_REVIEW", options: [{ phase: "FIRST_REVIEW", allowed: false }, { phase: "FINAL_REVIEW", allowed: true }] };
  evaluationPeriodService.getPhaseOptions.mockResolvedValue(phaseOptions);
  render(<MemoryRouter initialEntries={["/admin/records?periodId=period"]}><AdminRecords /></MemoryRouter>);
  const selector = await screen.findByRole("combobox", { name: "Giai đoạn muốn chuyển" });
  expect(screen.getByRole("button", { name: "Chuyển giai đoạn", exact: true })).toBeDisabled();
  fireEvent.mouseDown(selector);
  fireEvent.click(await screen.findByText("Thẩm định cuối", { selector: ".phase-option-content > span" }));
  expect(screen.getByRole("button", { name: "Chuyển giai đoạn", exact: true })).toBeEnabled();
  evaluationPeriodService.getPhaseOptions.mockResolvedValue({ ...phaseOptions, options: phaseOptions.options.map((option) => ({ ...option, allowed: false })) });
  fireEvent.click(screen.getByRole("button", { name: "Làm mới" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Chuyển giai đoạn", exact: true })).toBeDisabled());
});

test("Chờ mở bổ sung dùng bộ đếm từ server và lọc đúng nhóm hồ sơ", async () => {
  evaluations.listEvaluations.mockResolvedValue({ items: [record], total: 1, reviewQueueCounts: { firstReview: 0, pendingSupplement: 3, supplementReview: 0 } });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Chờ mở bổ sung (3)" }));
  await waitFor(() => expect(evaluations.listEvaluations).toHaveBeenLastCalledWith(expect.objectContaining({ reviewQueue: "PENDING_SUPPLEMENT", page: 1 })));
  fireEvent.click(screen.getByRole("button", { name: "Chờ mở bổ sung (3)" }));
  await waitFor(() => expect(evaluations.listEvaluations).toHaveBeenLastCalledWith(expect.objectContaining({ reviewQueue: undefined, page: 1 })));
});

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

test("lối tắt dùng bộ đếm toàn kỳ và bộ lọc server, quay về trang đầu khi đổi nhóm", async () => {
  evaluations.listEvaluations.mockImplementation(async ({ reviewQueue }) => ({
    items: [{ ...record, reviewProgress: { firstReview: true, reviewed: 2, total: 2, supplementRemaining: 0 } }],
    total: reviewQueue ? 1 : 41, reviewQueueCounts: { firstReview: 31, supplementReview: 7 },
  }));
  mount();
  await screen.findByText("Đã chấm 2/2 tiêu chí");
  expect(screen.getByText("Cần xác nhận hoàn tất")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Trang 2" }));
  await waitFor(() => expect(evaluations.listEvaluations).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  const first = screen.getByRole("button", { name: "Chấm lần đầu (31)" });
  await waitFor(() => expect(first).toBeEnabled());
  fireEvent.click(first);
  await waitFor(() => expect(evaluations.listEvaluations).toHaveBeenLastCalledWith(expect.objectContaining({ reviewQueue: "FIRST_REVIEW", page: 1 })));
  expect(first).toHaveAttribute("aria-pressed", "true");
  const supplement = screen.getByRole("button", { name: "Chấm hồ sơ bổ sung (7)" });
  await waitFor(() => expect(supplement).toBeEnabled());
  fireEvent.click(supplement);
  await waitFor(() => expect(evaluations.listEvaluations).toHaveBeenLastCalledWith(expect.objectContaining({ reviewQueue: "SUPPLEMENT_REVIEW", page: 1 })));
  await waitFor(() => expect(supplement).toBeEnabled());
  fireEvent.click(supplement);
  await waitFor(() => expect(evaluations.listEvaluations).toHaveBeenLastCalledWith(expect.objectContaining({ reviewQueue: undefined, page: 1 })));
});

test("hoàn tất lượt chấm cập nhật bộ đếm và bỏ hồ sơ khỏi nhóm đang xem", async () => {
  evaluations.listEvaluations.mockResolvedValue({ items: [{ ...record, reviewProgress: { firstReview: false, reviewed: 2, total: 2, supplementRemaining: 1 } }], total: 1, reviewQueueCounts: { firstReview: 0, supplementReview: 1 } });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Chấm hồ sơ bổ sung (1)" }));
  await screen.findByText("Còn 1 tiêu chí cần chấm lại");
  expect(screen.queryByText("Cần xác nhận hoàn tất")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Thẩm định DV01" }));
  const complete = await screen.findByRole("button", { name: "Hoàn tất lượt chấm" });
  evaluations.listEvaluations.mockResolvedValue({ items: [], total: 0, reviewQueueCounts: { firstReview: 0, supplementReview: 0 } });
  fireEvent.click(complete);
  await screen.findByRole("button", { name: "Chấm hồ sơ bổ sung (0)" });
  expect(screen.queryByRole("button", { name: "Thẩm định DV01" })).not.toBeInTheDocument();
});
