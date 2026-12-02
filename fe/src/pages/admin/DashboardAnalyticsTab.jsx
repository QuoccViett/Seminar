import { useEffect, useState } from "react";
import { Alert, Button, Card, Col, Empty, Row, Space, Tooltip, Typography } from "antd";
import { useNavigate } from "react-router-dom";
import PaginatedTable from "../../components/common/PaginatedTable";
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
    <div className={styles.chartViewport} tabIndex={0} role="region" aria-label="Phổ điểm, cuộn ngang để xem toàn bộ"><div className={styles.chartPlot}>
      <div className={styles.chartTicks} aria-hidden="true">{[4, 3, 2, 1, 0].map((tick) => <span key={tick}>{tick * step}</span>)}</div>
      <div className={styles.chartColumns} style={{ "--bucket-count": buckets.length }}>
        <div className={styles.chartGrid} aria-hidden="true">{[4, 3, 2, 1, 0].map((tick) => <span key={tick} />)}</div>
        {buckets.map((bucket) => <div className={styles.chartColumn} key={bucket.key}>
          <Tooltip title={`${bucket.label}: ${bucket.count} đơn vị (${formatNumber(bucket.percent)}%)`}>
            <div className={styles.chartBarTrack} tabIndex={0} role="img" aria-label={`${bucket.label}: ${bucket.count} đơn vị (${formatNumber(bucket.percent)}%)`}>
              <div className={styles.chartBar} style={{ height: `${bucket.count / (step * 4) * 100}%` }}><strong className={styles.chartValue}>{bucket.count}</strong></div>
            </div>
          </Tooltip>
          <div className={styles.chartLabel}>{bucket.label}</div>
        </div>)}
      </div>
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
      { title: "Tự chấm", dataIndex: "selfScore", align: "right", render: formatScore },
      { title: "Thẩm định", dataIndex: "adminScore", align: "right", render: formatScore },
      { title: "Điểm trừ", dataIndex: "pointsDeducted", align: "right", render: formatNumber },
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
  return <Space orientation="vertical" size={16} className={styles.fullWidth}>
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={12} className={styles.distributionColumn}><Card title="Phổ điểm hồ sơ đã chốt" className={styles.distributionCard}>
        {errors.distribution && <Alert type="error" showIcon title={errors.distribution} action={<Button onClick={onRetry}>Thử lại</Button>} />}
        {distribution && <>
          <Typography.Paragraph>Có điểm chính thức hợp lệ: <strong>{validScoreCount}</strong> đơn vị. Chưa có điểm chính thức hợp lệ: <strong>{distribution.unscoredCount ?? 0}</strong> đơn vị.</Typography.Paragraph>
          <ScoreDistributionChart buckets={distribution.buckets} validScoreCount={validScoreCount} />
          {distribution.missingPercentCount > 0 && <Typography.Paragraph type="secondary">{distribution.missingPercentCount} hồ sơ đã chốt thiếu tỷ lệ điểm hợp lệ, không đưa vào các khoảng điểm.</Typography.Paragraph>}
        </>}
      </Card></Col>
      <Col xs={24} xl={12} className={styles.distributionColumn}><Card title="Tiêu chí có nhiều đơn vị bị trừ điểm nhất" className={styles.distributionCard}>
        {errors.deductions && <Alert type="error" showIcon title={errors.deductions} action={<Button onClick={onRetry}>Thử lại</Button>} />}
        <Typography.Paragraph type="secondary">Đếm mỗi đơn vị một lần trên mỗi tiêu chí của hồ sơ đã chốt khi điểm thẩm định thấp hơn điểm tự chấm. Mẫu số là số đơn vị có đủ hai điểm hợp lệ tại tiêu chí đó.</Typography.Paragraph>
        {items.length > 10 && <Button className={styles.chartToggle} onClick={() => setShowAll((value) => !value)}>{showAll ? "Chỉ xem Top 10" : `Xem toàn bộ ${items.length} tiêu chí`}</Button>}
        {!visible.length ? <Empty description={errors.deductions ? "Dữ liệu chưa tải được" : "Chưa có điểm trừ ở hồ sơ đã chốt"} /> : <figure className={styles.deductionChart} aria-label="Biểu đồ số đơn vị bị trừ điểm theo tiêu chí">
          <figcaption>Tiêu chí — Số đơn vị bị trừ điểm</figcaption>
          <div className={styles.deductionTicks} aria-hidden="true"><span>0</span><span>{maximum} đơn vị</span></div>
          {visible.map((item) => <Tooltip key={item.criterionId} title={`${item.code} — ${item.name}: ${item.unitsDeducted}/${item.eligibleUnits} đơn vị có đủ điểm (${formatNumber(item.percent)}%)`}>
            <div className={styles.deductionRow} tabIndex={0} role="img" aria-label={`${item.code} — ${item.name}: ${item.unitsDeducted}/${item.eligibleUnits} đơn vị (${formatNumber(item.percent)}%)`}>
              <span className={styles.deductionLabel}>{item.code} — {item.name}</span>
              <div className={styles.deductionTrack}><span className={styles.deductionBar} style={{ width: `${item.unitsDeducted / maximum * 100}%` }} /></div>
              <strong>{item.unitsDeducted}</strong>
            </div>
          </Tooltip>)}
        </figure>}
      </Card></Col>
    </Row>
    <Card title="Xếp loại chính thức">
      {distribution?.items.length ? <div className={styles.distributionList}>{distribution.items.map((item) => <div key={item.rating} className={styles.ratingRow}>
        <div className={styles.ratingDescription}>
          <Space wrap><RatingTag color={item.color}>{displayLabel(RATING_LABELS, item.rating, item.label)}</RatingTag><Typography.Text type="secondary">{item.rangeLabel}</Typography.Text></Space>
          <Typography.Text>{displayLabel(RATING_TASK_LABELS, item.rating, item.label)}</Typography.Text>
        </div>
        <Typography.Text className={styles.ratingCount}><strong>{item.count} hồ sơ</strong><br />{formatNumber(item.percent)}%</Typography.Text>
      </div>)}</div> : <Empty description="Chưa có dữ liệu xếp loại" />}
    </Card>
    <Card title="Chi tiết tiêu chí bị trừ điểm ở hồ sơ đã chốt"><PaginatedTable rowKey="criterionId" dataSource={items} columns={[
      { title: "Mã", dataIndex: "code" }, { title: "Tiêu chí", dataIndex: "name" },
      { title: "Số đơn vị bị trừ", dataIndex: "unitsDeducted", align: "right" },
      { title: "Đơn vị đủ dữ liệu", dataIndex: "eligibleUnits", align: "right" },
      { title: "Tỷ lệ", dataIndex: "percent", align: "right", render: (value) => value == null ? "—" : `${formatNumber(value)}%` },
      { title: "Tổng điểm trừ", dataIndex: "totalPointsDeducted", align: "right", render: formatNumber },
    ]} expandable={{ expandedRowRender: (row) => <DeductionDetail periodId={periodId} criterionId={row.criterionId} revision={row} /> }} locale={{ emptyText: errors.deductions ? "Dữ liệu chưa tải được" : "Chưa có điểm trừ ở hồ sơ đã chốt" }} /></Card>
  </Space>;
}
