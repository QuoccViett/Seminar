import apiClient from "./apiClient";
import { PAGE_SIZE } from "./pagination";

export const dashboardService = {
  /** Đọc số liệu tiến độ của một kỳ UUID, quyền và thời điểm do backend kiểm */
  getDashboardStats: (periodId) => {
    return apiClient.get("/admin/dashboard", { params: { periodId } });
  },
  
  /** Chỉ đọc những ô đã thẩm định và chốt để số điểm trừ không tính nhầm ô chưa duyệt */
  getCriteriaDeductions: (periodId) => {
    return apiClient.get("/admin/dashboard/criteria-deductions", { params: { periodId } });
  },
  /** Đọc từng hồ sơ đã chốt bị trừ ở một tiêu chí, UUID kỳ vẫn được backend kiểm lại */
  getDeductionDetail: (periodId, criterionId) => apiClient.get(`/admin/dashboard/criteria-deductions/${criterionId}`, { params: { periodId } }),
  /** Đọc thứ hạng do view SQL tính trên toàn kỳ, limit chỉ giới hạn số dòng hiển thị */
  getLeaderboard: (periodId, page = 1) => apiClient.get("/admin/dashboard/leaderboard", { params: { periodId, page, limit: PAGE_SIZE } }),
  /** Đọc phổ điểm chính thức theo khoảng phần trăm và loại từ hồ sơ đã chốt */
  getScoreDistribution: (periodId) => apiClient.get("/admin/dashboard/score-distribution", { params: { periodId } }),
};
