import { useState } from "react";
import { Alert, Button, Card, Input, Select, Space, Table, Tag, Typography } from "antd";
import { useNavigate } from "react-router-dom";
import RatingTag from "../../components/common/RatingTag";
import EvaluationStatusTag from "../../components/common/EvaluationStatusTag";
import { statusLabels } from "../../components/records/SelfEvaluationCard";
import { ratingLabel } from "../../services/displayLabels";
import { formatDate, formatScore, matchesName } from "./dashboardPresentation";
import styles from "./AdminDashboard.module.css";

export default function DashboardLeaderboardTab({ rows, error, onRetry, periodId, updatedAt }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState();
  const [rating, setRating] = useState();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const ratingOptions = [...new Set(rows.map((row) => row.ratingLabel).filter(Boolean))].map((value) => ({ value, label: value }));
  const filtered = rows.filter((row) => matchesName(row.unitName, search) && (!status || row.status === status) && (!rating || row.ratingLabel === rating));
  const canRank = (row) => row.hasScore !== false && row.currentTotal != null && row.status !== "DRAFT";
  return <Card title="Bảng xếp hạng theo điểm hiệu lực">
    <Typography.Paragraph type="secondary">Điểm hiệu lực theo cách tính hiện hành: điểm thẩm định của ô đã duyệt, điểm tự chấm của ô chưa duyệt. Kết quả chưa chốt là tạm tính. Đồng điểm có cùng hạng điểm; thứ tự được ưu tiên theo thời gian nộp và thứ tự đơn vị.</Typography.Paragraph>
    <Typography.Paragraph>Tổng số: <strong>{rows.length}</strong> đơn vị. Tự động cập nhật mỗi 30 giây khi mở tab này.{updatedAt && <> Cập nhật thành công: <time dateTime={updatedAt.toISOString()}>{formatDate(updatedAt)}</time>.</>}</Typography.Paragraph>
    {error && <Alert type="error" showIcon title={error} action={<Button onClick={onRetry}>Thử lại</Button>} />}
    <Space wrap className={styles.toolbar}>
      <Input aria-label="Tìm đơn vị trong bảng xếp hạng" placeholder="Tìm tên đơn vị" allowClear value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
      <Select aria-label="Lọc phân loại" placeholder="Tất cả phân loại" allowClear className={styles.filterSelect} value={rating} options={ratingOptions} onChange={(value) => { setRating(value); setPage(1); }} />
      <Select aria-label="Lọc trạng thái xếp hạng" placeholder="Tất cả trạng thái" allowClear className={styles.filterSelect} value={status} options={Object.entries(statusLabels).map(([value, label]) => ({ value, label }))} onChange={(value) => { setStatus(value); setPage(1); }} />
    </Space>
    <Table rowKey="evaluationId" dataSource={filtered} scroll={{ x: 1000 }} locale={{ emptyText: error && !rows.length ? "Dữ liệu chưa tải được" : "Không có đơn vị phù hợp" }} pagination={{ current: Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize))), pageSize, pageSizeOptions: [10, 20, 50], showSizeChanger: true, onChange: (next, size) => { setPage(size !== pageSize ? 1 : next); setPageSize(size); }, showTotal: (total) => `${total} đơn vị` }} columns={[
      { title: "Thứ tự toàn kỳ", align: "center", width: 100, render: (_, row) => canRank(row) ? row.rank : "—" },
      { title: "Hạng điểm toàn kỳ", align: "center", width: 110, render: (_, row) => canRank(row) ? row.scoreRank : "—" },
      { title: "Đơn vị", dataIndex: "unitName", align: "center" },
      { title: "Tự chấm", dataIndex: "selfTotal", align: "center", render: formatScore },
      { title: "Điểm hiệu lực", dataIndex: "currentTotal", align: "center", render: formatScore },
      { title: "Xếp loại", align: "center", render: (_, row) => <Space wrap style={{ justifyContent: "center" }}><RatingTag color={row.ratingLabel ? row.ratingColor : null}>{row.ratingLabel ? ratingLabel(row.finalRating ?? row.suggestedRating, row.ratingLabel) : "Chưa xếp loại"}</RatingTag>{!row.isFinal && canRank(row) && <Tag>Tạm tính</Tag>}</Space> },
      { title: "Trạng thái", align: "center", render: (_, row) => <EvaluationStatusTag status={row.status}>{statusLabels[row.status] ?? "Chưa xác định"}</EvaluationStatusTag> },
      { title: "Hồ sơ", align: "center", render: (_, row) => <Button type="link" onClick={() => navigate(`/admin/records?periodId=${periodId}&evaluationId=${row.evaluationId}`)}>Xem chi tiết</Button> },
    ]} />
  </Card>;
}
