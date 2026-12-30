import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import UnitDashboard from "../../../pages/unit/UnitDashboard";
import { evaluationPeriodService } from "../../../services/evaluationPeriodService";
import * as evaluations from "../../../services/evaluationService";

vi.mock("../../../services/evaluationPeriodService", () => ({ evaluationPeriodService: { getEvaluationPeriods: vi.fn(), getThresholds: vi.fn() } }));
vi.mock("../../../services/evaluationService", () => ({ listEvaluations: vi.fn(), getEvaluation: vi.fn(), getScoreSummary: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const period = { id: "period", name: "Đợt từ backend", year: 2026 };

test("dashboard đơn vị hiển thị phần trăm và tổng điểm do backend tính", async () => {
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValue({ items: [period], total: 1 });
  evaluationPeriodService.getThresholds.mockResolvedValue([]);
  evaluations.listEvaluations.mockResolvedValue({ items: [{ id: "evaluation" }], total: 1 });
  evaluations.getEvaluation.mockResolvedValue({ id: "evaluation", period, status: "DRAFT", criteriaVisible: true });
  evaluations.getScoreSummary.mockResolvedValue({ selfTotal: 42.5, maxTotalScore: 100, scoredCount: 2, leafCount: 3, progressPercent: 66.67, ratingLabel: "Chưa đạt" });
  render(<MemoryRouter><UnitDashboard /></MemoryRouter>);
  expect(await screen.findByRole("progressbar")).toHaveAttribute("aria-valuenow", "66.67");
  expect(screen.getByText("Tổng điểm tự chấm").closest(".ant-statistic")).toHaveTextContent("42.5");
  expect(evaluations.listEvaluations).toHaveBeenCalledWith({ periodId: "period", page: 1, pageSize: 10 });
});

test("chưa có hồ sơ thì hiển thị trạng thái rỗng và không dựng tổng điểm", async () => {
  evaluationPeriodService.getEvaluationPeriods.mockResolvedValue({ items: [period], total: 1 });
  evaluationPeriodService.getThresholds.mockResolvedValue([]);
  evaluations.listEvaluations.mockResolvedValue({ items: [], total: 0 });
  render(<MemoryRouter><UnitDashboard /></MemoryRouter>);
  expect(await screen.findByText("Đơn vị chưa có hồ sơ trong đợt này.")).toBeInTheDocument();
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(evaluations.getScoreSummary).not.toHaveBeenCalled();
});
