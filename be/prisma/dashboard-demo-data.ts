/** Điểm chính thức có cả cận xếp loại, đồng hạng, điểm 0 và điểm tối đa. */
export const dashboardProfiles = [
  { status: "FINALIZED", percent: 100 },
  { status: "FINALIZED", percent: 85.01 },
  { status: "FINALIZED", percent: 85 },
  { status: "FINALIZED", percent: 85 },
  { status: "FINALIZED", percent: 65 },
  { status: "FINALIZED", percent: 64.99 },
  { status: "FINALIZED", percent: 50 },
  { status: "FINALIZED", percent: 49.99 },
  { status: "FINALIZED", percent: 0 },
  { status: "DRAFT", percent: 42 },
  { status: "PENDING_REVIEW", percent: 91 },
  { status: "PENDING_REVIEW", percent: 73 },
  { status: "SUPPLEMENT_REQUESTED", percent: 68 },
  { status: "SUPPLEMENT_SUBMITTED", percent: 82 },
  { status: "SUPPLEMENT_EXPIRED", percent: 46 },
] as const;

export const dashboardCriteria = [
  "Quán triệt nghị quyết và chủ trương",
  "Giáo dục chính trị, tư tưởng",
  "Tuyên truyền pháp luật",
  "Học tập và làm theo tư tưởng, đạo đức Hồ Chí Minh",
  "Nắm bắt tình hình đoàn viên",
  "Tổ chức sinh hoạt chuyên đề",
  "Hoạt động tình nguyện vì cộng đồng",
  "Công trình thanh niên",
  "Chăm lo gia đình chính sách",
  "Bảo vệ môi trường và cảnh quan",
  "Tham gia xây dựng văn minh đô thị",
  "Hỗ trợ thanh thiếu nhi có hoàn cảnh khó khăn",
  "Sáng kiến cải tiến nghiệp vụ",
  "Ứng dụng công nghệ thông tin",
  "Thực hiện chuyển đổi số",
  "Bồi dưỡng kỹ năng cho đoàn viên",
  "Nâng cao chất lượng sinh hoạt chi đoàn",
  "Quản lý hồ sơ đoàn viên",
  "Phát triển đoàn viên mới",
  "Giới thiệu đoàn viên ưu tú",
  "Đánh giá chất lượng tổ chức Đoàn",
  "Công tác kiểm tra và giám sát",
  "Thực hiện quy chế làm việc",
  "Quản lý và sử dụng kinh phí",
  "Phối hợp với tổ chức đoàn thể",
  "Tham mưu cấp ủy và lãnh đạo đơn vị",
  "Tổ chức hoạt động văn hóa, thể thao",
  "Biểu dương điển hình tiên tiến",
  "Thực hiện chế độ thông tin, báo cáo",
  "Lưu trữ và cung cấp minh chứng",
].map((name, index) => ({
  code: `TC${String(index + 1).padStart(2, "0")}`,
  name,
  maxScore: [15, 10, 5][index % 3]!,
  sortOrder: index + 1,
}));

export const dashboardThresholds = [
  { rating: "EXCELLENT", label: "Hoàn thành xuất sắc nhiệm vụ", minPercent: 85, minExclusive: true, color: "#16a34a" },
  { rating: "GOOD", label: "Hoàn thành tốt nhiệm vụ", minPercent: 65, minExclusive: false, color: "#2563eb" },
  { rating: "PASS", label: "Hoàn thành nhiệm vụ", minPercent: 50, minExclusive: false, color: "#d97706" },
  { rating: "FAIL", label: "Không hoàn thành nhiệm vụ", minPercent: 0, minExclusive: false, color: "#dc2626" },
];

/** Phân phối theo đơn vị 0,01 điểm để tổng từng lá khớp tuyệt đối cả mốc 85,01%. */
export function dashboardScores(percent: number) {
  const targetCents = Math.round(percent * 300);
  const scores = dashboardCriteria.map((criterion) => Math.floor(targetCents * criterion.maxScore / 300));
  let remainder = targetCents - scores.reduce((sum, score) => sum + score, 0);
  for (let index = 0; remainder > 0; index = (index + 1) % scores.length) {
    if (scores[index]! < dashboardCriteria[index]!.maxScore * 100) {
      scores[index]! += 1;
      remainder -= 1;
    }
  }
  return scores.map((score) => score / 100);
}
