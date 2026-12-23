import { Link } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Card, Col, ConfigProvider, Empty, Row, Select, Statistic, Tabs, Typography } from "antd";
import viVN from "antd/locale/vi_VN";
import { BarChartOutlined, CalendarOutlined, ClockCircleOutlined, FileDoneOutlined, FolderOpenOutlined, FormOutlined, ReloadOutlined, TrophyOutlined } from "@ant-design/icons";
import { dashboardService } from "../../services/dashboardService";
import { evaluationPeriodService } from "../../services/evaluationPeriodService";
import { usePeriodSelection } from "../../services/periodSelection";
import { allPages } from "../../services/pagination";
import { startVisiblePolling } from "../../services/visiblePolling";
import { reconcileData } from "../../services/dataSnapshot";
import DashboardProgressTab from "./DashboardProgressTab";
import DashboardLeaderboardTab from "./DashboardLeaderboardTab";
import DashboardAnalyticsTab from "./DashboardAnalyticsTab";
import { formatNumber, percentOf } from "./dashboardPresentation";
import styles from "./AdminDashboard.module.css";

function SummaryCard({ title, value, total, icon, to, tone = "primary" }) {
  return <Card className={styles.summaryCard} data-tone={tone}>
    <div className={styles.summaryContent}>
      <Statistic title={to && value ? <Link to={to}>{title}</Link> : title} value={value}
        formatter={formatNumber} suffix={total > 0 && <span className={styles.share}>{formatNumber(percentOf(value, total))}%</span>} />
      <span className={styles.summaryIcon} aria-hidden="true">{icon}</span>
    </div>
  </Card>;
}

/** Snapshot dùng chung cho ba tab; phản hồi của kỳ cũ không bao giờ thay dữ liệu kỳ mới. */
export default function AdminDashboard() {
  const [periods, setPeriods] = useState([]);
  const [periodId, setPeriodId] = usePeriodSelection();
  const [periodError, setPeriodError] = useState("");
  const [periodLoading, setPeriodLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("progress");
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const snapshotRef = useRef(null);
  const loadRef = useRef(null);
  const [refresh, setRefresh] = useState(0);
  const [periodRetry, setPeriodRetry] = useState(0);
  const [updatedAt, setUpdatedAt] = useState(null);

  useEffect(() => {
    let active = true;
    setPeriodLoading(true);
    setPeriodError("");
    allPages((params) => evaluationPeriodService.getEvaluationPeriods(params)).then((items) => {
      if (!active) return;
      setPeriods(items);
      setPeriodId(items.some((item) => item.id === periodId) ? periodId : items.find((item) => item.publishedAt)?.id ?? items[0]?.id);
    }).catch((failure) => { if (active) setPeriodError(failure.message || "Không thể tải danh sách kỳ đánh giá"); })
      .finally(() => { if (active) setPeriodLoading(false); });
    return () => { active = false; };
  }, [periodRetry]);

  useEffect(() => {
    if (!periodId || periodLoading || !periods.some((item) => item.id === periodId)) return undefined;
    let active = true;
    let busy = false;
    const controller = new AbortController();
    const hasData = snapshotRef.current?.periodId === periodId;
    setLoading(!hasData);
    setRefreshing(hasData);
    if (!hasData) { snapshotRef.current = null; setSnapshot(null); setErrors({}); setUpdatedAt(null); }
    const load = async () => {
      if (!active || busy) return;
      busy = true;
      const signal = controller.signal;
      const keys = ["overview", "leaderboard", "distribution", "deductions"];
      const overviewRequest = dashboardService.getDashboardStats(periodId, signal);
      const results = await Promise.allSettled([
        overviewRequest,
        allPages(({ page, pageSize }) => dashboardService.getLeaderboard(periodId, page, pageSize, signal)),
        overviewRequest.then(data => data.scoreDistribution ?? dashboardService.getScoreDistribution(periodId, signal)),
        dashboardService.getCriteriaDeductions(periodId, signal),
      ]);
      busy = false;
      if (!active) return;
      const next = { ...snapshotRef.current, periodId };
      const failures = {};
      results.forEach((result, index) => {
        if (result.status === "fulfilled") next[keys[index]] = result.value;
        else failures[keys[index]] = result.reason?.message || "Không thể tải dữ liệu. Vui lòng thử lại.";
      });
      const reconciled = reconcileData(snapshotRef.current, next);
      if (reconciled !== snapshotRef.current) { snapshotRef.current = reconciled; setSnapshot(reconciled); }
      if (results[1].status === "fulfilled") setUpdatedAt(new Date());
      setErrors(failures);
      setLoading(false);
      setRefreshing(false);
      return !Object.keys(failures).length;
    };
    loadRef.current = load;
    void load();
    return () => { active = false; controller.abort(); loadRef.current = null; };
  }, [periodId, refresh, periodLoading, periods]);

  // Chuyển tab chỉ bật/tắt timer, không tải lại snapshot. Polling có khóa chống chồng request.
  useEffect(() => {
    if (activeTab !== "ranking" || !periodId || periodLoading) return undefined;
    return startVisiblePolling(() => loadRef.current?.(), { intervalMs: 30000, immediate: false });
  }, [activeTab, periodId, periodLoading]);

  const data = snapshot?.periodId === periodId ? snapshot : null;
  const overview = data?.overview;
  const reload = () => setRefresh((value) => value + 1);
  return <ConfigProvider locale={viVN}><div data-admin-dashboard className={styles.dashboardContainer}>
    <div className={styles.pageHeader}>
      <Typography.Title level={2}>Tổng quan tiến độ thi đua</Typography.Title>
      <div className={styles.periodControls}>
        <Select prefix={<CalendarOutlined />} aria-label="Chọn kỳ đánh giá" placeholder="Chọn kỳ" className={styles.periodSelect} value={periodId} loading={periodLoading} options={periods.map((period) => ({ value: period.id, label: `${period.name} (${period.year})` }))} onChange={setPeriodId} />
        <Button icon={<ReloadOutlined />} loading={refreshing} disabled={!periodId || loading || periodLoading} onClick={reload}>Làm mới</Button>
      </div>
    </div>
    {periodError && <Alert type="error" showIcon title={periodError} action={<Button onClick={() => setPeriodRetry((value) => value + 1)}>Thử lại</Button>} />}
    {periodLoading && <Card loading title="Đang tải kỳ đánh giá" />}
    {!periodLoading && !periodError && !periods.length && <Empty description="Chưa có kỳ đánh giá" />}
    {errors.overview && <Alert type="error" showIcon title={errors.overview} action={<Button onClick={reload}>Thử lại</Button>} />}
    {loading && <Card loading title="Đang tải dashboard" />}
    {overview && <>
      <Row gutter={[14, 12]} aria-label="Thống kê tổng quan">
        <Col xs={24} sm={12} lg={6}><SummaryCard to={`/admin/records?periodId=${periodId}`} title="Tổng hồ sơ kỳ" value={overview.totalUnits} icon={<FolderOpenOutlined />} /></Col>
        <Col xs={24} sm={12} lg={6}><SummaryCard total={overview.totalUnits} title="Đã nộp" value={overview.submittedCount} icon={<FileDoneOutlined />} tone="success" /></Col>
        <Col xs={24} sm={12} lg={6}><SummaryCard to={`/admin/records?periodId=${periodId}&status=DRAFT`} total={overview.totalUnits} title="Chưa nộp" value={overview.notSubmittedCount} icon={<ClockCircleOutlined />} tone="warning" /></Col>
        <Col xs={24} sm={12} lg={6}><SummaryCard to={`/admin/records?periodId=${periodId}&status=SUPPLEMENT_REQUESTED`} total={overview.totalUnits} title="Chờ bổ sung" value={overview.supplementPendingCount} icon={<FormOutlined />} tone="violet" /></Col>
      </Row>
      <Tabs key={periodId} className={styles.tabs} activeKey={activeTab} onChange={setActiveTab} animated={false} items={[
        { key: "progress", label: "Tiến độ", icon: <ClockCircleOutlined />, children: <DashboardProgressTab active={activeTab === "progress"} refresh={refresh} overview={overview} rows={data.leaderboard ?? []} error={errors.leaderboard} onRetry={reload} periodId={periodId} /> },
        { key: "ranking", label: "Bảng xếp hạng", icon: <TrophyOutlined />, children: <DashboardLeaderboardTab rows={data.leaderboard ?? []} error={errors.leaderboard} onRetry={reload} periodId={periodId} updatedAt={updatedAt} /> },
        { key: "analytics", label: "Phân tích", icon: <BarChartOutlined />, children: <DashboardAnalyticsTab distribution={data.distribution} deductions={data.deductions} errors={errors} onRetry={reload} periodId={periodId} /> },
      ]} />
    </>}
  </div></ConfigProvider>;
}
