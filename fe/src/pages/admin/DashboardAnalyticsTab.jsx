import { useEffect, useState } from "react";
import { Alert, Button, Card, Empty, Space, Tooltip, Typography } from "antd";
import { useNavigate } from "react-router-dom";
import PaginatedTable from "../../components/common/PaginatedTable";
import { Donut } from "./DashboardCharts";
import RatingTag from "../../components/common/RatingTag";
import { dashboardService } from "../../services/dashboardService";
import { reconcileData } from "../../services/dataSnapshot";
import { RATING_LABELS, RATING_TASK_LABELS, displayLabel } from "../../services/displayLabels";
import { formatNumber, formatScore } from "./dashboardPresentation";
import styles from "./AdminDashboard.module.css";

function ScoreDistributionChart({ buckets, validScoreCount }) {
  if (!validScoreCount) return <Empty description="Chưa có hồ sơ đã chốt có điểm hợp lệ để thống kê phổ điểm" />;
  const step = Math.max(1, Math.ceil(Math.max(...buckets.map((bucket) => bucket.count), 1) / 4));
  return <figure className={styles.scoreChart} aria-label="Biểu đồ cột phổ điểm hồ sơ đã chốt">
    <figcaption className={styles.chartAxisTitle}>Số đơn vị</figcaption>
    <div className={styles.chartViewport}><div className={styles.chartPlot} style={{ "--bucket-count": buckets.length }}>
      <div className={styles.chartTicks} aria-hidden="true">{[4, 3, 2, 1, 0].map((tick) => <span key={tick}>{tick * step}</span>)}</div>
      <div className={`${styles.chartColumns} ${styles.chartBucketGrid}`}>
        <div className={styles.chartGrid} aria-hidden="true">{[4, 3, 2, 1, 0].map((tick) => <span key={tick} />)}</div>
        {buckets.map((bucket) => <div className={styles.chartColumn} key={bucket.key}>
          <Tooltip title={`${bucket.label}: ${bucket.count} đơn vị (${formatNumber(bucket.percent)}%)`}>
            <div className={styles.chartBarTrack} tabIndex={0} role="img" aria-label={`${bucket.label}: ${bucket.count} đơn vị (${formatNumber(bucket.percent)}%)`}>
              <div className={styles.chartBar} style={{ height: `${bucket.count / (step * 4) * 100}%` }}><strong className={styles.chartValue}>{bucket.count}</strong></div>
            </div>
          </Tooltip>
        </div>)}
      </div>
      <div className={`${styles.chartLabels} ${styles.chartBucketGrid}`}>{buckets.map((bucket) => <div key={bucket.key} className={styles.chartLabel}>{bucket.label}</div>)}</div>
    </div></div>
    <div className={styles.chartAxisCaption}>Tỷ lệ điểm trên tổng điểm của kỳ (%)</div>
  </figure>;
}

function DeductionDetail({ periodId, criterionId, revision }) {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    dashboardService.getDeductionDetail(periodId, criterionId, controller.signal).then((result) => {
      if (active) { setData((current) => reconcileData(current, result)); setError(""); }
    }).catch((failure) => { if (active) setError(failure.message || "Không thể tải chi tiết điểm trừ"); });
    return () => { active = false; controller.abort(); };
  }, [periodId, criterionId, revision, retry]);
  return <>
    {error && <Alert type="error" title={error} action={<Button onClick={() => setRetry((value) => value + 1)}>Thử lại</Button>} />}
    <PaginatedTable rowKey="evaluationId" loading={!data && !error} dataSource={data?.items ?? []} columns={[
      { title: "Đơn vị", dataIndex: "unitName" },
      { title: "Tự chấm", dataIndex: "selfScore", align: "center", render: formatScore },
      { title: "Thẩm định", dataIndex: "adminScore", align: "center", render: formatScore },
      { title: "Điểm trừ", dataIndex: "pointsDeducted", align: "center", render: formatNumber },
      { title: "Hồ sơ", render: (_, item) => <Button type="link" onClick={() => navigate(`/admin/records?periodId=${periodId}&evaluationId=${item.evaluationId}`)}>Xem hồ sơ</Button> },
    ]} locale={{ emptyText: "Chưa có hồ sơ bị trừ điểm" }} />
  </>;
}

export default function DashboardAnalyticsTab({ distribution, deductions, errors, onRetry, periodId }) {
  const [showAll, setShowAll] = useState(false);
  const items = [...(deductions?.items ?? [])].sort((left, right) => right.unitsDeducted - left.unitsDeducted);
  const visible = showAll ? items : items.slice(0, 10);
  const maximum = Math.max(1, ...items.map((item) => item.unitsDeducted));
  const validScoreCount = distribution?.validScoreCount ?? distribution?.buckets?.reduce((sum, bucket) => sum + bucket.count, 0) ?? 0;
  const peak = distribution?.buckets?.reduce((best, item) => !best || item.count > best.count ? item : best, null);
  const ratings = distribution?.items ?? [];
  return <div className={styles.stack}>
    <Card title="Phổ điểm hồ sơ đã chốt">
      {errors.distribution && <Alert type="error" showIcon title={errors.distribution} action={<Button onClick={onRetry}>Thử lại</Button>} />}
      {distribution && <>
        <div className={styles.withSummary}>
          <ScoreDistributionChart buckets={distribution.buckets} validScoreCount={validScoreCount} />
          <aside className={styles.summaryPanel}>
            <div className={styles.summaryTitle}>Điểm chính thức</div>
            <div className={styles.metric}>Đơn vị có điểm hợp lệ<strong>{validScoreCount}</strong></div>
            <div className={styles.metric}>Chưa có điểm hợp lệ<strong>{distribution.unscoredCount ?? 0}</strong></div>
            {peak?.count > 0 && <div className={styles.peak}>Khoảng có nhiều đơn vị nhất
              <strong>{peak.label}</strong>{peak.count} đơn vị · {formatNumber(peak.percent)}%
            </div>}
          </aside>
        </div>
        {distribution.missingPercentCount > 0 && <Typography.Paragraph type="secondary">{distribution.missingPercentCount} hồ sơ đã chốt thiếu tỷ lệ điểm hợp lệ, không đưa vào các khoảng điểm.</Typography.Paragraph>}
      </>}
    </Card>
    <Card title="Tiêu chí có nhiều đơn vị bị trừ điểm nhất">
      {errors.deductions && <Alert type="error" showIcon title={errors.deductions} action={<Button onClick={onRetry}>Thử lại</Button>} />}
      {items.length > 10 && <Button className={styles.chartToggle} onClick={() => setShowAll((value) => !value)}>{showAll ? "Chỉ xem Top 10" : `Xem toàn bộ ${items.length} tiêu chí`}</Button>}
      {!visible.length ? <Empty description={errors.deductions ? "Dữ liệu chưa tải được" : "Chưa có điểm trừ ở hồ sơ đã chốt"} /> : <figure className={styles.deductionChart} aria-label="Biểu đồ số đơn vị bị trừ điểm theo tiêu chí">
        <figcaption>Số đơn vị bị trừ điểm · Tỷ lệ trên số đơn vị đủ dữ liệu</figcaption>
        <div className={styles.deductionAxis} aria-hidden="true"><div className={styles.deductionTicks}><span>0</span><span>{maximum} đơn vị</span></div></div>
        {visible.map((item) => <Tooltip key={item.criterionId} title={`${item.code} — ${item.name}: ${item.unitsDeducted}/${item.eligibleUnits} đơn vị có đủ điểm (${formatNumber(item.percent)}%)`}>
          <div className={styles.deductionRow} tabIndex={0} role="img" aria-label={`${item.code} — ${item.name}: ${item.unitsDeducted}/${item.eligibleUnits} đơn vị (${formatNumber(item.percent)}%)`}>
            <span className={styles.deductionLabel}>{item.code} — {item.name}</span>
            <div className={styles.deductionTrack}><span className={styles.deductionBar} style={{ width: `${item.unitsDeducted / maximum * 100}%` }} /></div>
            <strong>{item.unitsDeducted} <small>{formatNumber(item.percent)}%</small></strong>
          </div>
        </Tooltip>)}
      </figure>}
    </Card>
    <Card title="Xếp loại chính thức">
      {ratings.length ? <div className={styles.ratingBreakdown}>
        <Donut label="Xếp loại chính thức" items={ratings} value={ratings.reduce((sum, item) => sum + item.count, 0)} caption="Hồ sơ đã chốt" />
        <div className={styles.distributionList}>
          {ratings.map((item) => <div key={item.rating} className={styles.ratingRow}>
            <div className={styles.ratingDescription}>
              <Space wrap>
                <RatingTag color={item.color}>{displayLabel(RATING_LABELS, item.rating, item.label)}</RatingTag>
                <Typography.Text type="secondary">{item.rangeLabel}</Typography.Text>
              </Space>
              <Typography.Text>{displayLabel(RATING_TASK_LABELS, item.rating, item.label)}</Typography.Text>
            </div>
            <Typography.Text className={styles.ratingCount}><strong>{item.count} hồ sơ</strong><br />{formatNumber(item.percent)}%</Typography.Text>
          </div>)}
        </div>
      </div> : <Empty description="Chưa có dữ liệu xếp loại" />}
    </Card>
    <Card title="Chi tiết tiêu chí bị trừ điểm ở hồ sơ đã chốt"><PaginatedTable rowKey="criterionId" dataSource={items} columns={[
      { title: "Mã", dataIndex: "code" }, { title: "Tiêu chí", dataIndex: "name" },
      { title: "Số đơn vị bị trừ", dataIndex: "unitsDeducted", align: "center" },
      { title: "Đơn vị đủ dữ liệu", dataIndex: "eligibleUnits", align: "center" },
      { title: "Tỷ lệ", dataIndex: "percent", align: "center", render: (value) => value == null ? "—" : `${formatNumber(value)}%` },
      { title: "Tổng điểm trừ", dataIndex: "totalPointsDeducted", align: "center", render: formatNumber },
    ]} expandable={{ expandedRowRender: (row) => <DeductionDetail periodId={periodId} criterionId={row.criterionId} revision={row} /> }} locale={{ emptyText: errors.deductions ? "Dữ liệu chưa tải được" : "Chưa có điểm trừ ở hồ sơ đã chốt" }} /></Card>
  </div>;
}
