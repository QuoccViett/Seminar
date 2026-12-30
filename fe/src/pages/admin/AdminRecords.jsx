import PaginatedTable from "../../components/common/PaginatedTable";
import { useCallback, useEffect, useRef, useState } from "react";
import { systemMessage, ratingLabel } from "../../services/displayLabels";
import { useSearchParams } from "react-router-dom";
import { Alert, Button, Checkbox, ConfigProvider, Empty, Modal, Popconfirm, Select, Space, Typography } from "antd";
import viVN from "antd/locale/vi_VN";
import { evaluationPeriodService } from "../../services/evaluationPeriodService";
import { finalizeEvaluations, getReview, getScoreSummary, listEvaluations, previewFinalize } from "../../services/evaluationService";
import { statusLabels } from "../../components/records/SelfEvaluationCard";
import SupplementTransitionModal from "../../components/records/SupplementTransitionModal";
import ReviewCard from "../../components/records/ReviewCard";
import FeedbackPanel from "../../components/records/FeedbackPanel";
import { usePeriodSelection } from "../../services/periodSelection";
import { PAGE_SIZE, allPages } from "../../services/pagination";
import EvaluationStatusTag from "../../components/common/EvaluationStatusTag";
import { startVisiblePolling } from "../../services/visiblePolling";
import PeriodPhaseSelect from "../../components/records/PeriodPhaseSelect";

const hasFinalizePermission = (record) => record?.period.phase === "FINAL_REVIEW" && record.permissions?.canFinalize === true;
const FINALIZE_BATCH_LIMIT = 100;

function chunkIds(ids, size = FINALIZE_BATCH_LIMIT) {
  const chunks = [];
  for (let index = 0; index < ids.length; index += size) chunks.push(ids.slice(index, index + size));
  return chunks;
}

/** Quản lý danh sách, thẩm định và chốt hàng loạt bằng backend thật
 * Danh sách phân trang server, quyền phase và preview đều do server tính
 * Kết quả request tới muộn bị bỏ qua khi đổi hồ sơ, polling không remount nháp của cùng hồ sơ
 */
export default function AdminRecords() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [periods, setPeriods] = useState([]); const [periodId, setPeriodId] = usePeriodSelection();
  const [page, setPage] = useState(1); const [rows, setRows] = useState({ items: [], total: 0 });
  const [reviewQueue, setReviewQueue] = useState();
  const [status,setStatus] = useState(() => ["DRAFT","SUPPLEMENT_REQUESTED"].includes(searchParams.get("status")) ? searchParams.get("status") : undefined);
  const [detail, setDetail] = useState(null); const [detailError, setDetailError] = useState(false);
  const [error, setError] = useState(""); const [listLoading, setListLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false); const [recordBusy, setRecordBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false); const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState([]); const [phaseOptions, setPhaseOptions] = useState(null);
  const [selectionRecords, setSelectionRecords] = useState([]); const [dirtyRecords, setDirtyRecords] = useState({});
  const [selectAllLoading, setSelectAllLoading] = useState(false);
  const [phaseTarget, setPhaseTarget] = useState(); const [finalize, setFinalize] = useState(null);
  const [supplementDialog, setSupplementDialog] = useState(false);
  const detailRequest = useRef(0);
  const opener = useRef(null);
  const activeId = useRef(null); const sending = useRef(false);
  const busy = recordBusy || actionBusy || detailLoading;
  const canTransition = Boolean(phaseTarget && phaseTarget !== phaseOptions?.phase && phaseOptions?.options.some((item) => item.phase === phaseTarget && item.allowed));
  const transitionDisabled = busy || !canTransition || Object.values(dirtyRecords).some(value=>value===periodId);

  // Ưu tiên snapshot mới nhất; giữ metadata của các hồ sơ đã chọn ở trang khác.
  const canPreviewRecord = (id) => {
    const snapshots = [rows.items.find((item) => item.id === id), detail?.record.id === id ? detail.record : null].filter(Boolean);
    if (!snapshots.length) snapshots.push(selectionRecords.find((item) => item.id === id));
    return snapshots.every(hasFinalizePermission) && !dirtyRecords[id] && !(activeId.current === id && detailError);
  };
  const canPreviewSelected = selected.length > 0 && selected.every(canPreviewRecord);
  const onDirtyChange = useCallback((id, dirty) => setDirtyRecords(current => {
    const owner = dirty ? periodId : null;
    return current[id] === owner ? current : { ...current, [id]: owner };
  }), [periodId]);

  /** Mở hồ sơ từ URL cả khi quay lại lịch sử trình duyệt, bỏ lệnh trùng hồ sơ đang chọn
   * API vẫn kiểm quyền và kỳ thực, query không được dùng làm dữ liệu hoặc identity
   */
  useEffect(() => {
    const linkedPeriodId = searchParams.get("periodId");
    const linkedEvaluationId = searchParams.get("evaluationId");
    if (!linkedPeriodId || !linkedEvaluationId || activeId.current === linkedEvaluationId) return;
    setPeriodId(linkedPeriodId);
    void inspect(linkedEvaluationId);
  }, [searchParams]);

  /** Tải bộ lọc kỳ một lần, bỏ kết quả đến sau khi trang đã đóng */
  useEffect(() => {
    let active = true;
    allPages((params) => evaluationPeriodService.getEvaluationPeriods(params)).then((items) => { if (active) setPeriods(items); }).catch((failure) => { if (active) setError(failure.message || "Không thể tải kỳ đánh giá"); });
    return () => { active = false; };
  }, []);

  /** Đọc đúng trang và kỳ hiện tại, làm mới không xóa hồ sơ và nháp đang thẩm định */
  useEffect(() => {
    let active = true; setListLoading(true);
    listEvaluations({ periodId, page, pageSize: PAGE_SIZE, reviewQueue, ...(status ? {status} : {}) }).then((result) => {
      if (!active) return;
      setRows(result);
      if (page > Math.max(1, Math.ceil(result.total / PAGE_SIZE))) setPage(Math.max(1, Math.ceil(result.total / PAGE_SIZE)));
      const lockedIds = new Set(result.items.filter((item) => !hasFinalizePermission(item)).map((item) => item.id));
      setSelected((current) => current.filter((id) => !lockedIds.has(id)));
    }).catch((failure) => { if (active) { setRows({ items: [], total: 0 }); setSelected([]); setSelectionRecords([]); setError(failure.message || "Không thể tải danh sách hồ sơ"); } }).finally(() => { if (active) setListLoading(false); });
    return () => { active = false; };
  }, [periodId, page, refresh, reviewQueue, status]);

  /** Đọc cạnh phase từ backend khi chọn kỳ hoặc sau thao tác làm thay đổi hồ sơ
   * Không dựng quyền chuyển phase bằng đồng hồ hoặc số hồ sơ do FE tính
   */
  useEffect(() => {
    let active = true; setPhaseTarget(undefined); setPhaseOptions(null);
    if (!periodId) { setPhaseOptions(null); return undefined; }
    evaluationPeriodService.getPhaseOptions(periodId).then((result) => { if (active) setPhaseOptions(result); }).catch((failure) => { if (active) { setPhaseOptions(null); setError(failure.message || "Không thể tải quyền chuyển giai đoạn"); } });
    return () => { active = false; };
  }, [periodId, refresh]);

  /** Tải lại cùng hồ sơ và tổng, giữ nháp ở ReviewCard qua khóa React không đổi
   * Danh tính request phải còn trùng hồ sơ đang chọn để phản hồi chậm không ghi đè màn khác
   */
  const reloadDetail = useCallback(async (id) => {
    const request = ++detailRequest.current;
    try {
      const record = await getReview(id);
      const summary = record.summary ?? await getScoreSummary(id);
      if (activeId.current === id && request === detailRequest.current) { setDetail({ record, summary }); setDetailError(false); }
      return record;
    } catch (failure) {
      if (activeId.current === id && request === detailRequest.current) { setDetailError(true); setError(failure.message || "Không thể tải chi tiết hồ sơ"); }
      throw failure;
    }
  }, []);

  const detailId = detail?.record.id;
  /** Poll tab đang hiện, lỗi polling khóa thao tác nhưng giữ nháp */
  useEffect(() => {
    if (!detailId) return undefined;
    const stop = startVisiblePolling(async () => {
      if (sending.current) return;
      try { await reloadDetail(detailId); } catch { return false; }
    }, { intervalMs: 30000, immediate: false });
    const onVisible = () => { if (document.visibilityState === "visible" && !sending.current) setRefresh((value) => value + 1); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => { stop(); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", onVisible); };
  }, [detailId, reloadDetail]);

  /** Chọn hồ sơ mới có chủ đích, xóa chi tiết cũ để không nhầm dữ liệu khi đang tải */
  async function inspect(id) {
    activeId.current = id; setDetail(null); setDetailError(false); setDetailLoading(true); setError("");
    try {
      const record = await reloadDetail(id);
      if (activeId.current === id) {
        setPeriodId(record.period.id);
        setSearchParams({ periodId: record.period.id, evaluationId: id }, { replace: true });
      }
    } catch { /* Lỗi công khai đã được reloadDetail hiển thị */ }
    finally { setDetailLoading(false); }
  }

  /** Tải lại sau lệnh ghi và yêu cầu cập nhật danh sách cùng quyền chuyển phase */
  async function afterWrite() {
    if (activeId.current) await reloadDetail(activeId.current);
    setRefresh((value) => value + 1);
  }

  function changeReviewQueue(value) {
    setStatus(undefined);
    setReviewQueue(value === reviewQueue ? undefined : value);
    setPage(1); setSelected([]); setSelectionRecords([]);
  }

  /** Chọn hoặc bỏ chọn toàn bộ hồ sơ đủ điều kiện chốt trên tất cả các trang của bộ lọc hiện tại */
  async function toggleSelectAllPages(checked) {
    if (!checked) {
      setSelected([]);
      setSelectionRecords([]);
      return;
    }
    if (rows.total <= rows.items.length) {
      const eligible = rows.items.filter((item) => hasFinalizePermission(item) && !dirtyRecords[item.id]);
      setSelected(eligible.map((item) => item.id));
      setSelectionRecords(eligible);
      return;
    }
    setSelectAllLoading(true);
    setError("");
    try {
      const allItems = await allPages((params) => listEvaluations({ ...params, periodId, reviewQueue, ...(status ? { status } : {}) }));
      const eligible = allItems.filter((item) => hasFinalizePermission(item) && !dirtyRecords[item.id]);
      setSelected(eligible.map((item) => item.id));
      setSelectionRecords(eligible);
    } catch (failure) {
      setError(failure.message || "Không thể tải toàn bộ danh sách hồ sơ để chọn tất cả");
    } finally {
      setSelectAllLoading(false);
    }
  }

  /** Xem trước các hồ sơ đã chọn, một mục lỗi không ngăn người dùng xem các mục còn lại */
  async function openFinalize(ids) {
    if (sending.current || listLoading || !ids.length || !ids.every(canPreviewRecord)) return;
    sending.current = true; setActionBusy(true); setError("");
    try {
      const results = [];
      for (const batch of chunkIds(ids)) {
        const chunk = await previewFinalize(batch);
        results.push(...(chunk.results ?? []));
      }
      setFinalize({ ids, results, done: false });
    }
    catch (failure) { setError(failure.message || "Không thể xem trước kết quả chốt"); }
    finally { sending.current = false; setActionBusy(false); }
  }

  /** Xác nhận chốt đúng danh sách đã preview, giữ kết quả riêng của cả mục thành công và thất bại
   * Backend kiểm lại từng hồ sơ sau khóa, giao diện không coi preview cũ là quyền ghi
   * Chỉ giữ tên đơn vị để định danh dòng, nhãn xếp loại phải lấy từ kết quả chốt thực tế
   */
  async function confirmFinalize() {
    if (sending.current || !finalize) return;
    sending.current = true; setActionBusy(true);
    try {
      const merged = [];
      for (const batch of chunkIds(finalize.ids)) {
        const chunk = await finalizeEvaluations(batch);
        merged.push(...(chunk.results ?? []));
      }
      setFinalize((current) => ({ ...current, results: merged.map((item) => ({ ...item, unitName: current.results.find((preview) => preview.evaluationId === item.evaluationId)?.data?.unitName })), done: true }));
      await afterWrite();
    } catch (failure) { setError(failure.message || "Không thể chốt các hồ sơ đã chọn"); }
    finally { sending.current = false; setActionBusy(false); }
  }

  /** Gửi cạnh phase đã chọn và tải lại snapshot, mọi điều kiện do backend kiểm trong transaction */
  async function transition() {
    if (sending.current || !periodId || transitionDisabled) return;
    sending.current = true; setActionBusy(true);
    try { await evaluationPeriodService.transitionPhase(periodId, phaseTarget); await afterWrite(); setError(""); }
    catch (failure) { setError(failure.message || "Không thể chuyển giai đoạn kỳ"); }
    finally { sending.current = false; setActionBusy(false); }
  }

  return <ConfigProvider locale={viVN}><Space className="records-page" orientation="vertical" size={24} style={{ width: "100%" }}>
    <Typography.Title level={2} style={{ margin: 0 }}>Thẩm định hồ sơ đơn vị</Typography.Title>
    <Space className="records-toolbar" wrap size={[16, 16]}><Select aria-label="Lọc kỳ đánh giá" allowClear disabled={busy} placeholder="Tất cả kỳ" style={{ width: 300 }} value={periodId} options={periods.map((period) => ({ value: period.id, label: period.name }))} onChange={(value) => { setPeriodId(value); setPage(1); setSelected([]); setSelectionRecords([]); activeId.current = null; setDetail(null); }} /><Button aria-label="Làm mới" loading={listLoading} disabled={busy} onClick={() => { setRefresh((value) => value + 1); if (activeId.current) void reloadDetail(activeId.current).catch(() => {}); }}>Làm mới</Button><Button disabled={busy || listLoading || !canPreviewSelected} onClick={() => openFinalize(selected)}>Xem trước và chốt đã chọn ({selected.length})</Button>
      <Button type={reviewQueue === "FIRST_REVIEW" ? "primary" : "default"} aria-pressed={reviewQueue === "FIRST_REVIEW"} disabled={busy || listLoading} onClick={() => changeReviewQueue("FIRST_REVIEW")}>Chấm lần đầu ({rows.reviewQueueCounts?.firstReview ?? "—"})</Button>
      <Button type={reviewQueue === "PENDING_SUPPLEMENT" ? "primary" : "default"} aria-pressed={reviewQueue === "PENDING_SUPPLEMENT"} disabled={busy || listLoading} onClick={() => changeReviewQueue("PENDING_SUPPLEMENT")}>Chờ mở bổ sung ({rows.reviewQueueCounts?.pendingSupplement ?? "—"})</Button>
      <Button type={reviewQueue === "SUPPLEMENT_REVIEW" ? "primary" : "default"} aria-pressed={reviewQueue === "SUPPLEMENT_REVIEW"} disabled={busy || listLoading} onClick={() => changeReviewQueue("SUPPLEMENT_REVIEW")}>Chấm hồ sơ bổ sung ({rows.reviewQueueCounts?.supplementReview ?? "—"})</Button>
    </Space>
    {status && <Space wrap>Đang lọc: {statusLabels[status]}<Button onClick={()=>{setStatus(undefined);setPage(1);setSearchParams(periodId?{periodId}:{},{replace:true});}}>Xem mọi trạng thái</Button></Space>}
    {reviewQueue && <Typography.Text>{reviewQueue === "FIRST_REVIEW" ? "Đang xem hồ sơ chưa hoàn tất thẩm định lần đầu." : reviewQueue === "PENDING_SUPPLEMENT" ? "Đang xem hồ sơ đã hoàn tất lượt đầu, có tiêu chí yêu cầu bổ sung và chưa được kích hoạt." : "Đang xem hồ sơ đã nộp hoặc hết hạn bổ sung, còn tiêu chí cần chấm lại."} Nhấn lại nút đang chọn để xem tất cả hồ sơ.</Typography.Text>}
    {phaseOptions && <Space className="records-toolbar" wrap size={[16, 16]}><Typography.Text>Giai đoạn:</Typography.Text><PeriodPhaseSelect phase={phaseOptions.phase} options={phaseOptions.options} value={phaseTarget} disabled={busy} onChange={setPhaseTarget} />{phaseTarget === "SUPPLEMENT" ? <Button disabled={transitionDisabled} onClick={() => setSupplementDialog(true)}>Chuyển giai đoạn</Button> : <Popconfirm title="Chuyển giai đoạn kỳ?" description="Máy chủ sẽ kiểm lại trạng thái toàn bộ hồ sơ" okText="Chuyển giai đoạn" cancelText="Quay lại" onConfirm={transition}><Button disabled={transitionDisabled}>Chuyển giai đoạn</Button></Popconfirm>}</Space>}
    {error && <Alert type="error" showIcon title={error} />}
    <PaginatedTable rowKey="id" loading={listLoading || selectAllLoading} dataSource={rows.items} rowSelection={{
      selectedRowKeys: selected,
      preserveSelectedRowKeys: true,
      columnTitle: (() => {
        const eligibleOnPage = rows.items.filter((item) => hasFinalizePermission(item) && !dirtyRecords[item.id]);
        const allPageSelected = eligibleOnPage.length > 0 && eligibleOnPage.every((item) => selected.includes(item.id));
        const allChecked = rows.total <= rows.items.length ? allPageSelected : selected.length > 0 && allPageSelected && selected.length >= Math.min(rows.total, selectionRecords.length || rows.total);
        return (
          <Checkbox
            aria-label="Chọn tất cả hồ sơ đủ điều kiện trên mọi trang"
            disabled={busy || listLoading || selectAllLoading || !eligibleOnPage.length}
            checked={allChecked && selected.length > 0}
            indeterminate={selected.length > 0 && !allChecked}
            onChange={(event) => { void toggleSelectAllPages(event.target.checked); }}
          />
        );
      })(),
      onChange: (ids, records) => { setSelected(ids); setSelectionRecords(records); },
      getCheckboxProps: (row) => ({ disabled: busy || listLoading || selectAllLoading || !hasFinalizePermission(row) }),
    }} locale={{ emptyText: <Empty description="Chưa có hồ sơ" /> }} pagination={{ current: page, pageSize: PAGE_SIZE, total: rows.total, onChange: setPage, disabled: busy }} columns={[
      { title: "Đơn vị", render: (_, row) => row.unit.name }, { title: "Kỳ", render: (_, row) => row.period.name },
      { title: "Trạng thái", render: (_, row) => row.status === "PENDING_REVIEW" && row.firstReviewedAt
        ? <EvaluationStatusTag status="FIRST_REVIEWED">Đã thẩm định lần đầu</EvaluationStatusTag>
        : <EvaluationStatusTag status={row.status}>{statusLabels[row.status] || "Chưa xác định"}</EvaluationStatusTag> },
      { title: "Tiến độ thẩm định", render: (_, row) => row.reviewProgress ? <Space orientation="vertical" size={0}>
        <Typography.Text>Đã chấm {row.reviewProgress.reviewed}/{row.reviewProgress.total} tiêu chí</Typography.Text>
        {row.reviewProgress.firstReview && row.reviewProgress.total > 0 && row.reviewProgress.reviewed === row.reviewProgress.total && <Typography.Text type="warning">Cần xác nhận hoàn tất</Typography.Text>}
        {row.reviewProgress.supplementRemaining > 0 && <Typography.Text type="warning">Còn {row.reviewProgress.supplementRemaining} tiêu chí cần chấm lại</Typography.Text>}
        {row.reviewProgress.pendingSupplement > 0 && <Typography.Text type="warning">Chờ mở bổ sung: {row.reviewProgress.pendingSupplement} tiêu chí</Typography.Text>}
        {row.firstReviewedAt && <Typography.Text type="secondary">Đã hoàn tất thẩm định lần đầu</Typography.Text>}
      </Space> : "—" },
      { title: "Chi tiết", render: (_, row) => <Button disabled={busy} onClick={event => {opener.current=event.currentTarget;void inspect(row.id);}}>Thẩm định {row.unit.code}</Button> },
    ]} />
    {detail && <Space wrap>
      <Button disabled={busy} onClick={()=>{activeId.current=null;setSearchParams({}, {replace:true});setDetail(null);opener.current?.focus();}}>Quay lại danh sách</Button>
      {rows.items.some((row,index)=>index>0 && rows.items[index-1].id===detailId) &&
        <Button disabled={busy || dirtyRecords[detailId]} onClick={()=>inspect(rows.items[rows.items.findIndex(r=>r.id===detailId)+1].id)}>Hồ sơ kế tiếp</Button>}
    </Space>}
    {detail && <ReviewCard key={detail.record.id} record={detail.record} summary={detail.summary} ratingThresholds={periods.find((period) => period.id === detail.record.period.id)?.ratingThresholds} disconnected={detailError || actionBusy} onReload={afterWrite} onBusyChange={(value) => { sending.current = value; setRecordBusy(value); }} onDirtyChange={onDirtyChange} onFinalize={openFinalize} />}
    {detail && <FeedbackPanel key={`feedback-${detail.record.id}`} evaluationId={detail.record.id} status={detail.record.status} />}
    {supplementDialog && phaseOptions && <SupplementTransitionModal periodId={periodId} options={phaseOptions} onClose={() => setSupplementDialog(false)} onChanged={afterWrite} />}
    <Modal title={finalize?.done ? "Kết quả chốt từng hồ sơ" : "Xem trước kết quả chốt"} open={Boolean(finalize)} width={900} onCancel={() => { if (!actionBusy) setFinalize(null); }} footer={<Space><Button disabled={actionBusy} onClick={() => setFinalize(null)}>{finalize?.done ? "Đóng" : "Quay lại"}</Button>{!finalize?.done && <Button danger type="primary" loading={actionBusy} disabled={!finalize?.results.some((item) => item.ok && item.data.canFinalize)} onClick={confirmFinalize}>Xác nhận chốt ({finalize?.ids.length})</Button>}</Space>}>
      <Typography.Paragraph>Mỗi hồ sơ có kết quả riêng; máy chủ kiểm lại điều kiện tại lúc chốt</Typography.Paragraph>
      <PaginatedTable rowKey="evaluationId" dataSource={finalize?.results ?? []} columns={[
        { title: "Đơn vị", render: (_, row) => row.data?.unitName ?? row.unitName ?? "Hồ sơ không có thông tin đơn vị" }, { title: "Điểm", render: (_, row) => row.ok ? row.data.score ?? row.data.finalScore : "—" },
        { title: "Xếp loại", render: (_, row) => row.ok ? ratingLabel(row.data.finalRating ?? row.data.rating, row.data.finalRatingLabel ?? row.data.ratingLabel) : "—" },
        { title: "Kết quả", render: (_, row) => row.ok ? finalize.done ? "Đã chốt thành công" : systemMessage(row.data.message, "Vui lòng kiểm tra điều kiện chốt hồ sơ") : systemMessage(row.error.message, "Không thể chốt hồ sơ") },
      ]} />
    </Modal>
  </Space></ConfigProvider>;
}
