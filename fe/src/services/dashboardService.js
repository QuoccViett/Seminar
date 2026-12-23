import apiClient from "./apiClient";
import { PAGE_SIZE } from "./pagination";

export const dashboardService = {
  trend: (periodId, range, signal) => apiClient.get("/admin/dashboard/progress-trend", { params: { periodId, range }, signal }),
  /** Đọc số liệu tiến độ của một kỳ UUID, quyền và thời điểm do backend kiểm */
  getDashboardStats: (periodId, signal) => {
    return apiClient.get("/admin/dashboard", { params: { periodId }, signal });
  },
  
  /** Chỉ đọc những ô đã thẩm định và chốt để số điểm trừ không tính nhầm ô chưa duyệt */
  getCriteriaDeductions: (periodId, signal) => {
    return apiClient.get("/admin/dashboard/criteria-deductions", { params: { periodId }, signal });
  },
  /** Đọc từng hồ sơ đã chốt bị trừ ở một tiêu chí, UUID kỳ vẫn được backend kiểm lại */
  getDeductionDetail: (periodId, criterionId, signal) => apiClient.get(`/admin/dashboard/criteria-deductions/${criterionId}`, { params: { periodId }, signal }),
  /** Đọc thứ hạng do view SQL tính trên toàn kỳ, limit chỉ giới hạn số dòng hiển thị */
  getLeaderboard: (periodId, page = 1, limit = PAGE_SIZE, signal) => apiClient.get("/admin/dashboard/leaderboard", { params: { periodId, page, limit }, signal }),
  /** Đọc phổ điểm chính thức theo khoảng phần trăm và loại từ hồ sơ đã chốt */
  getScoreDistribution: (periodId, signal) => apiClient.get("/admin/dashboard/score-distribution", { params: { periodId }, signal }),
};
