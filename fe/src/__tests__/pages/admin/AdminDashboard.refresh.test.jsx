import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import AdminDashboard from "../../../pages/admin/AdminDashboard";
import { dashboardService } from "../../../services/dashboardService";
import { evaluationPeriodService } from "../../../services/evaluationPeriodService";
import { startVisiblePolling } from "../../../services/visiblePolling";

vi.mock("../../../services/dashboardService", () => ({ dashboardService: { trend: vi.fn(async () => ({ points: [] })), getDashboardStats: vi.fn(), getLeaderboard: vi.fn(), getScoreDistribution: vi.fn(), getCriteriaDeductions: vi.fn(), getDeductionDetail: vi.fn() } }));
vi.mock("../../../services/evaluationPeriodService", () => ({ evaluationPeriodService: { getEvaluationPeriods: vi.fn() } }));
vi.mock("../../../services/visiblePolling", () => ({ startVisiblePolling: vi.fn() }));

const copy = (data) => JSON.parse(JSON.stringify(data));
let overview, deductions, detail, rows, stop;
beforeEach(() => {
  sessionStorage.clear();
  overview = { periodId: "period", totalUnits: 21, submittedCount: 21, notSubmittedCount: 0, supplementPendingCount: 0, finalizedCount: 1, finalizedProgressPercent: 4.76, statusCounts: { FINALIZED: 1, PENDING_REVIEW: 20 }, officialResults: { totalFinalScore: 8, averageFinalScore: 8, averageFinalPercent: 80 } };
  deductions = { items: [{ criterionId: "criterion", code: "1.1", name: "Tiêu chí kiểm thử", unitsDeducted: 1, eligibleUnits: 2, percent: 50, totalPointsDeducted: 2 }] };
  detail = { items: [{ evaluationId: "deducted", unitName: "Đơn vị điểm trừ", selfScore: 10, adminScore: 8, pointsDeducted: 2 }] };
  rows = Array.from({ length: 21 }, (_, index) => ({ evaluationId: `rank-${index}`, rank: index + 1, scoreRank: index + 1, unitName: `Đơn vị ${String(index + 1).padStart(2, "0")}`, selfTotal: 21 - index, currentTotal: 21 - index, isFinal: false, hasScore: true, status: "PENDING_REVIEW" }));
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValue({ items: [{ id: "period", name: "Kỳ kiểm thử", year: 2026 }], total: 1 });
  dashboardService.getDashboardStats.mockImplementation(async () => copy(overview));
  dashboardService.getLeaderboard.mockImplementation(async () => ({ total: rows.length, items: copy(rows) }));
  dashboardService.getScoreDistribution.mockResolvedValue({ finalizedCount: 1, buckets: [], items: [] });
  dashboardService.getCriteriaDeductions.mockImplementation(async () => copy(deductions));
  dashboardService.getDeductionDetail.mockImplementation(async () => copy(detail));
  stop = vi.fn();
  startVisiblePolling.mockReturnValue(stop);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const poll = () => startVisiblePolling.mock.calls.at(-1)[0]();
const mount = () => render(<MemoryRouter><AdminDashboard /></MemoryRouter>);
const tab = (name) => fireEvent.click(screen.getByText(name, { exact: true }));
const panel = () => document.querySelector('[role="tabpanel"]:not([aria-hidden="true"])');

test("chỉ poll khi mở xếp hạng, giữ trang, tìm kiếm và bốn thẻ qua cập nhật nền/chuyển tab", async () => {
  mount();
  await screen.findByText("Đơn vị 01");
  expect(startVisiblePolling).not.toHaveBeenCalled();
  const summary = screen.getByLabelText("Thống kê tổng quan");
  tab("Bảng xếp hạng");
  expect(startVisiblePolling).toHaveBeenCalledWith(expect.any(Function), { intervalMs: 30000, immediate: false });
  fireEvent.click(within(panel()).getByTitle("2"));
  expect(within(panel()).getByText("Đơn vị 11")).toBeInTheDocument();
  const progressNode = screen.getByLabelText("Tiến độ chốt hồ sơ");
  let complete, pending;
  dashboardService.getDashboardStats.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
  await act(async () => { pending = poll(); });
  expect(document.querySelector(".ant-spin-spinning")).toBeNull();
  await act(async () => { complete(copy(overview)); await pending; });
  expect(screen.getByLabelText("Thống kê tổng quan")).toBe(summary);
  expect(screen.getByLabelText("Tiến độ chốt hồ sơ")).toBe(progressNode);
  expect(within(panel()).getByText("Đơn vị 11")).toBeInTheDocument();
  const calls = dashboardService.getLeaderboard.mock.calls.length;
  tab("Phân tích");
  expect(stop).toHaveBeenCalledOnce();
  tab("Bảng xếp hạng");
  expect(dashboardService.getLeaderboard).toHaveBeenCalledTimes(calls);
  expect(within(panel()).getByText("Đơn vị 11")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Tìm đơn vị trong bảng xếp hạng"), { target: { value: "don vi 21" } });
  const row = within(panel()).getByText("Đơn vị 21").closest("tr");
  expect(within(row).getAllByText("21")).toHaveLength(2);
  tab("Tiến độ"); tab("Bảng xếp hạng");
  expect(screen.getByLabelText("Tìm đơn vị trong bảng xếp hạng")).toHaveValue("don vi 21");
});

test("cập nhật tại chỗ làm mới chi tiết tiêu chí khi dữ liệu thay đổi", async () => {
  mount(); await screen.findByText("Đơn vị 01");
  tab("Bảng xếp hạng"); tab("Phân tích");
  fireEvent.click(screen.getByText("Tiêu chí kiểm thử", { exact: true }).closest("tr").querySelector("button"));
  const detailNode = await screen.findByText("Đơn vị điểm trừ");
  const progressNode = screen.getByLabelText("Tiến độ chốt hồ sơ");
  tab("Bảng xếp hạng");
  overview = { ...overview, finalizedCount: 2, finalizedProgressPercent: 9.52 };
  deductions.items[0].totalPointsDeducted = 3;
  detail.items[0].adminScore = 7; detail.items[0].pointsDeducted = 3;
  await act(async () => { await poll(); });
  await waitFor(() => expect(progressNode).toHaveAttribute("aria-valuenow", "9.52"));
  await waitFor(() => expect(dashboardService.getDeductionDetail).toHaveBeenCalledTimes(2));
  expect(screen.getByText("Đơn vị điểm trừ")).toBe(detailNode);
  expect(within(detailNode.closest("tr")).getByText("3", { exact: true })).toBeInTheDocument();
});

test("lỗi một API giữ dữ liệu gần nhất và không làm mất các tab khác", async () => {
  mount(); await screen.findByText("Đơn vị 01"); tab("Bảng xếp hạng");
  const rankingNode = within(panel()).getByText("Đơn vị 01");
  dashboardService.getLeaderboard.mockRejectedValueOnce(new Error("Không thể cập nhật xếp hạng"));
  await act(async () => { expect(await poll()).toBe(false); });
  expect(within(panel()).getByText("Không thể cập nhật xếp hạng")).toBeInTheDocument();
  expect(within(panel()).getByText("Đơn vị 01")).toBe(rankingNode);
  await act(async () => { await poll(); });
  expect(screen.queryByText("Không thể cập nhật xếp hạng")).toBeNull();
  expect(within(panel()).getByText("Đơn vị 01")).toBe(rankingNode);
});

test("đổi kỳ hủy request trước và bỏ phản hồi đến sai thứ tự", async () => {
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValue({ items: [{ id: "period", name: "Kỳ một", year: 2026 }, { id: "next", name: "Kỳ hai", year: 2027 }] });
  let complete;
  dashboardService.getDashboardStats.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
  const view = mount();
  await waitFor(() => expect(dashboardService.getDashboardStats).toHaveBeenCalled());
  const previousSignal = dashboardService.getDashboardStats.mock.calls[0][1];
  fireEvent.mouseDown(screen.getByLabelText("Chọn kỳ đánh giá"));
  fireEvent.click(await screen.findByText("Kỳ hai (2027)"));
  await screen.findByText("Đơn vị 01");
  expect(previousSignal.aborted).toBe(true);
  await act(async () => { complete({ ...overview, totalUnits: 999 }); });
  expect(screen.queryByText("999")).toBeNull();
  view.unmount();
  expect(dashboardService.getDashboardStats.mock.calls.at(-1)[1].aborted).toBe(true);
});
