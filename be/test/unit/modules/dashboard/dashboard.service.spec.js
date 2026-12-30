import assert from "node:assert/strict";
import { test } from "node:test";
import { Prisma } from "../../../../src/generated/prisma/client.ts";
import { DashboardService } from "../../../../src/modules/dashboard/dashboard.service.ts";

const period = {
  id: "11111111-1111-4111-8111-111111111111",
  year: 2026,
  name: "Đợt thi đua năm 2026",
  phase: "FIRST_REVIEW",
  maxTotalScore: new Prisma.Decimal(300),
};

/** Tạo Prisma stub tối thiểu để kiểm công thức và shape; HTTP/PostgreSQL được kiểm ở bộ VC14 riêng */
function makeService(overrides = {}) {
  const calls = { criterionScoreFindMany: [] };
  const prisma = {
    evaluationPeriod: {
      findUnique: async () => period,
    },
    evaluation: {
      count: async () => 2,
      findMany: async ({ select, where }) => select._count ? (where.id.in).map((id) => ({ id, updatedAt: new Date("2026-01-15T08:00:00Z"), _count: { criterionScores: 1 } })) : [{ finalPercent: new Prisma.Decimal(90) }, { finalPercent: new Prisma.Decimal(80) }],
      groupBy: async ({ by }) => {
        if (by[0] === "status") {
          return [
            { status: "DRAFT", _count: { _all: 2 } },
            { status: "PENDING_REVIEW", _count: { _all: 4 } },
            { status: "SUPPLEMENT_REQUESTED", _count: { _all: 1 } },
            { status: "SUPPLEMENT_SUBMITTED", _count: { _all: 1 } },
            { status: "FINALIZED", _count: { _all: 2 } },
          ];
        }

        return [
          { finalRating: "EXCELLENT", _count: { _all: 1 } },
          { finalRating: "GOOD", _count: { _all: 1 } },
        ];
      },
      aggregate: async () => ({
        _count: { _all: 2 },
        _sum: { finalScore: new Prisma.Decimal(510) },
        _avg: {
          finalScore: new Prisma.Decimal(255),
          finalPercent: new Prisma.Decimal(85),
        },
      }),
    },
    ratingThreshold: {
      findMany: async () => [
        { rating: "EXCELLENT", label: "Xuất sắc", color: "#16a34a", minPercent: new Prisma.Decimal(85), minExclusive: true },
        { rating: "GOOD", label: "Tốt", color: "#eab308", minPercent: new Prisma.Decimal(65), minExclusive: false },
        { rating: "PASS", label: "Đạt", color: "#f97316", minPercent: new Prisma.Decimal(50), minExclusive: false },
        { rating: "FAIL", label: "Không đạt", color: "#dc2626", minPercent: new Prisma.Decimal(0), minExclusive: false },
      ],
    },
    criterionScore: {
      findMany: async (args) => {
        calls.criterionScoreFindMany.push(args);
        return [];
      },
    },
    leaderboard: {
      findMany: async () => [],
    },
    ...overrides.prisma,
  };
  if (overrides.prisma?.evaluation) prisma.evaluation = { ...prisma.evaluation, count: async () => 2, ...overrides.prisma.evaluation };

  return { service: new DashboardService(prisma), calls };
}

/** Đối chiếu tiến độ mười hồ sơ với kết quả chính thức của riêng hai hồ sơ đã chốt
 * Điểm và phân bố xếp loại phải loại hồ sơ chưa chốt, các nhóm tiến độ không đếm trùng
 */
test("tổng quan chỉ lấy hồ sơ đã chốt cho điểm chính thức và phân bố xếp loại", async () => {
  const { service } = makeService();

  const result = await service.getOverview(period.id);

  assert.equal(result.totalUnits, 10);
  assert.equal(result.submittedCount, 7);
  assert.equal(result.notSubmittedCount, 2);
  assert.equal(result.supplementPendingCount, 1);
  assert.equal(result.progressPercent, 70);
  assert.equal(result.finalizedCount, 2);
  assert.equal(result.finalizedProgressPercent, 20);
  assert.equal(result.notFinalizedCount, 8);
  assert.deepEqual(result.officialResults, {
    totalFinalScore: 510,
    averageFinalScore: 255,
    averageFinalPercent: 85,
  });
  assert.deepEqual(result.scoreDistribution.items.map((item) => ({ rating: item.rating, label: item.label, color: item.color, count: item.count, percent: item.percent })), [
    { rating: "EXCELLENT", label: "Xuất sắc", color: "#16a34a", count: 1, percent: 50 },
    { rating: "GOOD", label: "Tốt", color: "#eab308", count: 1, percent: 50 },
    { rating: "PASS", label: "Đạt", color: "#f97316", count: 0, percent: 0 },
    { rating: "FAIL", label: "Không đạt", color: "#dc2626", count: 0, percent: 0 },
  ]);
  // Hai điểm 80 và 90 thuộc hai bucket khác nhau, mọi bucket cộng lại bằng số đã chốt
  assert.deepEqual(result.scoreDistribution.buckets.map((bucket) => bucket.count), [0, 0, 1, 1]);
});

test("sáu trạng thái thuộc đúng ba nhóm tiến độ và không đếm trùng", async () => {
  const statuses = ["DRAFT", "PENDING_REVIEW", "SUPPLEMENT_REQUESTED", "SUPPLEMENT_SUBMITTED", "SUPPLEMENT_EXPIRED", "FINALIZED"];
  const { service } = makeService({ prisma: { evaluation: {
    groupBy: async ({ by }) => by[0] === "status" ? statuses.map((status) => ({ status, _count: { _all: 1 } })) : [{ finalRating: "GOOD", _count: { _all: 1 } }],
    aggregate: async () => ({ _count: { _all: 1 }, _sum: { finalScore: new Prisma.Decimal(75) }, _avg: { finalScore: new Prisma.Decimal(75), finalPercent: new Prisma.Decimal(75) } }),
    findMany: async () => [{ finalPercent: new Prisma.Decimal(75) }],
  } } });
  const result = await service.getOverview(period.id);
  assert.equal(result.totalUnits, 6);
  assert.equal(result.submittedCount, 4);
  assert.equal(result.notSubmittedCount, 1);
  assert.equal(result.supplementPendingCount, 1);
  assert.equal(result.submittedCount + result.notSubmittedCount + result.supplementPendingCount, result.totalUnits);
  assert.equal(result.progressPercent, 66.67);
  assert.equal(result.finalizedCount, 1);
  assert.equal(result.finalizedProgressPercent, 16.67);
  assert.equal(result.notFinalizedCount, 5);
});

/** Dựng các cặp điểm có phần lẻ, bằng nhau và tăng điểm để kiểm tổng hợp khoản bị trừ
 * Chỉ chênh lệch dương được cộng, truy vấn phải lọc FINALIZED và giữ độ chính xác Decimal
 */
test("thống kê trừ điểm chỉ cộng chênh lệch dương của hồ sơ đã chốt", async () => {
  const { service, calls } = makeService({
    prisma: {
      criterionScore: {
        findMany: async (args) => {
          calls.criterionScoreFindMany.push(args);
          return [
            {
              evaluationId: "unit-a",
              criterionId: "criterion-a",
              selfScore: new Prisma.Decimal(10),
              adminScore: new Prisma.Decimal(8.25),
              criterion: { code: "A1", name: "Tiêu chí A", sortOrder: 2 },
            },
            {
              evaluationId: "unit-b",
              criterionId: "criterion-a",
              selfScore: new Prisma.Decimal(5),
              adminScore: new Prisma.Decimal(5),
              criterion: { code: "A1", name: "Tiêu chí A", sortOrder: 2 },
            },
            {
              evaluationId: "unit-a",
              criterionId: "criterion-b",
              selfScore: new Prisma.Decimal(7),
              adminScore: new Prisma.Decimal(3),
              criterion: { code: "B1", name: "Tiêu chí B", sortOrder: 1 },
            },
          ];
        },
      },
    },
  });

  const result = await service.getDeductions(period.id);

  assert.deepEqual(result.items, [
    {
      criterionId: "criterion-b",
      code: "B1",
      name: "Tiêu chí B",
      unitsDeducted: 1,
      eligibleUnits: 1,
      percent: 100,
      totalPointsDeducted: 4,
    },
    {
      criterionId: "criterion-a",
      code: "A1",
      name: "Tiêu chí A",
      unitsDeducted: 1,
      eligibleUnits: 2,
      percent: 50,
      totalPointsDeducted: 1.75,
    },
  ]);
  assert.equal(calls.criterionScoreFindMany.length, 1);
  assert.equal(
    calls.criterionScoreFindMany[0].where.evaluation.status,
    "FINALIZED",
  );
});

/** Dữ liệu view chứa điểm hiện tại và cả hồ sơ chưa chốt để kiểm nhãn hiển thị
 * Kết quả giữ thứ tự rank, lọc đúng kỳ và giới hạn mặc định, không tự tính thứ hạng bằng điểm đã làm tròn
 */
test("bảng xếp hạng đọc điểm hiện tại từ view và sắp theo thứ hạng", async () => {
  const calls = [];
  const { service } = makeService({
    prisma: {
      leaderboard: {
        findMany: async (args) => {
          calls.push(args);
          return [
            {
              rank: 1n,
              scoreRank: 1n,
              evaluationId: "evaluation-a",
              unitId: "unit-a",
              unitCode: "DV001",
              unitName: "Đơn vị A",
              status: "PENDING_REVIEW",
              submittedAt: new Date("2026-01-15T08:00:00.000Z"),
              maxTotalScore: new Prisma.Decimal(300),
              selfTotal: new Prisma.Decimal(280),
              currentTotal: new Prisma.Decimal(285.25),
              currentPercent: new Prisma.Decimal(95.0833),
              suggestedRating: "EXCELLENT",
            },
            {
              rank: 2n,
              scoreRank: 1n,
              evaluationId: "evaluation-b",
              unitId: "unit-b",
              unitCode: "DV002",
              unitName: "Đơn vị B",
              status: "DRAFT",
              submittedAt: null,
              maxTotalScore: new Prisma.Decimal(300),
              selfTotal: new Prisma.Decimal(285.25),
              currentTotal: new Prisma.Decimal(285.25),
              currentPercent: new Prisma.Decimal(95.0833),
              suggestedRating: null,
            },
          ];
        },
      },
    },
  });

  const result = await service.getLeaderboard(period.id);

  assert.deepEqual(result, {
    periodId: period.id,
    totalUnits: 2,
    total: 2,
    page: 1,
    pageSize: 10,
    items: [
      {
        rank: 1,
        scoreRank: 1,
        evaluationId: "evaluation-a",
        unitId: "unit-a",
        unitCode: "DV001",
        unitName: "Đơn vị A",
        status: "PENDING_REVIEW",
        submittedAt: "2026-01-15T08:00:00.000Z",
        maxTotalScore: 300,
        selfTotal: 280,
        currentTotal: 285.25,
        currentPercent: 95.08,
        suggestedRating: "EXCELLENT",
        ratingLabel: "Xuất sắc",
        ratingColor: "#16a34a",
        isFinal: false,
        hasScore: true,
        updatedAt: "2026-01-15T08:00:00.000Z",
      },
      {
        rank: 2,
        scoreRank: 1,
        evaluationId: "evaluation-b",
        unitId: "unit-b",
        unitCode: "DV002",
        unitName: "Đơn vị B",
        status: "DRAFT",
        submittedAt: null,
        maxTotalScore: 300,
        selfTotal: 285.25,
        currentTotal: 285.25,
        currentPercent: 95.08,
        suggestedRating: null,
        ratingLabel: null,
        ratingColor: null,
        isFinal: false,
        hasScore: true,
        updatedAt: "2026-01-15T08:00:00.000Z",
      },
    ],
  });
  assert.deepEqual(calls[0].where, { periodId: period.id });
  assert.deepEqual(calls[0].orderBy, { rank: "asc" });
  assert.equal(calls[0].take, 10);
  assert.equal(calls[0].skip, 0);
});

test("xếp hạng chia trang ở backend, giữ tổng toàn kỳ và chặn trang không hợp lệ", async () => {
  const calls = [];
  const { service } = makeService({ prisma: { leaderboard: { findMany: async (args) => { calls.push(args); return []; } } } });
  const result = await service.getLeaderboard(period.id, 10, 3);
  assert.equal(calls[0].skip, 20);
  assert.equal(calls[0].take, 10);
  assert.equal(result.total, 2);
  assert.equal(result.page, 3);
  for (const page of [0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER]) {
    await assert.rejects(() => service.getLeaderboard(period.id, 10, page));
  }
});

test("phổ điểm giữ đúng cận 50, 65, 85 và không biến tỷ lệ thiếu thành điểm 0", async () => {
  const values = [0, 49.99, 50, 64.99, 65, 85, 85.01, 100, null];
  const { service } = makeService({ prisma: { evaluation: {
    count: async () => 9,
    groupBy: async () => [{ finalRating: "GOOD", _count: { _all: 8 } }, { finalRating: null, _count: { _all: 1 } }],
    findMany: async () => values.map((value) => ({ finalPercent: value === null ? null : new Prisma.Decimal(value) })),
  } } });
  const result = await service.getScoreDistribution(period.id);
  assert.equal(result.finalizedCount, 9);
  assert.deepEqual(result.buckets.map((bucket) => bucket.count), [2, 2, 2, 2]);
  assert.equal(result.items.reduce((sum, item) => sum + item.count, 0), 9);
  assert.equal(result.items.find((item) => item.rating === "UNRATED").count, 1);
  assert.equal(result.validScoreCount, 8);
  assert.equal(result.missingPercentCount, 1);
  assert.equal(result.unscoredCount, 1);
});

test("khoảng xếp loại hiển thị theo ngưỡng của kỳ và giữ đúng cận trên", async () => {
  const { service } = makeService({ prisma: { ratingThreshold: { findMany: async () => [
    { rating: "EXCELLENT", minPercent: new Prisma.Decimal(90), minExclusive: true },
    { rating: "GOOD", minPercent: new Prisma.Decimal(70), minExclusive: false },
    { rating: "PASS", minPercent: new Prisma.Decimal(45), minExclusive: false },
    { rating: "FAIL", minPercent: new Prisma.Decimal(0), minExclusive: false },
  ] } } });
  const result = await service.getScoreDistribution(period.id);
  assert.deepEqual(result.items.map((item) => item.rangeLabel), ["Trên 90%", "Từ 70% đến 90%", "Từ 45% đến dưới 70%", "Dưới 45%"]);
});

test("phổ điểm dùng ngưỡng riêng của kỳ, loại điểm thiếu/sai và giữ tổng bằng số điểm hợp lệ", async () => {
  const { service } = makeService({ prisma: {
    ratingThreshold: { findMany: async () => [
      { rating: "EXCELLENT", minPercent: new Prisma.Decimal(90), minExclusive: true },
      { rating: "GOOD", minPercent: new Prisma.Decimal(70), minExclusive: false },
      { rating: "PASS", minPercent: new Prisma.Decimal(45), minExclusive: false },
      { rating: "FAIL", minPercent: new Prisma.Decimal(0), minExclusive: false },
    ] },
    evaluation: {
      count: async () => 12,
      groupBy: async () => [{ finalRating: "GOOD", _count: { _all: 10 } }],
      findMany: async () => [0, 44.99, 45, 69.99, 70, 90, 90.01, 100, null, 101].map((value) => ({ finalPercent: value === null ? null : new Prisma.Decimal(value) })),
    },
  } });
  const result = await service.getScoreDistribution(period.id);
  assert.deepEqual(result.buckets.map((item) => item.count), [2, 2, 2, 2]);
  assert.equal(result.buckets.reduce((sum, item) => sum + item.count, 0), result.validScoreCount);
  assert.equal(result.missingPercentCount, 2);
  assert.equal(result.unscoredCount, 4);
});

test("tiêu chí xếp theo số đơn vị, mẫu số chỉ gồm đơn vị đủ điểm và loại dòng trùng", async () => {
  const score = (criterionId, evaluationId, self, admin) => ({ criterionId, evaluationId, selfScore: self === null ? null : new Prisma.Decimal(self), adminScore: admin === null ? null : new Prisma.Decimal(admin), criterion: { code: criterionId, name: criterionId, sortOrder: 0 } });
  const { service } = makeService({ prisma: { criterionScore: { findMany: async () => [
    score("many", "a", 2, 1), score("many", "b", 2, 1), score("many", "a", 2, 1), score("many", "c", 2, 2),
    score("many", "d", null, 0), score("many", "e", 2, null), score("large", "a", 100, 0),
  ] } } });
  const result = await service.getDeductions(period.id);
  assert.equal(result.items[0].criterionId, "many");
  assert.equal(result.items[0].unitsDeducted, 2);
  assert.equal(result.items[0].eligibleUnits, 3);
  assert.equal(result.items[0].percent, 66.67);
  assert.equal(result.items[0].totalPointsDeducted, 2);
});

test("chưa chấm giữ null còn điểm 0 thật vẫn là điểm hợp lệ", async () => {
  const { service } = makeService({ prisma: {
    leaderboard: { findMany: async () => ["missing", "zero"].map((evaluationId, index) => ({ evaluationId, rank: BigInt(index + 1), scoreRank: 1n, status: "DRAFT", maxTotalScore: new Prisma.Decimal(300), currentTotal: new Prisma.Decimal(0), selfTotal: new Prisma.Decimal(0), currentPercent: new Prisma.Decimal(0), suggestedRating: "FAIL" })) },
    evaluation: { count: async () => 2, findMany: async () => [
      { id: "missing", updatedAt: new Date(), _count: { criterionScores: 0 } },
      { id: "zero", updatedAt: new Date(), _count: { criterionScores: 1 } },
    ] },
  } });
  const result = await service.getLeaderboard(period.id);
  assert.equal(result.items[0].currentTotal, null);
  assert.equal(result.items[0].hasScore, false);
  assert.equal(result.items[0].ratingLabel, null);
  assert.equal(result.items[1].currentTotal, 0);
  assert.equal(result.items[1].hasScore, true);
});

/** Kỳ không có hồ sơ phải trả danh sách rỗng, tiến độ và số lượng mọi bucket bằng không
 * Fixture giữ các aggregate null như PostgreSQL để kiểm nhánh tránh chia cho không, không dựng dòng view giả
 */
test("bảng xếp hạng và tổng quan trả kết quả rỗng khi kỳ chưa có hồ sơ", async () => {
  const { service } = makeService({ prisma: { evaluation: { count: async () => 0, findMany: async () => [], groupBy: async () => [], aggregate: async () => ({ _count: { _all: 0 }, _sum: { finalScore: null }, _avg: { finalScore: null, finalPercent: null } }) } } });

  const result = await service.getLeaderboard(period.id);

  assert.deepEqual(result, { periodId: period.id, totalUnits: 0, total: 0, page: 1, pageSize: 10, items: [] });
  const overview = await service.getOverview(period.id);
  assert.equal(overview.progressPercent, 0);
  assert.equal(overview.totalUnits, 0);
  assert.equal(overview.finalizedProgressPercent, 0);
  assert.deepEqual(overview.scoreDistribution.buckets.map((bucket) => bucket.count), [0, 0, 0, 0]);
});

/** Rank BigInt vượt ngưỡng Number an toàn phải được trả dưới dạng chuỗi chính xác
 * Đồng thời kiểm nhãn chính thức và giới hạn 101 bị từ chối để không bỏ qua validation phân trang
 */
test("bảng xếp hạng giữ chính xác thứ hạng lớn và chặn giới hạn không hợp lệ", async () => {
  const { service } = makeService({ prisma: { leaderboard: { findMany: async () => [{ evaluationId: "evaluation-a", rank: 9007199254740992n, scoreRank: 9007199254740992n, status: "FINALIZED", suggestedRating: "PASS", maxTotalScore: new Prisma.Decimal(100), selfTotal: new Prisma.Decimal(50), currentTotal: new Prisma.Decimal(50), currentPercent: new Prisma.Decimal(50) }] } } });
  const result = await service.getLeaderboard(period.id, 1);
  assert.equal(result.items[0].rank, "9007199254740992");
  assert.equal(result.items[0].scoreRank, "9007199254740992");
  assert.equal(result.items[0].ratingLabel, "Đạt");
  assert.equal(result.items[0].isFinal, true);
  await assert.rejects(() => service.getLeaderboard(period.id, 101));
});
