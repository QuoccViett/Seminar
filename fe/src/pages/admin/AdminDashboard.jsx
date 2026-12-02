import PaginatedTable from "../../components/common/PaginatedTable";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Card, Col, ConfigProvider, Empty, Progress, Row, Select, Space, Statistic, Tag, Typography } from "antd";
import viVN from "antd/locale/vi_VN";
import { ClockCircleOutlined, FileDoneOutlined, FolderOpenOutlined, FormOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { dashboardService } from "../../services/dashboardService";
import { evaluationPeriodService } from "../../services/evaluationPeriodService";
import { statusLabels } from "../../components/records/SelfEvaluationCard";
import styles from "./AdminDashboard.module.css";
import { usePeriodSelection } from "../../services/periodSelection";
import { allPages } from "../../services/pagination";
import RatingTag from "../../components/common/RatingTag";
import EvaluationStatusTag from "../../components/common/EvaluationStatusTag";
import { startVisiblePolling } from "../../services/visiblePolling";
import { reconcileData } from "../../services/dataSnapshot";
import { RATING_LABELS, RATING_TASK_LABELS, displayLabel, ratingLabel } from "../../services/displayLabels";

const formatNumber = (value) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(value ?? 0);
const defaultRatingRanges = { EXCELLENT: "Trên 85%", GOOD: "Từ 65% đến 85%", PASS: "Từ 50% đến dưới 65%", FAIL: "Dưới 50%" };

/** Trục tung dùng số hồ sơ, cùng một thang đo cho mọi cột, kể cả cột bằng 0. */
function ScoreDistributionChart({ buckets, finalizedCount }) {
  if (!finalizedCount) return <Empty description="Chưa có hồ sơ đã chốt để thống kê phổ điểm" />;
  const step = Math.max(1, Math.ceil(Math.max(...buckets.map((bucket) => bucket.count), 1) / 4));
  const maximum = step * 4;
  return <figure className={styles.scoreChart} aria-label="Biểu đồ cột phổ điểm hồ sơ đã chốt">
    <figcaption className={styles.chartAxisTitle}>Số hồ sơ</figcaption>
    <div className={styles.chartViewport} tabIndex={0} role="region" aria-label="Phổ điểm, cuộn ngang để xem toàn bộ"><div className={styles.chartPlot}>
      <div className={styles.chartTicks} aria-hidden="true">{[4, 3, 2, 1, 0].map((tick) => <span key={tick}>{tick * step}</span>)}</div>
      <div className={styles.chartColumns} style={{ "--bucket-count": buckets.length }}>
        <div className={styles.chartGrid} aria-hidden="true">{[4, 3, 2, 1, 0].map((tick) => <span key={tick} />)}</div>
        {buckets.map((bucket) => <div className={styles.chartColumn} key={bucket.key}>
          <div className={styles.chartBarTrack} title={`${bucket.label}: ${bucket.count} hồ sơ (${formatNumber(bucket.percent)}%)`}>
            <div className={styles.chartBar} style={{ height: `${bucket.count / maximum * 100}%` }}><strong className={styles.chartValue}>{bucket.count}</strong></div>
          </div>
          <div className={styles.chartLabel}>{bucket.label}</div>
        </div>)}
      </div>
    </div>
    </div>
    <div className={styles.chartAxisCaption}>Tỷ lệ điểm trên tổng điểm của kỳ (%)</div>
  </figure>;
}

/** Icon trang trí giúp phân biệt các chỉ số, nhãn và giá trị vẫn đọc được độc lập */
function SummaryCard({ title, value, icon, tone = "primary" }) {
  return <Card className={styles.summaryCard}>
    <div className={styles.summaryContent}>
      <span className={styles.summaryIcon} data-tone={tone} aria-hidden="true">{icon}</span>
      <Statistic title={title} value={value} className={styles.summaryStatistic} />
    </div>
  </Card>;
}

/** Giữ bảng đang mở khi số liệu nền cập nhật; chỉ tải lại khi tổng hợp của tiêu chí đổi. */
function DeductionDetail({ periodId, criterionId, revision }) {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    dashboardService.getDeductionDetail(periodId, criterionId).then((result) => {
      if (active) { setData((current) => reconcileData(current, result)); setError(""); }
    }).catch((failure) => { if (active) setError(failure.message || "Không thể tải chi tiết điểm trừ"); });
    return () => { active = false; };
  }, [periodId, criterionId, revision]);
  return <>
    {error && <Alert type="error" title={error} />}
    <PaginatedTable rowKey="evaluationId" loading={!data && !error} dataSource={data?.items ?? []} columns={[
      { title: "Đơn vị", dataIndex: "unitName" },
      { title: "Tự chấm", dataIndex: "selfScore", align: "right", render: formatNumber },
      { title: "Thẩm định", dataIndex: "adminScore", align: "right", render: formatNumber },
      { title: "Điểm trừ", dataIndex: "pointsDeducted", align: "right", render: formatNumber },
      { title: "Hồ sơ", render: (_, item) => <Button type="link" onClick={() => navigate(`/admin/records?periodId=${periodId}&evaluationId=${item.evaluationId}`)}>Xem hồ sơ</Button> },
    ]} locale={{ emptyText: "Chưa có hồ sơ bị trừ điểm" }} />
  </>;
}

/** Đọc dashboard theo kỳ thật và bỏ phản hồi cũ khi người dùng đổi kỳ
 * Dữ liệu đầu vào từ bốn API có cùng periodId, đầu ra là tiến độ, xếp hạng và phổ điểm
 * Backend quyết định trạng thái và điểm; polling chỉ yêu cầu snapshot mới, không suy quyền theo giờ máy
 */
export default function AdminDashboard() {
  const navigate = useNavigate();
  const [periods, setPeriods] = useState([]);
  const [periodId, setPeriodId] = usePeriodSelection();
  const [periodError, setPeriodError] = useState("");
  const [periodLoading, setPeriodLoading] = useState(true);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [rankingLoading, setRankingLoading] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const snapshotRef = useRef(null);
  const [rankingPage, setRankingPage] = useState(1);
  const [refresh, setRefresh] = useState(0);

  /** Chọn kỳ mới nhất đã công bố nếu có, kỳ rỗng có trạng thái hiển thị riêng */
  useEffect(() => {
    let active = true;
    allPages((params) => evaluationPeriodService.getEvaluationPeriods(params)).then((items) => {
      if (!active) return;
      setPeriods(items);
      setPeriodId(items.some((item) => item.id === periodId) ? periodId : items.find((item) => item.publishedAt)?.id ?? items[0]?.id);
    }).catch((failure) => { if (active) setPeriodError(failure.message || "Không thể tải danh sách kỳ đánh giá"); })
      .finally(() => { if (active) setPeriodLoading(false); });
    return () => { active = false; };
  }, []);

  /** Lần đầu/đổi kỳ có trạng thái tải; polling kiểm tra ngầm và chỉ thay nhánh dữ liệu đã đổi. */
  useEffect(() => {
    if (!periodId || periodLoading || !periods.some((item) => item.id === periodId)) return undefined;
    let active = true;
    const previous = snapshotRef.current;
    const hasData = previous?.periodId === periodId;
    setLoading(!hasData);
    setRankingLoading(hasData && previous.rankingPage !== rankingPage);
    setRefreshing(hasData && previous.rankingPage === rankingPage);
    if (!hasData) { snapshotRef.current = null; setSnapshot(null); setError(""); }
    const load = () => {
      return Promise.all([
        dashboardService.getDashboardStats(periodId),
        dashboardService.getLeaderboard(periodId, rankingPage),
        dashboardService.getScoreDistribution(periodId),
        dashboardService.getCriteriaDeductions(periodId),
      ]).then(([overview, leaderboard, distribution, deductions]) => {
        if (!active) return;
        const next = reconcileData(snapshotRef.current, { periodId, rankingPage, overview, leaderboard, distribution, deductions });
        if (next !== snapshotRef.current) { snapshotRef.current = next; setSnapshot(next); }
        setError("");
      }).catch((failure) => { if (active) setError(failure.message || "Không thể tải dữ liệu tổng quan"); return false; })
        .finally(() => { if (active) { setLoading(false); setRefreshing(false); setRankingLoading(false); } });
    };
    const stop = startVisiblePolling(load, { intervalMs: 30000 });
    return () => { active = false; stop(); };
  }, [periodId, refresh, periodLoading, periods, rankingPage]);

  const overview = snapshot && snapshot.periodId === periodId ? snapshot.overview : null;
  const rankingColumns = [
    { title: "Hạng", dataIndex: "rank", align: "center", width: 80 },
    { title: "Hạng điểm", dataIndex: "scoreRank", align: "center", width: 100 },
    { title: "Đơn vị", dataIndex: "unitName" },
    { title: "Tự chấm", dataIndex: "selfTotal", align: "right", render: formatNumber },
    { title: "Điểm hiệu lực", dataIndex: "currentTotal", align: "right", render: formatNumber },
    { title: "Xếp loại", render: (_, row) => <Space><RatingTag color={row.ratingLabel ? row.ratingColor : null}>{row.ratingLabel ? ratingLabel(row.finalRating ?? row.suggestedRating, row.ratingLabel) : "Chưa xếp loại"}</RatingTag>{!row.isFinal && <Tag>Tạm tính</Tag>}</Space> },
    { title: "Trạng thái", dataIndex: "status", render: (value) => <EvaluationStatusTag status={value}>{statusLabels[value] ?? "Chưa xác định"}</EvaluationStatusTag> },
    { title: "Hồ sơ", render: (_, row) => <Button type="link" onClick={() => navigate(`/admin/records?periodId=${periodId}&evaluationId=${row.evaluationId}`)}>Xem chi tiết</Button> },
  ];

  return <ConfigProvider locale={viVN}><div className={styles.dashboardContainer}>
    <Typography.Title level={2}>Tổng quan tiến độ thi đua</Typography.Title>
    <Space wrap style={{ marginBottom: 20 }}><Select aria-label="Chọn kỳ đánh giá" placeholder="Chọn kỳ" style={{ width: 320 }} value={periodId} options={periods.map((period) => ({ value: period.id, label: `${period.name} (${period.year})` }))} onChange={(value) => { setPeriodId(value); setRankingPage(1); }} /><Button loading={refreshing} disabled={!periodId || loading || rankingLoading} onClick={() => setRefresh((value) => value + 1)}>Làm mới</Button></Space>
    {periodError && <Alert type="error" showIcon title={periodError} />}
    {periodLoading && <Card loading title="Đang tải kỳ đánh giá" />}
    {!periodLoading && !periodError && !periods.length && <Empty description="Chưa có kỳ đánh giá" />}
    {error && <Alert type="error" showIcon title={error} action={<Button onClick={() => setRefresh((value) => value + 1)}>Thử lại</Button>} />}
    {loading && <Card loading title="Đang tải dashboard" />}
    {overview && <>
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={6}><SummaryCard title="Tổng hồ sơ kỳ" value={overview.totalUnits} icon={<FolderOpenOutlined />} /></Col>
        <Col xs={24} sm={12} lg={6}><SummaryCard title="Đã nộp, không chờ bổ sung" value={overview.submittedCount} icon={<FileDoneOutlined />} tone="success" /></Col>
        <Col xs={24} sm={12} lg={6}><SummaryCard title="Chưa nộp" value={overview.notSubmittedCount} icon={<ClockCircleOutlined />} tone="warning" /></Col>
        <Col xs={24} sm={12} lg={6}><SummaryCard title="Đang chờ bổ sung" value={overview.supplementPendingCount} icon={<FormOutlined />} tone="warning" /></Col>
      </Row>
      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={8}><Card title="Tiến độ chốt hồ sơ" className={styles.finalizationCard}>
          <div className={styles.finalizationContent}>
            {Number.isFinite(overview.finalizedProgressPercent) ? <Progress type="circle" size={180} aria-label="Tiến độ chốt hồ sơ" aria-valuenow={overview.finalizedProgressPercent} percent={overview.finalizedProgressPercent} format={(value) => `${formatNumber(value)}%`} /> : <Typography.Text>Chưa có dữ liệu tiến độ chốt</Typography.Text>}
            <Typography.Text>Đã chốt: <strong>{overview.finalizedCount} / {overview.totalUnits}</strong> hồ sơ</Typography.Text>
          </div>
        </Card></Col>
        <Col xs={24} lg={16} className={styles.overviewRight}>
          <Card title="Nhóm trạng thái"><div className={styles.statusGrid}>{Object.entries(overview.statusCounts).map(([status, count]) => <EvaluationStatusTag key={status} status={status} count={count}>{statusLabels[status] ?? "Trạng thái khác"}: {count}</EvaluationStatusTag>)}</div></Card>
          <Card title="Kết quả chính thức từ hồ sơ đã chốt">
            <Typography.Paragraph type="secondary" className={styles.resultDescription}>Điểm thẩm định cuối cùng của {overview.finalizedCount} hồ sơ đã chốt trong kỳ.</Typography.Paragraph>
            <Row gutter={[20, 20]} className={styles.officialStats}>
              <Col xs={24} sm={8}><Statistic title="Tổng điểm đã chốt" value={overview.officialResults.totalFinalScore} formatter={formatNumber} /></Col>
              <Col xs={24} sm={8}><Statistic title="Điểm trung bình" value={overview.officialResults.averageFinalScore} formatter={formatNumber} /></Col>
              <Col xs={24} sm={8}><Statistic title="Tỷ lệ điểm trung bình" value={overview.officialResults.averageFinalPercent} suffix="%" formatter={formatNumber} /></Col>
            </Row>
          </Card>
        </Col>
      </Row>
      <Card title="Bảng xếp hạng theo điểm hiệu lực" style={{ marginTop: 16 }}><Typography.Paragraph type="secondary">Kết quả chưa chốt chỉ là tạm tính; đồng hạng điểm có cùng hạng điểm</Typography.Paragraph><PaginatedTable rowKey="evaluationId" dataSource={snapshot.leaderboard.items} loading={rankingLoading} pagination={{ current: rankingPage, total: snapshot.leaderboard.total ?? snapshot.leaderboard.totalUnits, onChange: setRankingPage }} columns={rankingColumns} scroll={{ x: 900 }} locale={{ emptyText: "Chưa có hồ sơ để xếp hạng" }} /></Card>
      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={12} className={styles.distributionColumn}><Card title="Phổ điểm hồ sơ đã chốt" className={styles.distributionCard}>
          <Typography.Paragraph className={styles.distributionCount}>Số hồ sơ đã chốt: {snapshot.distribution.finalizedCount}</Typography.Paragraph>
          <ScoreDistributionChart buckets={snapshot.distribution.buckets} finalizedCount={snapshot.distribution.finalizedCount} />
        </Card></Col>
        <Col xs={24} lg={12} className={styles.distributionColumn}><Card title="Xếp loại chính thức" className={styles.distributionCard}>
          <Typography.Paragraph className={styles.distributionCount}>Số hồ sơ đã chốt: {snapshot.distribution.finalizedCount}</Typography.Paragraph>
          <div className={styles.distributionList}>{snapshot.distribution.items.map((item) => <div key={item.rating} className={styles.ratingRow}>
            <div className={styles.ratingDescription}>
              <Space wrap><RatingTag color={item.color}>{displayLabel(RATING_LABELS, item.rating, item.label)}</RatingTag><Typography.Text type="secondary">{item.rangeLabel ?? defaultRatingRanges[item.rating]}</Typography.Text></Space>
              <Typography.Text>{displayLabel(RATING_TASK_LABELS, item.rating, item.label)}</Typography.Text>
            </div>
            <Typography.Text className={styles.ratingCount}><strong>{item.count} hồ sơ</strong><br />{formatNumber(item.percent)}%</Typography.Text>
          </div>)}</div>
        </Card></Col>
      </Row>
      <Card title="Tiêu chí bị trừ điểm ở hồ sơ đã chốt" style={{ marginTop: 16 }}><PaginatedTable key={periodId} rowKey="criterionId" dataSource={snapshot.deductions.items} columns={[{ title: "Mã", dataIndex: "code" }, { title: "Tiêu chí", dataIndex: "name" }, { title: "Số đơn vị", dataIndex: "unitsDeducted", align: "right", }, { title: "Tổng điểm trừ", dataIndex: "totalPointsDeducted", align: "right", render: formatNumber }]} expandable={{ expandedRowRender: (row) => <DeductionDetail periodId={periodId} criterionId={row.criterionId} revision={row} /> }} locale={{ emptyText: "Chưa có điểm trừ ở hồ sơ đã chốt" }} /></Card>
    </>}
  </div></ConfigProvider>;
}
