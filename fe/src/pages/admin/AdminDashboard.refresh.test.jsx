import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import AdminDashboard from "./AdminDashboard";
import { dashboardService } from "../../services/dashboardService";
import { evaluationPeriodService } from "../../services/evaluationPeriodService";
import { startVisiblePolling } from "../../services/visiblePolling";

vi.mock("../../services/dashboardService", () => ({ dashboardService: { getDashboardStats: vi.fn(), getLeaderboard: vi.fn(), getScoreDistribution: vi.fn(), getCriteriaDeductions: vi.fn(), getDeductionDetail: vi.fn() } }));
vi.mock("../../services/evaluationPeriodService", () => ({ evaluationPeriodService: { getEvaluationPeriods: vi.fn() } }));
vi.mock("../../services/visiblePolling", () => ({ startVisiblePolling: vi.fn() }));

const copy = (data) => JSON.parse(JSON.stringify(data));
let overview, deductions, detail;
beforeEach(() => {
  sessionStorage.clear();
  overview = { periodId: "period", totalUnits: 21, submittedCount: 21, notSubmittedCount: 0, supplementPendingCount: 0, finalizedCount: 1, finalizedProgressPercent: 4.76, statusCounts: { FINALIZED: 1, PENDING_REVIEW: 20 }, officialResults: { totalFinalScore: 8, averageFinalScore: 8, averageFinalPercent: 80 } };
  deductions = { items: [{ criterionId: "criterion", code: "1.1", name: "Tiêu chí kiểm thử", unitsDeducted: 1, totalPointsDeducted: 2 }] };
  detail = { items: [{ evaluationId: "deducted", unitName: "Đơn vị điểm trừ", selfScore: 10, adminScore: 8, pointsDeducted: 2 }] };
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValue({ items: [{ id: "period", name: "Kỳ kiểm thử", year: 2026 }], total: 1 });
  dashboardService.getDashboardStats.mockImplementation(async () => copy(overview));
  dashboardService.getLeaderboard.mockImplementation(async (_, page) => ({ total: 21, items: [{ evaluationId: `rank-${page}`, rank: (page - 1) * 10 + 1, unitName: `Đơn vị trang ${page}`, selfTotal: 8, currentTotal: 8, isFinal: false, status: "PENDING_REVIEW" }] }));
  dashboardService.getScoreDistribution.mockResolvedValue({ finalizedCount: 1, buckets: [], items: [] });
  dashboardService.getCriteriaDeductions.mockImplementation(async () => copy(deductions));
  dashboardService.getDeductionDetail.mockImplementation(async () => copy(detail));
  startVisiblePolling.mockImplementation((load) => { void load(); return vi.fn(); });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const poll = () => startVisiblePolling.mock.calls.at(-1)[0]();
const mount = () => render(<MemoryRouter><AdminDashboard /></MemoryRouter>);

test("cập nhật nền không bật loading, không mất trang 2 hoặc phần chi tiết đang mở", async () => {
  mount();
  await screen.findByText("Đơn vị trang 1");
  fireEvent.click(screen.getByRole("button", { name: "Trang 2", exact: true }));
  await screen.findByText("Đơn vị trang 2");
  const row = screen.getByText("Tiêu chí kiểm thử").closest("tr");
  fireEvent.click(within(row).getByRole("button"));
  const detailNode = await screen.findByText("Đơn vị điểm trừ");
  const progressNode = screen.getByLabelText("Tiến độ chốt hồ sơ");
  let complete;
  dashboardService.getDashboardStats.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
  let pending;
  await act(async () => { pending = poll(); });
  expect(screen.queryByText("Đang tải dashboard")).toBeNull();
  expect(document.querySelector(".ant-spin-spinning")).toBeNull();
  expect(screen.getByText("Đơn vị trang 2")).toBeInTheDocument();
  // Dữ liệu mới có cùng giá trị nhưng đảo thứ tự khóa vẫn không thay bảng/biểu đồ.
  await act(async () => { complete(Object.fromEntries(Object.entries(overview).reverse())); await pending; });
  expect(screen.getByLabelText("Tiến độ chốt hồ sơ")).toBe(progressNode);
  expect(screen.getByText("Đơn vị điểm trừ")).toBe(detailNode);
  expect(screen.getByRole("button", { name: "Trang 2", exact: true })).toHaveAttribute("aria-current", "page");
  expect(dashboardService.getDeductionDetail).toHaveBeenCalledTimes(1);
});

test("dữ liệu thay đổi cập nhật tại chỗ và làm mới chi tiết đang mở", async () => {
  mount();
  await screen.findByText("Đơn vị trang 1");
  fireEvent.click(within(screen.getByText("Tiêu chí kiểm thử").closest("tr")).getByRole("button"));
  const detailNode = await screen.findByText("Đơn vị điểm trừ");
  const progressNode = screen.getByLabelText("Tiến độ chốt hồ sơ");
  overview = { ...overview, finalizedCount: 2, finalizedProgressPercent: 9.52 };
  deductions.items[0].totalPointsDeducted = 3;
  detail.items[0].adminScore = 7; detail.items[0].pointsDeducted = 3;
  await act(async () => { await poll(); });
  await waitFor(() => expect(progressNode).toHaveAttribute("aria-valuenow", "9.52"));
  await waitFor(() => expect(dashboardService.getDeductionDetail).toHaveBeenCalledTimes(2));
  expect(screen.getByText("Đơn vị điểm trừ")).toBe(detailNode);
  await waitFor(() => expect(within(detailNode.closest("tr")).getByText("3", { exact: true })).toBeInTheDocument());
  expect(screen.queryByText("Đang tải dashboard")).toBeNull();
});

test("lỗi cập nhật nền giữ dữ liệu gần nhất và lần thành công sau tự xóa lỗi", async () => {
  mount();
  const rankingNode = await screen.findByText("Đơn vị trang 1");
  dashboardService.getDashboardStats.mockRejectedValueOnce(new Error("Không thể cập nhật dashboard"));
  await act(async () => { expect(await poll()).toBe(false); });
  expect(screen.getByText("Không thể cập nhật dashboard")).toBeInTheDocument();
  expect(screen.getByText("Đơn vị trang 1")).toBe(rankingNode);
  await act(async () => { await poll(); });
  expect(screen.queryByText("Không thể cập nhật dashboard")).toBeNull();
  expect(screen.getByText("Đơn vị trang 1")).toBe(rankingNode);
});
