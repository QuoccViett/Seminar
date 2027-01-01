import ProgressTrend from "./ProgressTrend";
import { useState } from "react";
import { Alert, Button, Card, Input, Progress, Select, Space, Table } from "antd";
import { useNavigate } from "react-router-dom";
import EvaluationStatusTag from "../../components/common/EvaluationStatusTag";
import { statusLabels } from "../../components/records/SelfEvaluationCard";
import { Donut, HorizontalBar } from "./DashboardCharts";
import { DASHBOARD_STATUS_OPTIONS, formatDate, formatNumber, matchesName, percentOf } from "./dashboardPresentation";
import { INPUT_LIMITS } from "../../services/inputValidation";
import styles from "./AdminDashboard.module.css";

const statusColors = {
  DRAFT: "var(--orange)", FINALIZED: "var(--teal)", SUPPLEMENT_REQUESTED: "var(--violet)",
  SUPPLEMENT_EXPIRED: "#dc5268", SUPPLEMENT_SUBMITTED: "#1694bf",
};

export default function DashboardProgressTab({ active, refresh, overview, rows, error, onRetry, periodId }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState();
  const [page, setPage] = useState(1);
  const filtered = rows.filter((row) => matchesName(row.unitName, search) && (!status || row.status === status));
  const { totalUnits, submittedCount, finalizedCount, finalizedProgressPercent, officialResults } = overview;
  const groups = [
    { label: "Đã nộp, không chờ bổ sung", count: submittedCount, color: "var(--teal)" },
    { label: "Chưa nộp", count: overview.notSubmittedCount, color: "var(--orange)" },
    { label: "Đang chờ bổ sung", count: overview.supplementPendingCount, color: "var(--violet)" },
  ];
  return <div className={styles.stack}>
    <ProgressTrend active={active} periodId={periodId} refresh={refresh} totalUnits={totalUnits} closed={overview.period?.phase === "CLOSED"} />
    <div className={styles.pair}>
      <Card title="Tiến độ nộp hồ sơ">
        <div className={styles.breakdown}>
          <Donut label="Tiến độ nộp hồ sơ" items={groups} value={formatNumber(percentOf(submittedCount, totalUnits)) + "%"} caption="Đã nộp" />
          <div className={styles.groupList}>
            {groups.map(({ label, count, color }) => <div key={label}>
              <span><i className={styles.dot} style={{ "--series": color }} />{label}</span>
              <div><strong>{count}</strong> / {totalUnits} đơn vị · {formatNumber(percentOf(count, totalUnits))}%</div>
            </div>)}
          </div>
        </div>
        {!totalUnits && <p>Chưa có đơn vị tham gia kỳ đánh giá.</p>}
      </Card>
      <Card title="Nhóm trạng thái">
        <div className={styles.barList}>
          {Object.entries(overview.statusCounts).map(([key, count]) => <HorizontalBar key={key}
            label={statusLabels[key] ?? "Trạng thái khác"} value={count} maximum={totalUnits} color={statusColors[key]} />)}
        </div>
      </Card>
    </div>
    <div className={styles.pair}>
      <Card title="Tiến độ chốt hồ sơ">
        <div className={styles.breakdown}>
          <Progress type="circle" size={144} strokeWidth={10} strokeColor="var(--blue)"
            aria-label="Tiến độ chốt hồ sơ" aria-valuenow={finalizedProgressPercent} percent={finalizedProgressPercent}
            format={(value) => `${formatNumber(value)}%`} />
          <div className={styles.groupList}>
            <div>Đã chốt<div><strong>{finalizedCount}</strong> / {totalUnits} hồ sơ</div></div>
            <div>Chưa chốt<div><strong>{totalUnits - finalizedCount}</strong> hồ sơ</div></div>
          </div>
        </div>
      </Card>
      <Card title="Kết quả chính thức từ hồ sơ đã chốt">
        <div className={styles.breakdown}>
          <Progress type="dashboard" size={144} strokeWidth={10} strokeColor="var(--teal)"
            aria-label="Tỷ lệ điểm trung bình" percent={officialResults.averageFinalPercent}
            format={(value) => <>{formatNumber(value)}%<small className={styles.gaugeCaption}>Điểm TB</small></>} />
          <div className={styles.groupList}>
            <div>Tổng điểm đã chốt<div><strong>{formatNumber(officialResults.totalFinalScore)}</strong> điểm</div></div>
            <div>Điểm trung bình<div><strong>{formatNumber(officialResults.averageFinalScore)}</strong> điểm</div></div>
          </div>
        </div>
      </Card>
    </div>
    <Card title="Tiến độ từng đơn vị">
      {error && <Alert type="error" showIcon title={error} action={<Button onClick={onRetry}>Thử lại</Button>} />}
      <Space wrap className={styles.toolbar}>
        <Input aria-label="Tìm đơn vị theo tiến độ" placeholder="Tìm tên đơn vị" maxLength={INPUT_LIMITS.SEARCH_MAX} allowClear value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        <Select aria-label="Lọc trạng thái tiến độ" placeholder="Tất cả trạng thái" allowClear className={styles.filterSelect} value={status ?? ""} options={DASHBOARD_STATUS_OPTIONS} onChange={(value) => { setStatus(value || undefined); setPage(1); }} />
      </Space>
      <Table rowKey="evaluationId" dataSource={filtered} scroll={{ x: 850 }} locale={{ emptyText: error && !rows.length ? "Dữ liệu chưa tải được" : "Không có đơn vị phù hợp" }} pagination={{ current: Math.min(page, Math.max(1, Math.ceil(filtered.length / 10))), pageSize: 10, showSizeChanger: false, onChange: setPage, showTotal: (total) => `${total} đơn vị` }} columns={[
        { title: "STT", width: 64, align: "center", render: (_, row) => rows.indexOf(row) + 1 },
        { title: "Đơn vị", dataIndex: "unitName" },
        { title: "Trạng thái hồ sơ", render: (_, row) => <EvaluationStatusTag status={row.status}>{statusLabels[row.status] ?? "Chưa xác định"}</EvaluationStatusTag> },
        { title: "Thời gian nộp", dataIndex: "submittedAt", render: formatDate },
        { title: "Cập nhật gần nhất", dataIndex: "updatedAt", render: formatDate },
        { title: "Hồ sơ", render: (_, row) => <Button type="link" onClick={() => navigate(`/admin/records?periodId=${periodId}&evaluationId=${row.evaluationId}`)}>Xem chi tiết</Button> },
      ]} />
    </Card>
  </div>;
}
