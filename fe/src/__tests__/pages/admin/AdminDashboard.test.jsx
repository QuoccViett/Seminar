import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import AdminDashboard from "../../../pages/admin/AdminDashboard";
import ProgressTrend from "../../../pages/admin/ProgressTrend";
import { dashboardService } from "../../../services/dashboardService";
import { evaluationPeriodService } from "../../../services/evaluationPeriodService";

vi.mock("../../../services/dashboardService", () => ({ dashboardService: { trend: vi.fn(async () => ({ points: [] })), getDashboardStats: vi.fn(), getLeaderboard: vi.fn(), getScoreDistribution: vi.fn(), getCriteriaDeductions: vi.fn(), getDeductionDetail: vi.fn() } }));
vi.mock("../../../services/evaluationPeriodService", () => ({ evaluationPeriodService: { getEvaluationPeriods: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); sessionStorage.clear(); });

/** Kiểm giao diện lấy đúng UUID kỳ và hiển thị trạng thái tạm tính từ API
 * Mock chỉ cô lập component; kiểm HTTP/PostgreSQL thật nằm trong vc14.dashboard.test.ts
 */
test("dashboard dùng số liệu API và đánh dấu thứ hạng chưa chốt", async () => {
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValue({ items: [{ id: "period-uuid", name: "Kỳ kiểm thử", year: 2026, publishedAt: "2026-01-01" }] });
  dashboardService.getDashboardStats.mockResolvedValue({ totalUnits: 1, submittedCount: 1, notSubmittedCount: 0, supplementPendingCount: 0, finalizedCount: 0, finalizedProgressPercent: 0, progressPercent: 100, statusCounts: { PENDING_REVIEW: 1 }, officialResults: { totalFinalScore: 0, averageFinalScore: 0, averageFinalPercent: 0 } });
  dashboardService.getLeaderboard.mockResolvedValue({ totalUnits: 3, items: [
    { evaluationId: "eval-uuid", rank: 1, unitName: "Đơn vị API", selfTotal: 80, currentTotal: 80, ratingLabel: "Tốt", ratingColor: "#123456", isFinal: false, status: "PENDING_REVIEW" },
    { evaluationId: "eval-light", rank: 2, unitName: "Đơn vị màu sáng", ratingLabel: "Nhãn kỳ riêng", ratingColor: "#FFF4DA", isFinal: true, status: "FINALIZED" },
    { evaluationId: "eval-unrated", rank: 3, unitName: "Đơn vị chưa xếp loại", ratingLabel: null, ratingColor: null, isFinal: true, status: "FINALIZED" },
  ] });
  dashboardService.getScoreDistribution.mockResolvedValue({ finalizedCount: 1, items: [{ rating: "GOOD", label: "Tốt", rangeLabel: "Từ 70% đến 90%", color: "#123456", count: 1, percent: 100 }], buckets: [{ key: "0-50", label: "Dưới 50%", count: 0, percent: 0 }, { key: "65-85", label: "Từ 65% đến 85%", count: 1, percent: 100 }] });
  dashboardService.getCriteriaDeductions.mockResolvedValue({ items: [] });
  render(<MemoryRouter><AdminDashboard /></MemoryRouter>);
  await screen.findByText("Đơn vị API");
  expect(document.querySelectorAll('[role="tab"]')).toHaveLength(3);
  expect(screen.getByText("Tiến độ", { exact: true }).closest('[role="tab"]')).toHaveAttribute("aria-selected", "true");
  const summary = screen.getByLabelText("Thống kê tổng quan");
  expect(summary.querySelectorAll(".ant-statistic")).toHaveLength(4);
  fireEvent.click(screen.getByText("Bảng xếp hạng", { exact: true }));
  expect(screen.getByText("Tạm tính")).toBeInTheDocument();
  const ratingTags = screen.getAllByText("Tốt");
  expect(ratingTags).toHaveLength(1);
  for (const tag of ratingTags) {
    expect(tag).toHaveClass("ant-tag");
    expect(tag.style.backgroundColor).toBe("rgb(18, 52, 86)");
    expect(tag.style.color).toBe("rgb(255, 255, 255)");
  }
  expect(screen.getByText("Nhãn kỳ riêng").style.backgroundColor).toBe("rgb(255, 244, 218)");
  expect(screen.getByText("Nhãn kỳ riêng").style.color).toBe("rgb(0, 0, 0)");
  expect(screen.getByText("Chưa xếp loại")).toHaveClass("ant-tag");
  expect(screen.getByText("Chưa xếp loại").style.backgroundColor).toBe("");
  await waitFor(() => expect(dashboardService.getLeaderboard).toHaveBeenCalledWith("period-uuid", 1, 100, expect.any(AbortSignal)));
  expect(screen.getByLabelText("Tiến độ chốt hồ sơ")).toHaveAttribute("aria-valuenow", "0");
  fireEvent.click(screen.getByText("Phân tích", { exact: true }));
  expect(screen.getByLabelText("Thống kê tổng quan")).toBe(summary);
  const chart = screen.getByLabelText("Biểu đồ cột phổ điểm hồ sơ đã chốt");
  expect(within(chart).getByLabelText("Dưới 50%: 0 đơn vị (0%)")).toBeInTheDocument();
  expect(within(chart).getByLabelText("Từ 65% đến 85%: 1 đơn vị (100%)")).toBeInTheDocument();
  expect(screen.getByText("Hoàn thành tốt nhiệm vụ")).toBeInTheDocument();
  expect(screen.getByText("Từ 70% đến 90%")).toBeInTheDocument();
  expect(dashboardService.getDashboardStats).toHaveBeenCalledTimes(1);
  expect(dashboardService.getLeaderboard).toHaveBeenCalledTimes(1);
});

/** Kỳ rỗng và lỗi mạng là hai trạng thái khác nhau, không được hiển thị số 0 như dữ liệu thật */
test("dashboard phân biệt chưa có kỳ với lỗi tải kỳ", async () => {
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValueOnce({ items: [] });
  const empty = render(<MemoryRouter><AdminDashboard /></MemoryRouter>);
  await screen.findByText("Chưa có kỳ đánh giá");
  expect(dashboardService.getDashboardStats).not.toHaveBeenCalled();
  empty.unmount();
  evaluationPeriodService.getEvaluationPeriods.mockRejectedValueOnce(new Error("Không thể tải danh sách kỳ"));
  render(<MemoryRouter><AdminDashboard /></MemoryRouter>);
  await screen.findByText("Không thể tải danh sách kỳ");
  expect(screen.queryByText("Chưa có kỳ đánh giá")).toBeNull();
});

test("biểu đồ lũy kế giữ mốc đầu, mốc cuối và bảng đủ ngày khi đổi khoảng thống kê", async () => {
  const points = Array.from({ length: 30 }, (_, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, "0")}`,
    submittedAt: i + 10, firstReviewedAt: i + 3, finalizedAt: i,
  }));
  dashboardService.trend.mockResolvedValueOnce({ points: points.slice(-7) }).mockResolvedValueOnce({ points });
  render(<ProgressTrend periodId="period" active refresh={0} />);
  const figure = await screen.findByRole("figure");
  expect(within(figure).getByRole("button", { name: /^24\/12\/2026/ })).toBeInTheDocument();
  fireEvent.click(screen.getByText("30 ngày"));
  const first = await screen.findByRole("button", { name: /^01\/12\/2026/ });
  expect(dashboardService.trend).toHaveBeenLastCalledWith("period", "30d", expect.any(AbortSignal));
  const summary = screen.getByLabelText("Tóm tắt tiến độ theo ngày");
  expect(summary).toHaveTextContent("Lũy kế đến 30/12/2026");
  fireEvent.click(first);
  expect(summary).toHaveTextContent("Lũy kế đến 01/12/2026");
  expect(within(summary).getByText("10")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Bảng số liệu theo ngày"));
  expect(screen.getByLabelText("Số hồ sơ theo ngày").querySelectorAll("tbody tr")).toHaveLength(30);
});

const dailyPoints = (values) => values.map(([submittedAt, firstReviewedAt, finalizedAt], i) => ({
  date: `2026-12-${17 + i}`, submittedAt, firstReviewedAt, finalizedAt,
}));

test.each([
  [3, [1, 3, 0], ["33,33%", "100%", "0%"]],
  [15, [14, 15, 9], ["93,33%", "100%", "60%"]],
])("không vẽ lại cùng số lũy kế suốt 7 ngày cho kỳ có %i hồ sơ", async (total, counts, shares) => {
  dashboardService.trend.mockResolvedValueOnce({ points: dailyPoints(Array(7).fill(counts)) });
  render(<ProgressTrend periodId="period" active refresh={0} totalUnits={total} />);
  const figure = await screen.findByRole("figure", { name: "So sánh các mốc xử lý hồ sơ" });
  expect(within(figure).queryAllByRole("button")).toHaveLength(0);
  expect(figure).toHaveTextContent("Lũy kế đến 23/12/2026");
  for (const share of shares) expect(within(figure).getByText(share)).toBeInTheDocument();
  expect(screen.getByLabelText("Số hồ sơ theo ngày").querySelectorAll("tbody tr")).toHaveLength(7);
});

test("kỳ đóng mở cả kỳ, bỏ ngày lặp và không vẽ đường chốt nằm ngang", async () => {
  const points = dailyPoints([[0, 0, 0], [1, 0, 0], [1, 0, 0], [3, 2, 0], [3, 2, 0]]);
  dashboardService.trend.mockResolvedValueOnce({ points });
  render(<ProgressTrend periodId="closed" active closed totalUnits={3} refresh={0} />);
  const figure = await screen.findByRole("figure", { name: "Biểu đồ cột tiến độ hồ sơ lũy kế" });
  expect(dashboardService.trend).toHaveBeenCalledWith("closed", "all", expect.any(AbortSignal));
  expect(within(figure).getAllByRole("button")).toHaveLength(2);
  expect(within(figure).getByText("18/12")).toBeInTheDocument();
  expect(within(figure).getByText("20/12")).toBeInTheDocument();
  expect(figure.querySelector("path")).toBeNull();
  expect(screen.getByLabelText("Số hồ sơ theo ngày").querySelectorAll("tbody tr")).toHaveLength(5);
});

test("kỳ chưa có hoạt động không hiển thị biểu đồ bằng không", async () => {
  dashboardService.trend.mockResolvedValueOnce({ points: dailyPoints([[0, 0, 0], [0, 0, 0]]) });
  render(<ProgressTrend periodId="empty" active totalUnits={0} refresh={0} />);
  await screen.findByText("Chưa ghi nhận hồ sơ tự nộp, thẩm định hoặc chốt.");
  expect(screen.queryByRole("figure")).toBeNull();
});
