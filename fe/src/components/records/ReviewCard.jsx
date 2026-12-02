import { useEffect, useRef, useState } from "react";
import { ratingLabel, systemMessage } from "../../services/displayLabels";
import { Alert, Button, Card, Checkbox, Input, InputNumber, Modal, Space, Table, Typography } from "antd";
import { acceptAllScores, completeFirstReview, requestSupplement, reviewScores } from "../../services/evaluationService";
import { statusLabels, vietnamTime } from "./SelfEvaluationCard";
import AppPagination from "../common/AppPagination";
import EvidencePanel from "./EvidencePanel";
import { useRecordDrafts } from "../../contexts/WorkspaceContext";
import EvaluationStatusTag from "../common/EvaluationStatusTag";
import { NoteContent } from "./NoteEditor";
import { totalPoints } from "./scoreTotals";

const phaseLabels = { SETUP: "Thiết lập", SELF_EVAL: "Tự chấm", FIRST_REVIEW: "Thẩm định lần đầu", SUPPLEMENT: "Bổ sung", FINAL_REVIEW: "Thẩm định cuối", CLOSED: "Đã đóng" };
const CRITERIA_PAGE_SIZE = 5;

/** Chia trang theo tiêu chí lá, giữ đường dẫn nhóm ngay trong từng dòng. */
function reviewRows(criteria, groups = []) {
  return criteria.flatMap(({ children, ...row }) => children?.length
    ? reviewRows(children, [...groups, `${row.code} · ${row.name}`])
    : [{ ...row, groups }]);
}

/** So sánh song song và thao tác một hồ sơ từ snapshot backend, giữ nháp qua polling
 * Các quyền do server cấp, busyRef ngăn gửi lặp trước render và không dùng giờ máy để mở quyền
 * Parent tải lại sau ghi nhưng không remount cùng hồ sơ nên nháp ô lỗi hoặc chưa lưu vẫn được giữ
 */
export default function ReviewCard({ record, summary, ratingThresholds = [], disconnected, onReload, onBusyChange, onDirtyChange, onFinalize }) {
  const [drafts, setDrafts] = useRecordDrafts(`review:${record.id}`); const [states, setStates] = useState({});
  const [page, setPage] = useState(1);
  const criteriaRef = useRef(null);
  const rows = reviewRows(record.criteria);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(rows.length / CRITERIA_PAGE_SIZE)));
  useEffect(() => {
    criteriaRef.current?.scrollIntoView?.({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }, [record.id, currentPage]);
  const leaves = (items) => items.flatMap((item) => item.children?.length ? leaves(item.children) : [item]);
  const savedItems = leaves(record.criteria).filter((item) => item.needsSupplement).map((item) => ({ criterionId: item.criterionId, note: item.supplementNote ?? "" }));
  const [supplementDraft, setSupplementDraft] = useState(null);
  const items = supplementDraft ?? savedItems;
  const selected = items.map((item) => item.criterionId);
  const notes = Object.fromEntries(items.map((item) => [item.criterionId, item.note]));
  const supplementDirty = supplementDraft !== null && JSON.stringify(supplementDraft) !== JSON.stringify(savedItems);
  const [busy, setBusy] = useState(false); const [notice, setNotice] = useState(null);
  const busyRef = useRef(false);
  const permissions = record.permissions ?? {};
  const scoreDirty = Object.keys(drafts).length > 0;
  const dirty = scoreDirty || supplementDirty;
  const selfTotal = totalPoints(record.criteria);
  const adminTotal = totalPoints(record.criteria, drafts, "adminScore");
  useEffect(() => { onDirtyChange?.(record.id, dirty); }, [record.id, dirty, onDirtyChange]);

  /** Chặn thao tác chồng lấn và báo cha khóa chọn hồ sơ trong lúc gửi lệnh */
  function begin() {
    if (busyRef.current) return false;
    busyRef.current = true; setBusy(true); onBusyChange(true); setNotice(null); return true;
  }

  /** Mở khóa sau cả thành công và lỗi, không xóa nháp chưa được backend xác nhận */
  function finish() { busyRef.current = false; setBusy(false); onBusyChange(false); }

  /** Xác nhận trước lệnh thay nhiều điểm hoặc chuyển trạng thái, Ant Modal quản lý focus bàn phím
   * Chỉ gọi action sau xác nhận, backend vẫn kiểm lại quyền và dữ liệu đã đổi trong lúc hộp thoại mở
   */
  function confirm(action, title) {
    Modal.confirm({ title, content: "Máy chủ sẽ kiểm tra lại điều kiện trước khi thực hiện", okText: "Xác nhận", cancelText: "Quay lại", onOk: action });
  }

  /** Khởi tạo nháp đầy đủ từ dữ liệu server, phân biệt null chủ động với giá trị mặc định
   * Điểm chưa duyệt mặc định bằng self, lý do được giữ khi người dùng chỉ đổi điểm
   */
  function change(row, field, value) {
    setDrafts((current) => ({ ...current, [row.criterionId]: { adminScore: row.adminScore ?? row.selfScore ?? 0, adminComment: row.adminComment ?? "", ...current[row.criterionId], [field]: value } }));
    setStates((current) => ({ ...current, [row.criterionId]: "Chưa lưu" }));
  }

  /** Lưu một ô hoặc toàn bộ nháp qua batch, xóa đúng các ô thành công và giữ lỗi từng mục
   * Ô chưa sửa có thể chấp nhận riêng bằng giá trị mặc định, HTTP 200 vẫn phải đọc từng ok
   */
  async function save(row) {
    const entries = row ? [[row.criterionId, drafts[row.criterionId] ?? { adminScore: row.adminScore ?? row.selfScore ?? 0, adminComment: row.adminComment ?? "" }]] : Object.entries(drafts);
    if (!entries.length || !begin()) return;
    try {
      const result = await reviewScores(record.id, entries.map(([criterionId, body]) => ({ criterionId, ...body })));
      const saved = result.results.filter((item) => item.ok).map((item) => item.criterionId);
      setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !saved.includes(id))));
      setStates((current) => ({ ...current, ...Object.fromEntries(result.results.map((item) => [item.criterionId, item.ok ? "Đã lưu" : systemMessage(item.error.message, "Không thể lưu tiêu chí")])) }));
      setNotice({ type: result.results.some((item) => !item.ok) ? "error" : "success", text: result.results.some((item) => !item.ok) ? "Có tiêu chí chưa lưu được, vui lòng xem lỗi từng ô" : "Đã lưu thẩm định" });
      await onReload();
    } catch (failure) { setNotice({ type: "error", text: failure.message || "Không thể lưu điểm thẩm định" }); }
    finally { finish(); }
  }

  /** Gọi lệnh nguyên tử rồi tải snapshot mới, lỗi giữ nguyên lựa chọn để người dùng kiểm tra */
  async function execute(action, success) {
    if (!begin()) return;
    try { await action(); await onReload(); setNotice({ type: "success", text: success }); }
    catch (failure) { setNotice({ type: "error", text: failure.message || "Không thể hoàn tất thao tác thẩm định" }); }
    finally { finish(); }
  }

  /** Lưu hướng dẫn chờ mở; không đặt lịch hoặc gửi yêu cầu tới UNIT tại hồ sơ này. */
  async function supplement() {
    if (!begin()) return;
    try {
      await requestSupplement(record.id, { items });
      await onReload(); setSupplementDraft(null);
      setNotice({ type: "success", text: "Đã lưu yêu cầu chờ mở bổ sung. Lịch chung được thiết lập khi chuyển giai đoạn kỳ." });
    } catch (failure) { setNotice({ type: "error", text: failure.message || "Không thể lưu yêu cầu chờ mở" }); }
    finally { finish(); }
  }

  const disabled = busy || disconnected;
  // Render chỉ đọc dữ liệu công khai, baseline không chứa key kho tệp và React hiển thị văn bản thuần
  const columns = [
    { title: "Tiêu chí & điểm tối đa", width: 280, render: (_, row) => <Space orientation="vertical" size={12}>{row.groups.length > 0 && <Typography.Text type="secondary">{row.groups.join(" / ")}</Typography.Text>}<Typography.Text strong>{row.code} · {row.name}</Typography.Text><Typography.Text>Tối đa: {row.maxScore} điểm</Typography.Text>{row.description && <Typography.Text type="secondary">{row.description}</Typography.Text>}{row.supplementNote && <Typography.Text>Yêu cầu bổ sung: {row.supplementNote}</Typography.Text>}</Space> },
    { title: "Cơ sở tự chấm & minh chứng", width: 400, render: (_, row) => row.children?.length ? null : <Space orientation="vertical" size={12} style={{ width: "100%" }}><Typography.Text strong>Điểm: {row.selfScore ?? 0}</Typography.Text>{row.selfNote ? <NoteContent value={row.selfNote} /> : <Typography.Text type="secondary">Chưa có diễn giải</Typography.Text>}{row.supplementBaseline && <Typography.Text type="secondary">Trước bổ sung: {row.supplementBaseline.content.selfScore ?? "Chưa nhập"} điểm · {row.supplementBaseline.content.selfNote || "Chưa có diễn giải"} · {row.supplementChanged ? "Đã thay đổi nội dung" : "Chưa thay đổi nội dung"}</Typography.Text>}<EvidencePanel evaluationId={record.id} row={{ ...row, canEditSelf: false }} disabled={disabled} /></Space> },
    { title: "Điểm Admin chấm", align: "right", width: 190, render: (_, row) => row.children?.length ? null : <Space orientation="vertical" size={12} style={{ width: "100%" }}>
      <InputNumber aria-label={`Điểm thẩm định ${row.code}`} controls={false} min={0} max={row.maxScore} precision={2} value={drafts[row.criterionId] ? drafts[row.criterionId].adminScore : row.adminScore ?? row.selfScore ?? 0} disabled={disabled || !permissions.canReview} onChange={(value) => change(row, "adminScore", value)} />
      <Typography.Text type="secondary">{row.reviewedAt ? `Đã duyệt: ${row.reviewedByName ?? "Quản trị viên"} · ${vietnamTime(row.reviewedAt)}` : "Chưa thẩm định"}</Typography.Text>
      {row.supplementBaseline?.review && <Typography.Text type="secondary">Điểm duyệt trước bổ sung: {row.supplementBaseline.review.adminScore ?? "Chưa duyệt"} · {row.supplementBaseline.review.adminComment || "Không có lý do"}</Typography.Text>}
    </Space> },
    { title: "Bình luận / Ý kiến thẩm định", width: 330, render: (_, row) => row.children?.length ? null : <Space orientation="vertical" size={12} style={{ width: "100%" }}>
      <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} aria-label={`Lý do thẩm định ${row.code}`} maxLength={5000} placeholder="Ghi lý do khi thay đổi điểm, ví dụ: Trừ 2 điểm do thiếu kế hoạch quý 3" value={drafts[row.criterionId] ? drafts[row.criterionId].adminComment : row.adminComment ?? ""} disabled={disabled || !permissions.canReview} onChange={(event) => change(row, "adminComment", event.target.value)} />
      <Button disabled={disabled || !permissions.canReview} onClick={() => save(row)}>Lưu tiêu chí {row.code}</Button><Typography.Text role="status">{states[row.criterionId]}</Typography.Text>
      <Checkbox aria-label={`Chọn bổ sung ${row.code}`} checked={selected.includes(row.criterionId)} disabled={disabled || !permissions.canRequestSupplement || scoreDirty} onChange={(event) => setSupplementDraft(event.target.checked ? [...items, { criterionId: row.criterionId, note: "" }] : items.filter((item) => item.criterionId !== row.criterionId))}>Yêu cầu bổ sung</Checkbox>
      {selected.includes(row.criterionId) && <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} aria-label={`Yêu cầu bổ sung ${row.code}`} disabled={disabled || !permissions.canRequestSupplement} maxLength={5000} value={notes[row.criterionId] ?? ""} onChange={(event) => setSupplementDraft(items.map((item) => item.criterionId === row.criterionId ? { ...item, note: event.target.value } : item))} />}
    </Space> },
  ];

  return <Card className="review-card" title={`${record.unit.name} · ${record.period.name}`} extra={<EvaluationStatusTag status={record.status}>{statusLabels[record.status]}</EvaluationStatusTag>}>
    <Space orientation="vertical" size={24} style={{ width: "100%", minWidth: 0 }}>
      <Typography.Text strong>Tổng tự chấm: {selfTotal}/{summary.maxTotalScore} · {summary.ratingLabel}</Typography.Text>
      <Typography.Text strong role="status">Tổng điểm Admin: {adminTotal}/{summary.maxTotalScore}{dirty ? " · Có thay đổi chưa lưu" : " · Các ô chưa duyệt tạm tính bằng điểm tự chấm"}</Typography.Text>
      <Typography.Text>Lượt đầu: {vietnamTime(record.firstReviewedAt)} · Giai đoạn: {phaseLabels[record.period.phase] ?? "Chưa xác định"}</Typography.Text>
      {record.supplementStartAt && <Alert type="info" showIcon title={`Lịch bổ sung: ${vietnamTime(record.supplementStartAt)} đến trước ${vietnamTime(record.supplementDeadline)} theo giờ Việt Nam`} />}
      {record.finalResult && <Alert type="success" title={`Đã chốt: ${record.finalResult.score} điểm · ${record.finalResult.percent}% · ${ratingLabel(record.finalResult.rating, record.finalResult.ratingLabel, ratingThresholds)}`} />}
      {disconnected && <Alert type="warning" title="Chưa tải lại được quyền từ máy chủ, vui lòng làm mới" />}
      <section ref={criteriaRef} className="review-criteria" aria-label="Tiêu chí thẩm định">
        <AppPagination label="Phân trang tiêu chí phía trên" current={page} total={rows.length} pageSize={CRITERIA_PAGE_SIZE} disabled={disabled} onChange={setPage} showTotal={(total, range) => `Tiêu chí ${range[0]}–${range[1]} / ${total}`} />
        <Table className="review-table" tableLayout="fixed" rowKey="criterionId" dataSource={rows.slice((currentPage - 1) * CRITERIA_PAGE_SIZE, currentPage * CRITERIA_PAGE_SIZE)} columns={columns} pagination={false} scroll={{ x: 1200 }} summary={() => <Table.Summary.Row><Table.Summary.Cell index={0}><strong>Tổng điểm toàn hồ sơ</strong></Table.Summary.Cell><Table.Summary.Cell index={1}><strong>{selfTotal}/{summary.maxTotalScore}</strong></Table.Summary.Cell><Table.Summary.Cell index={2}><strong>{adminTotal}/{summary.maxTotalScore}</strong></Table.Summary.Cell><Table.Summary.Cell index={3} /></Table.Summary.Row>} />
        <AppPagination label="Phân trang tiêu chí phía dưới" current={page} total={rows.length} pageSize={CRITERIA_PAGE_SIZE} disabled={disabled} onChange={setPage} showTotal={(total, range) => `Tiêu chí ${range[0]}–${range[1]} / ${total}`} />
      </section>
      <div className="review-action-grid"><Button type="primary" loading={busy} disabled={disabled || !dirty || !permissions.canReview} onClick={() => save()}>Lưu tất cả thẩm định</Button><Button disabled={disabled || dirty || !permissions.canReview} onClick={() => confirm(() => execute(() => acceptAllScores(record.id), "Đã chấp nhận các ô chưa duyệt"), "Chấp nhận toàn bộ ô chưa duyệt?")}>Chấp nhận các ô chưa duyệt</Button><Button disabled={disabled || dirty || !permissions.canCompleteFirstReview} onClick={() => confirm(() => execute(() => completeFirstReview(record.id), "Đã hoàn tất thẩm định lần đầu"), savedItems.length ? "Hoàn tất thẩm định lần đầu và đưa vào Chờ mở bổ sung?" : "Hoàn tất thẩm định lần đầu không có yêu cầu bổ sung?")}>Hoàn tất thẩm định lần đầu</Button><Button disabled={disabled || dirty || record.period.phase !== "FINAL_REVIEW" || !permissions.canFinalize} title={record.period.phase !== "FINAL_REVIEW" ? "Chỉ có thể xem trước và chốt khi kỳ ở giai đoạn thẩm định cuối" : undefined} onClick={() => onFinalize([record.id])}>Xem trước và chốt hồ sơ</Button></div>
      {dirty && <Typography.Text type="warning">Có nháp chưa lưu, cần xử lý trước khi hoàn tất lượt đầu, yêu cầu bổ sung hoặc chốt</Typography.Text>}
      {permissions.canRequestSupplement && <Space wrap size={16}>
        <Button disabled={disabled || scoreDirty || !supplementDirty || items.some((item) => !item.note.trim())} onClick={supplement}>Lưu yêu cầu chờ mở bổ sung</Button>
        <Typography.Text>{savedItems.length} tiêu chí đã lưu yêu cầu. Sau khi hoàn tất lượt đầu, hồ sơ có yêu cầu sẽ vào Chờ mở bổ sung.</Typography.Text>
      </Space>}
      {notice && <Alert type={notice.type} showIcon title={notice.text} />}
    </Space>
  </Card>;
}
