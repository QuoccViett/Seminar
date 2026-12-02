import { useState } from "react";
import { Alert, Button, Card, Col, Input, Progress, Row, Select, Space, Statistic, Table, Typography } from "antd";
import { useNavigate } from "react-router-dom";
import EvaluationStatusTag from "../../components/common/EvaluationStatusTag";
import { statusLabels } from "../../components/records/SelfEvaluationCard";
import { formatDate, formatNumber, matchesName } from "./dashboardPresentation";
import styles from "./AdminDashboard.module.css";

export default function DashboardProgressTab({ overview, rows, error, onRetry, periodId }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState();
  const [page, setPage] = useState(1);
  const filtered = rows.filter((row) => matchesName(row.unitName, search) && (!status || row.status === status));
  const groups = [
    { label: "Đã nộp, không chờ bổ sung", count: overview.submittedCount, color: "var(--app-success)" },
    { label: "Chưa nộp hoặc đang làm dở", count: overview.notSubmittedCount, color: "var(--app-muted)" },
    { label: "Đang chờ bổ sung", count: overview.supplementPendingCount, color: "var(--app-warning)" },
  ];
  const percent = (count) => overview.totalUnits ? Math.round(count / overview.totalUnits * 10000) / 100 : 0;
  return <Space orientation="vertical" size={16} className={styles.fullWidth}>
    <Card title="Tiến độ nộp hồ sơ">
      <Typography.Paragraph><strong>{overview.submittedCount}/{overview.totalUnits}</strong> đơn vị đã hoàn thành nộp, không chờ bổ sung.</Typography.Paragraph>
      <Progress aria-label="Tiến độ nộp hồ sơ" percent={percent(overview.submittedCount)} format={(value) => `${formatNumber(value)}%`} />
      <Typography.Paragraph type="secondary">Ba nhóm dưới đây loại trừ nhau. Hồ sơ đã nộp đang được yêu cầu bổ sung được tính riêng vào nhóm chờ bổ sung.</Typography.Paragraph>
      <div className={styles.progressGroups}>{groups.map((group) => <div key={group.label}>
        <Typography.Text>{group.label}: <strong>{group.count}</strong> đơn vị ({formatNumber(percent(group.count))}%)</Typography.Text>
        <Progress aria-label={group.label} percent={percent(group.count)} strokeColor={group.color} showInfo={false} />
      </div>)}</div>
      {!overview.totalUnits && <Typography.Text>Chưa có đơn vị tham gia kỳ đánh giá.</Typography.Text>}
    </Card>
    <Row gutter={[16, 16]}>
      <Col xs={24} lg={8}><Card title="Tiến độ chốt hồ sơ" className={styles.finalizationCard}>
        <div className={styles.finalizationContent}>
          <Progress type="circle" size={160} aria-label="Tiến độ chốt hồ sơ" aria-valuenow={overview.finalizedProgressPercent} percent={overview.finalizedProgressPercent} format={(value) => `${formatNumber(value)}%`} />
          <Typography.Text>Đã chốt: <strong>{overview.finalizedCount}/{overview.totalUnits}</strong> hồ sơ</Typography.Text>
        </div>
      </Card></Col>
      <Col xs={24} lg={16} className={styles.overviewRight}>
        <Card title="Nhóm trạng thái"><div className={styles.statusGrid}>{Object.entries(overview.statusCounts).map(([key, count]) => <EvaluationStatusTag key={key} status={key} count={count}>{statusLabels[key] ?? "Trạng thái khác"}: {count}</EvaluationStatusTag>)}</div></Card>
        <Card title="Kết quả chính thức từ hồ sơ đã chốt">
          <Typography.Paragraph type="secondary">Điểm thẩm định cuối cùng của {overview.finalizedCount} hồ sơ đã chốt trong kỳ.</Typography.Paragraph>
          <Row gutter={[20, 20]} className={styles.officialStats}>
            <Col xs={24} sm={8}><Statistic title="Tổng điểm đã chốt" value={overview.officialResults.totalFinalScore} formatter={formatNumber} /></Col>
            <Col xs={24} sm={8}><Statistic title="Điểm trung bình" value={overview.officialResults.averageFinalScore} formatter={formatNumber} /></Col>
            <Col xs={24} sm={8}><Statistic title="Tỷ lệ điểm trung bình" value={overview.officialResults.averageFinalPercent} suffix="%" formatter={formatNumber} /></Col>
          </Row>
        </Card>
      </Col>
    </Row>
    <Card title="Tiến độ từng đơn vị">
      {error && <Alert type="error" showIcon title={error} action={<Button onClick={onRetry}>Thử lại</Button>} />}
      <Space wrap className={styles.toolbar}>
        <Input aria-label="Tìm đơn vị theo tiến độ" placeholder="Tìm tên đơn vị" allowClear value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        <Select aria-label="Lọc trạng thái tiến độ" placeholder="Tất cả trạng thái" allowClear className={styles.filterSelect} value={status} options={Object.entries(statusLabels).map(([value, label]) => ({ value, label }))} onChange={(value) => { setStatus(value); setPage(1); }} />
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
  </Space>;
}
