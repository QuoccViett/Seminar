import { useEffect, useRef, useState } from "react";
import { ratingLabel, systemMessage } from "../../services/displayLabels";
import { Alert, Button, Card, Checkbox, Input, InputNumber, Modal, Space, Table, Typography } from "antd";
import {
  acceptSelectedScores,
  acceptAllScores,
  completeFirstReview,
  requestSupplement,
  reviewScores,
} from "../../services/evaluationService";
import { statusLabels, vietnamTime } from "./SelfEvaluationCard";
import AppPagination from "../common/AppPagination";
import EvidencePanel from "./EvidencePanel";
import { useRecordDrafts } from "../../contexts/WorkspaceContext";
import EvaluationStatusTag from "../common/EvaluationStatusTag";
import { NoteContent } from "./NoteEditor";
import { totalPoints } from "./scoreTotals";
import { isSafePlainText } from "../../services/inputValidation";

const phaseLabels = {
  SETUP: "Thiết lập",
  SELF_EVAL: "Tự chấm",
  FIRST_REVIEW: "Thẩm định lần đầu",
  SUPPLEMENT: "Bổ sung",
  FINAL_REVIEW: "Thẩm định cuối",
  CLOSED: "Đã đóng",
};
const pageSizes = [5, 10, 20, "all"];
const version = (row) => (row.updatedAt ? { expectedUpdatedAt: row.updatedAt } : {});
const initialDraft = (row) => ({
  adminScore: row.adminScore ?? row.selfScore ?? null,
  adminComment: row.adminComment ?? "",
  ...version(row),
});
function validateScore(row, draft) {
  if (!row || (draft.expectedUpdatedAt && draft.expectedUpdatedAt !== row.updatedAt))
    return "Dòng đã thay đổi. Đối chiếu và bỏ nháp cũ trước khi sửa.";
  const score = draft.adminScore;
  if (!Number.isFinite(score) || score < 0 || score > row.maxScore || Number(score.toFixed(2)) !== score)
    return "Điểm không hợp lệ";
  if ((row.selfScore == null || score !== row.selfScore) && !draft.adminComment.trim()) return "Cần nhập lý do thẩm định";
  if (draft.adminComment && !isSafePlainText(draft.adminComment, true)) return "Lý do thẩm định chỉ nhận văn bản thuần, không chứa thẻ HTML";
  return "";
}

/** Chia trang theo tiêu chí lá, giữ đường dẫn nhóm ngay trong từng dòng. */
function reviewRows(criteria, groups = []) {
  return criteria.flatMap(({ children, ...row }) =>
    children?.length ? reviewRows(children, [...groups, `${row.code} · ${row.name}`]) : [{ ...row, groups }],
  );
}

/** So sánh song song và thao tác một hồ sơ từ snapshot backend, giữ nháp qua polling
 * Các quyền do server cấp, busyRef ngăn gửi lặp trước render và không dùng giờ máy để mở quyền
 * Parent tải lại sau ghi nhưng không remount cùng hồ sơ nên nháp ô lỗi hoặc chưa lưu vẫn được giữ
 */
export default function ReviewCard({
  record,
  summary,
  ratingThresholds = [],
  disconnected,
  onReload,
  onBusyChange,
  onDirtyChange,
  onFinalize,
}) {
  const [drafts, setDrafts] = useRecordDrafts(`review:${record.id}`);
  const [states, setStates] = useState({});
  const [page, setPage] = useState(1);
  const criteriaRef = useRef(null);
  const rows = reviewRows(record.criteria);
  const [size, setSize] = useState(() => pageSizes.find((n) => String(n) === sessionStorage.getItem("reviewPageSize")) ?? 10);
  const [picked, setPicked] = useState([]);
  const [filter, setFilter] = useState("");
  const [term, setTerm] = useState("");
  const [errors, setErrors] = useState({});
  const [confirmation, setConfirmation] = useState(null);
  const [showPicked, setShowPicked] = useState(false);
  const [target, setTarget] = useState(null);
  const byId = new Map(rows.map((r) => [r.criterionId, r]));
  const matches = rows.filter((row) => {
    const id = row.criterionId;
    if (!`${row.code} ${row.name}`.toLocaleLowerCase("vi").includes(term.trim().toLocaleLowerCase("vi"))) return false;
    return (
      !filter ||
      {
        pending: row.adminScore == null,
        reviewed: row.adminScore != null,
        draft: drafts[id],
        different: row.adminScore != null && row.adminScore !== row.selfScore,
        supplement: row.needsSupplement,
        error: errors[id],
      }[filter]
    );
  });
  const limit = size === "all" ? Math.max(matches.length, 1) : size;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(matches.length / limit)));
  const visible = matches.slice((currentPage - 1) * limit, currentPage * limit);
  const pageIds = visible.map((r) => r.criterionId);
  const matchIds = new Set(matches.map((r) => r.criterionId));
  const chosen = picked.filter((id) => byId.has(id) && record.permissions?.canReview);
  const hidden = chosen.filter((id) => !matchIds.has(id));
  const pickedHere = pageIds.filter((id) => chosen.includes(id)).length;
  const pending = rows.filter((r) => r.adminScore == null);
  const ready = chosen.filter((id) => byId.get(id).selfScore != null && byId.get(id).adminScore == null && !drafts[id]);
  const issues = rows.filter((r) => errors[r.criterionId]);
  useEffect(() => {
    setPicked([]);
  }, [record.id, record.period.id, record.permissions?.canReview]);
  function toggle(ids, checked) {
    setPicked(checked ? [...new Set([...chosen, ...ids])] : chosen.filter((id) => !ids.includes(id)));
  }
  function jump(row) {
    setTerm("");
    setFilter("");
    setPage(size === "all" ? 1 : Math.floor(rows.indexOf(row) / limit) + 1);
    setTarget({ id: row.criterionId, reason: errors[row.criterionId]?.includes("lý do") });
  }
  function resize(value) {
    const next = value === "all" ? value : Number(value);
    sessionStorage.setItem("reviewPageSize", String(next));
    setSize(next);
    setPage(next === "all" ? 1 : Math.floor(((currentPage - 1) * limit) / next) + 1);
  }
  useEffect(() => {
    criteriaRef.current?.scrollIntoView?.({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
    });
  }, [record.id, currentPage]);
  useEffect(() => {
    if (!target) return;
    const field = document.getElementById((target.reason ? "reason-" : "score-") + target.id);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView?.({ block: "center" });
    setTarget(null);
  }, [target]);
  const leaves = (items) => items.flatMap((item) => (item.children?.length ? leaves(item.children) : [item]));
  const savedItems = leaves(record.criteria)
    .filter((item) => item.needsSupplement)
    .map((item) => ({ criterionId: item.criterionId, note: item.supplementNote ?? "" }));
  const [instructions, setInstructions] = useRecordDrafts(`instructions:${record.id}`);
  const supplementDraft = instructions.items ?? null;
  const setSupplementDraft = (value) =>
    setInstructions(!value || JSON.stringify(value) === JSON.stringify(savedItems) ? {} : { items: value });
  const items = supplementDraft ?? savedItems;
  const selected = items.map((item) => item.criterionId);
  const notes = Object.fromEntries(items.map((item) => [item.criterionId, item.note]));
  const supplementDirty = supplementDraft !== null && JSON.stringify(supplementDraft) !== JSON.stringify(savedItems);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const busyRef = useRef(false);
  const permissions = record.permissions ?? {};
  const scoreDirty = Object.keys(drafts).length > 0;
  const dirty = scoreDirty || supplementDirty;
  const selfTotal = totalPoints(record.criteria);
  const adminTotal = totalPoints(record.criteria, drafts, "adminScore");
  useEffect(() => {
    onDirtyChange?.(record.id, dirty);
  }, [record.id, dirty, onDirtyChange]);

  /** Chặn thao tác chồng lấn và báo cha khóa chọn hồ sơ trong lúc gửi lệnh */
  function begin() {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    onBusyChange(true);
    setNotice(null);
    return true;
  }

  /** Mở khóa sau cả thành công và lỗi, không xóa nháp chưa được backend xác nhận */
  function finish() {
    busyRef.current = false;
    setBusy(false);
    onBusyChange(false);
  }

  /** Xác nhận trước lệnh thay nhiều điểm hoặc chuyển trạng thái, Ant Modal quản lý focus bàn phím
   * Chỉ gọi action sau xác nhận, backend vẫn kiểm lại quyền và dữ liệu đã đổi trong lúc hộp thoại mở
   */
  function confirm(action, title) {
    const offscreen = rows.length - visible.length;
    const offscreenText = offscreen > 0 ? `, ${offscreen} ngoài màn hình` : "";
    setConfirmation({
      title,
      content: `${record.unit.name} · ${record.period.name}. Toàn hồ sơ: ${rows.length} tiêu chí${offscreenText}. Máy chủ sẽ kiểm tra lại điều kiện.`,
      okText: "Xác nhận",
      cancelText: "Quay lại",
      onOk: action,
    });
  }

  /** Khởi tạo nháp đầy đủ từ dữ liệu server, phân biệt null chủ động với giá trị mặc định
   * Điểm chưa duyệt mặc định bằng self, lý do được giữ khi người dùng chỉ đổi điểm
   */
  function change(row, field, value) {
    const id = row.criterionId;
    const next = { ...initialDraft(row), ...drafts[id], [field]: value };
    const same = row.adminScore != null && next.adminScore === row.adminScore && next.adminComment === (row.adminComment ?? "");
    setDrafts((current) => {
      const updated = { ...current, [id]: next };
      if (same) delete updated[id];
      return updated;
    });
    setErrors((current) => ({ ...current, [id]: null }));
    setStates((current) => ({ ...current, [id]: same ? "Đã lưu" : "Chưa lưu" }));
  }

  async function save(row, ids) {
    const entries = row
      ? [[row.criterionId, drafts[row.criterionId] ?? initialDraft(row)]]
      : Object.entries(drafts).filter(([id]) => !ids || ids.includes(id));
    if (!entries.length || !permissions.canReview || !begin()) return;
    const failures = {},
      updates = {};
    const valid = entries.filter(([id, body]) => {
      const error = validateScore(byId.get(id), body);
      if (error) failures[id] = error;
      return !error;
    });
    let saved = 0;
    try {
      for (let offset = 0; offset < valid.length; offset += 100) {
        const chunk = valid.slice(offset, offset + 100);
        const result = await reviewScores(
          record.id,
          chunk.map(([criterionId, body]) => ({ criterionId, ...body })),
        );
        const success = new Map();
        for (const [id, body] of chunk) {
          const item = result.results.find((r) => r.criterionId === id);
          if (item?.ok) {
            success.set(id, body);
            updates[id] = "Đã lưu";
            saved++;
          } else failures[id] = systemMessage(item?.error?.message, "Không thể lưu tiêu chí");
        }
        setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id, body]) => success.get(id) !== body)));
      }
      if (valid.length) await onReload();
      setNotice(
        Object.keys(failures).length
          ? { type: "error", text: `Đã lưu ${saved}/${entries.length}. Chọn mã lỗi để sửa.` }
          : { type: "success", text: "Đã lưu thẩm định" },
      );
    } catch (failure) {
      setNotice({ type: "error", text: failure.message || "Chưa xác nhận kết quả. Tải lại trước khi thử lại." });
    } finally {
      setStates((current) => ({ ...current, ...updates, ...failures }));
      setErrors((current) => ({ ...current, ...Object.fromEntries(Object.keys(updates).map((id) => [id, null])), ...failures }));
      finish();
    }
  }

  function saveScope(ids) {
    const scope = Object.keys(drafts).filter((id) => !ids || ids.includes(id));
    const outside = scope.filter((id) => !pageIds.includes(id)).length;
    if (outside || term || filter)
      setConfirmation({
        title: `Lưu ${scope.length} nháp ${ids ? "đã chọn" : "trên toàn hồ sơ"}?`,
        content: `${outside > 0 ? `${outside} dòng ngoài màn hình. ` : ""}${scope.map((id) => byId.get(id)?.code).join(", ")}`,
        okText: "Xác nhận",
        cancelText: "Quay lại",
        onOk: () => save(null, ids),
      });
    else void save(null, ids);
  }

  function acceptPicked() {
    const outsideReady = ready.filter((id) => !pageIds.includes(id)).length;
    setConfirmation({
      title: `Chấp nhận ${ready.length}/${chosen.length} tiêu chí đã chọn?`,
      content: (
        <>
          <p>
            {outsideReady > 0 ? `${outsideReady} dòng áp dụng ngoài màn hình. ` : ""}Mã:{" "}
            {ready.map((id) => byId.get(id).code).join(", ")}
          </p>
          <p>
            Bỏ qua {chosen.length - ready.length}:{" "}
            {chosen
              .filter((id) => !ready.includes(id))
              .map(
                (id) =>
                  byId.get(id).code +
                  ": " +
                  (drafts[id] ? "có nháp" : byId.get(id).adminScore != null ? "đã duyệt" : "chưa tự chấm"),
              )
              .join("; ") || "không có"}
          </p>
        </>
      ),
      okText: "Xác nhận",
      cancelText: "Quay lại",
      onOk: async () => {
        if (!ready.length || ready.length > 100 || !begin()) return;
        try {
          const response = await acceptSelectedScores(record.id, ready);
          const accepted = response.results.filter((r) => r.ok).map((r) => r.criterionId);
          toggle(accepted, false);
          const skipped = response.results.filter((r) => !r.ok).map((r) => byId.get(r.criterionId)?.code + ": " + r.reason);
          setNotice({
            type: skipped.length ? "warning" : "success",
            text: `Đã chấp nhận ${accepted.length}/${ready.length}. ${skipped.join("; ")}`,
          });
          await onReload();
        } catch (failure) {
          setNotice({ type: "error", text: failure.message || "Không thể chấp nhận điểm" });
        } finally {
          finish();
        }
      },
    });
  }

  /** Gọi lệnh nguyên tử rồi tải snapshot mới, lỗi giữ nguyên lựa chọn để người dùng kiểm tra */
  async function execute(action, success) {
    if (!begin()) return;
    try {
      await action();
      await onReload();
      setNotice({ type: "success", text: success });
    } catch (failure) {
      setNotice({ type: "error", text: failure.message || "Không thể hoàn tất thao tác thẩm định" });
    } finally {
      finish();
    }
  }

  /** Lưu hướng dẫn chờ mở; không đặt lịch hoặc gửi yêu cầu tới UNIT tại hồ sơ này. */
  async function supplement() {
    if (!begin()) return;
    try {
      await requestSupplement(record.id, { items });
      await onReload();
      setSupplementDraft(null);
      setNotice({ type: "success", text: "Đã lưu yêu cầu chờ mở bổ sung. Lịch chung được thiết lập khi chuyển giai đoạn kỳ." });
    } catch (failure) {
      setNotice({ type: "error", text: failure.message || "Không thể lưu yêu cầu chờ mở" });
    } finally {
      finish();
    }
  }

  const disabled = busy || disconnected;
  // Render chỉ đọc dữ liệu công khai, baseline không chứa key kho tệp và React hiển thị văn bản thuần
  const columns = [
    {
      title: "Chọn",
      width: "6%",
      render: (_, row) => (
        <Checkbox
          aria-label={`Chọn để chấm ${row.code}`}
          checked={chosen.includes(row.criterionId)}
          disabled={disabled || !permissions.canReview}
          onChange={(e) => toggle([row.criterionId], e.target.checked)}
        />
      ),
    },
    {
      title: "Tiêu chí & điểm tối đa",
      width: "21%",
      render: (_, row) => (
        <Space orientation="vertical" size={12}>
          {row.groups.length > 0 && <Typography.Text type="secondary">{row.groups.join(" / ")}</Typography.Text>}
          <Typography.Text strong>
            {row.code} · {row.name}
          </Typography.Text>
          <Typography.Text>Tối đa: {row.maxScore} điểm</Typography.Text>
          {row.description && <Typography.Text type="secondary">{row.description}</Typography.Text>}
          {row.supplementNote && (
            <div className="review-framed-block">
              <Typography.Text strong>Yêu cầu bổ sung</Typography.Text>
              <div className="review-frame review-frame-text" aria-label={`Yêu cầu bổ sung đã lưu ${row.code}`}>
                {row.supplementNote}
              </div>
            </div>
          )}
        </Space>
      ),
    },
    {
      title: "Cơ sở tự chấm & minh chứng",
      width: "26%",
      render: (_, row) =>
        row.children?.length ? null : (
          <Space orientation="vertical" size={12} style={{ width: "100%" }}>
            <div className="review-framed-block">
              <Typography.Text strong>Tự chấm: {row.selfScore ?? "Chưa nhập"}</Typography.Text>
              <div className="review-frame" aria-label={`Diễn giải của đơn vị ${row.code}`}>
                {row.selfNote ? (
                  <NoteContent value={row.selfNote} />
                ) : (
                  <Typography.Text type="secondary">Chưa có diễn giải</Typography.Text>
                )}
              </div>
            </div>
            {row.supplementBaseline && (
              <div className="review-framed-block">
                <Typography.Text strong>
                  Trước bổ sung: {row.supplementBaseline.content.selfScore ?? "Chưa nhập"} điểm ·{" "}
                  {row.supplementChanged ? "Đã thay đổi nội dung" : "Chưa thay đổi nội dung"}
                </Typography.Text>
                <div className="review-frame review-frame-dashed" aria-label={`Diễn giải trước bổ sung ${row.code}`}>
                  <NoteContent value={row.supplementBaseline.content.selfNote || "Chưa có diễn giải"} />
                </div>
              </div>
            )}
            <EvidencePanel evaluationId={record.id} row={{ ...row, canEditSelf: false }} disabled={disabled} />
          </Space>
        ),
    },
    {
      title: "Điểm Admin chấm",
      width: "18%",
      render: (_, row) =>
        row.children?.length ? null : (
          <Space orientation="vertical" size={12} style={{ width: "100%" }}>
            <span>{row.adminScore == null ? "Gợi ý: " + (row.selfScore ?? "Chưa có") : "Đã duyệt: " + row.adminScore}</span>
            <InputNumber
              id={"score-" + row.criterionId}
              aria-label={`Điểm thẩm định ${row.code}`}
              controls={false}
              min={0}
              max={row.maxScore}
              precision={2}
              value={drafts[row.criterionId] ? drafts[row.criterionId].adminScore : (row.adminScore ?? row.selfScore ?? null)}
              disabled={disabled || !permissions.canReview}
              onChange={(value) => change(row, "adminScore", value)}
            />
            <Typography.Text type="secondary">
              {row.reviewedAt
                ? `Đã duyệt: ${row.reviewedByName ?? "Quản trị viên"} · ${vietnamTime(row.reviewedAt)}`
                : "Chưa thẩm định"}
            </Typography.Text>
            {row.supplementBaseline?.review && (
              <div className="review-framed-block">
                <Typography.Text strong>
                  Điểm duyệt trước bổ sung: {row.supplementBaseline.review.adminScore ?? "Chưa duyệt"}
                </Typography.Text>
                <div className="review-frame review-frame-text" aria-label={`Lý do duyệt trước bổ sung ${row.code}`}>
                  {row.supplementBaseline.review.adminComment || <Typography.Text type="secondary">Không có lý do</Typography.Text>}
                </div>
              </div>
            )}
          </Space>
        ),
    },
    {
      title: "Bình luận / Ý kiến thẩm định",
      width: "29%",
      render: (_, row) =>
        row.children?.length ? null : (
          <Space orientation="vertical" size={12} style={{ width: "100%" }}>
            {(row.selfScore == null ||
              (drafts[row.criterionId]?.adminScore ?? row.adminScore ?? row.selfScore) !== row.selfScore) && (
              <strong>Bắt buộc nêu lý do khi khác điểm hoặc thiếu điểm tự chấm</strong>
            )}
            <Input.TextArea
              id={"reason-" + row.criterionId}
              status={errors[row.criterionId] ? "error" : undefined}
              autoSize={{ minRows: 2, maxRows: 8 }}
              aria-label={`Lý do thẩm định ${row.code}`}
              maxLength={5000}
              showCount
              placeholder="Ghi lý do khi thay đổi điểm, ví dụ: Trừ 2 điểm do thiếu kế hoạch quý 3"
              value={drafts[row.criterionId] ? drafts[row.criterionId].adminComment : (row.adminComment ?? "")}
              disabled={disabled || !permissions.canReview}
              onChange={(event) => change(row, "adminComment", event.target.value)}
            />
            <Button disabled={disabled || !permissions.canReview} onClick={() => save(row)}>
              Lưu tiêu chí {row.code}
            </Button>
            <Typography.Text role="status">{states[row.criterionId]}</Typography.Text>
            <Checkbox
              aria-label={`Chọn bổ sung ${row.code}`}
              checked={selected.includes(row.criterionId)}
              disabled={disabled || !permissions.canRequestSupplement || scoreDirty}
              onChange={(event) =>
                setSupplementDraft(
                  event.target.checked
                    ? [...items, { criterionId: row.criterionId, note: "" }]
                    : items.filter((item) => item.criterionId !== row.criterionId),
                )
              }
            >
              Yêu cầu bổ sung
            </Checkbox>
            {selected.includes(row.criterionId) && (
              <Input.TextArea
                autoSize={{ minRows: 3, maxRows: 8 }}
                aria-label={`Yêu cầu bổ sung ${row.code}`}
                disabled={disabled || !permissions.canRequestSupplement}
                maxLength={5000}
                value={notes[row.criterionId] ?? ""}
                onChange={(event) =>
                  setSupplementDraft(
                    items.map((item) => (item.criterionId === row.criterionId ? { ...item, note: event.target.value } : item)),
                  )
                }
              />
            )}
          </Space>
        ),
    },
  ];

  return (
    <Card
      className="review-card"
      title={`${record.unit.name} · ${record.period.name}`}
      extra={
        record.status === "PENDING_REVIEW" && record.firstReviewedAt
          ? <EvaluationStatusTag status="FIRST_REVIEWED">Đã thẩm định lần đầu</EvaluationStatusTag>
          : <EvaluationStatusTag status={record.status}>{statusLabels[record.status]}</EvaluationStatusTag>
      }
    >
      <Space orientation="vertical" size={24} style={{ width: "100%", minWidth: 0 }}>
        {confirmation && (
          <Modal
            open
            title={confirmation.title}
            okText="Xác nhận"
            cancelText="Quay lại"
            onCancel={() => setConfirmation(null)}
            onOk={() => {
              setConfirmation(null);
              void confirmation.onOk();
            }}
          >
            {confirmation.content}
          </Modal>
        )}
        <Typography.Text strong>
          Tổng tự chấm: {selfTotal}/{summary.maxTotalScore} · {summary.ratingLabel}
        </Typography.Text>
        <Typography.Text strong role="status">
          Tổng điểm Admin: {adminTotal}/{summary.maxTotalScore}
          {dirty ? " · Có thay đổi chưa lưu" : " · Các ô chưa duyệt tạm tính bằng điểm tự chấm"}
        </Typography.Text>
        <Typography.Text>
          Lượt đầu: {vietnamTime(record.firstReviewedAt)} · Giai đoạn: {phaseLabels[record.period.phase] ?? "Chưa xác định"}
        </Typography.Text>
        {record.supplementStartAt && (
          <Alert
            type="info"
            showIcon
            title={`Lịch bổ sung: ${vietnamTime(record.supplementStartAt)} đến trước ${vietnamTime(record.supplementDeadline)} theo giờ Việt Nam`}
          />
        )}
        {record.finalResult && (
          <Alert
            type="success"
            title={`Đã chốt: ${record.finalResult.score} điểm · ${record.finalResult.percent}% · ${ratingLabel(record.finalResult.rating, record.finalResult.ratingLabel, ratingThresholds)}`}
          />
        )}
        {disconnected && <Alert type="warning" title="Chưa tải lại được quyền từ máy chủ, vui lòng làm mới" />}
        <section ref={criteriaRef} className="review-criteria" aria-label="Tiêu chí thẩm định">
          <p role="status">
            Đã chấm {rows.length - pending.length}/{rows.length} · Chưa chấm {pending.length} · Nháp {Object.keys(drafts).length}{" "}
            · Lỗi {issues.length} · Bổ sung {selected.length}
          </p>
          <div className="score-tools">
            <Input
              placeholder="Tìm mã hoặc tên tiêu chí…"
              aria-label="Tìm tiêu chí"
              maxLength={100}
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setPage(1);
              }}
              allowClear
            />
            <select
              aria-label="Lọc tiêu chí"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Mọi trạng thái</option>
              <option value="pending">Chưa chấm</option>
              <option value="reviewed">Đã chấm</option>
              <option value="different">Chênh lệch điểm</option>
              <option value="draft">Có nháp</option>
              <option value="supplement">Cần bổ sung</option>
              <option value="error">Có lỗi</option>
            </select>
            <select aria-label="Số tiêu chí mỗi trang" value={size} onChange={(e) => resize(e.target.value)}>
              {pageSizes.map((n) => (
                <option key={n} value={n}>
                  {n === "all" ? "Tất cả" : n + " tiêu chí"}
                </option>
              ))}
            </select>
            <Button
              onClick={() => {
                setTerm("");
                setFilter("");
                setPage(1);
              }}
            >
              Bỏ lọc
            </Button>
            {!!pending.length && (
              <Button onClick={() => jump(pending.find((r) => rows.indexOf(r) > rows.indexOf(visible[0])) ?? pending[0])}>
                Tiêu chí chưa chấm tiếp theo
              </Button>
            )}
          </div>
          {issues.length > 0 && (
            <div className="score-tools" role="alert">
              <Button onClick={() => jump(issues[0])}>Đến lỗi đầu tiên</Button>
              {issues.map((r) => (
                <Button key={r.criterionId} type="link" onClick={() => jump(r)}>
                  {r.code}: {errors[r.criterionId]}
                </Button>
              ))}
            </div>
          )}
          {permissions.canReview && (
            <>
              <div className="score-tools">
                <Checkbox
                  disabled={disabled || !pageIds.length}
                  indeterminate={pickedHere > 0 && pickedHere < pageIds.length}
                  checked={!!pageIds.length && pickedHere === pageIds.length}
                  onChange={(e) => toggle(pageIds, e.target.checked)}
                >
                  Chọn trang này
                </Checkbox>
                <Button disabled={disabled || !matches.length} onClick={() => toggle([...matchIds], true)}>
                  Chọn tất cả tiêu chí đủ điều kiện
                </Button>
                <Button disabled={disabled || !chosen.length} onClick={() => setPicked([])}>
                  Bỏ chọn
                </Button>
              </div>
              <div className="score-tools score-bar">
                <Button onClick={() => setShowPicked(true)} disabled={!chosen.length}>
                  Đã chọn {chosen.length} · {hidden.length} ngoài bộ lọc
                </Button>
                <span>
                  {Object.keys(drafts).length} nháp · {chosen.filter((id) => drafts[id]).length} sẽ lưu · {ready.length} có thể
                  chấp nhận
                </span>
              </div>
              {ready.length > 100 && <Alert type="warning" title="Chọn lại tối đa 100 tiêu chí mỗi lần chấp nhận." />}
              <Modal
                open={showPicked}
                title="Tiêu chí đã chọn để chấm"
                onCancel={() => setShowPicked(false)}
                footer={<Button onClick={() => setShowPicked(false)}>Đóng</Button>}
              >
                <Button disabled={!hidden.length} onClick={() => toggle(hidden, false)}>
                  Bỏ chọn ngoài bộ lọc
                </Button>
                {chosen.map((id) => (
                  <p key={id}>
                    <Checkbox checked onChange={() => toggle([id], false)}>
                      {byId.get(id).code} · {byId.get(id).name} {!matchIds.has(id) && "(ngoài bộ lọc)"}
                    </Checkbox>
                  </p>
                ))}
              </Modal>
            </>
          )}
          <Table
            className="review-table"
            bordered
            tableLayout="fixed"
            rowKey="criterionId"
            dataSource={visible}
            columns={columns}
            pagination={false}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={2}>
                  <strong>Tổng điểm toàn hồ sơ</strong>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={2}>
                  <strong>
                    {selfTotal}/{summary.maxTotalScore}
                  </strong>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={3}>
                  <strong>
                    {adminTotal}/{summary.maxTotalScore}
                  </strong>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={4} />
              </Table.Summary.Row>
            )}
          />
          <AppPagination
            label="Phân trang tiêu chí"
            current={page}
            total={matches.length}
            pageSize={limit}
            disabled={disabled}
            onChange={setPage}
            showTotal={(total, range) => `Tiêu chí ${range[0]}–${range[1]} / ${total}`}
          />
        </section>
        <strong>Thao tác toàn hồ sơ · {rows.length} tiêu chí</strong>
        {pending.length > 0 && <span>Cần chấm thêm {pending.length} tiêu chí trước khi hoàn tất lượt đầu.</span>}
        {dirty && (
          <Button
            danger
            disabled={disabled}
            onClick={() =>
              confirm(() => {
                setDrafts({});
                setSupplementDraft(null);
                setStates({});
                setErrors({});
              }, "Bỏ toàn bộ nháp điểm và hướng dẫn chưa lưu?")
            }
          >
            Bỏ nháp hồ sơ
          </Button>
        )}
        <div className="review-action-grid">
          <Button
            aria-label={chosen.length > 0 ? "Lưu điểm đã chọn" : "Lưu tất cả thẩm định"}
            type="primary"
            loading={busy}
            disabled={
              disabled ||
              !permissions.canReview ||
              (chosen.length > 0 ? !chosen.some((id) => drafts[id]) : !scoreDirty)
            }
            onClick={() => (chosen.length > 0 ? saveScope(chosen) : saveScope())}
          >
            {chosen.length > 0 ? "Lưu điểm đã chọn" : "Lưu tất cả thẩm định"}
          </Button>
          <Button
            disabled={
              disabled ||
              !permissions.canReview ||
              (chosen.length > 0 ? !ready.length || ready.length > 100 : dirty)
            }
            onClick={() =>
              chosen.length > 0
                ? acceptPicked()
                : confirm(
                    () => execute(() => acceptAllScores(record.id), "Đã chấp nhận các ô chưa duyệt"),
                    "Chấp nhận toàn bộ ô chưa duyệt?",
                  )
            }
          >
            {chosen.length > 0 ? "Chấp nhận điểm tự chấm đã chọn" : "Chấp nhận các ô chưa duyệt"}
          </Button>
          <Button
            disabled={disabled || dirty || pending.length > 0 || !permissions.canCompleteFirstReview}
            onClick={() =>
              confirm(
                () => execute(() => completeFirstReview(record.id), "Đã hoàn tất thẩm định lần đầu"),
                savedItems.length
                  ? "Hoàn tất thẩm định lần đầu và đưa vào Chờ mở bổ sung?"
                  : "Hoàn tất thẩm định lần đầu không có yêu cầu bổ sung?",
              )
            }
          >
            Hoàn tất thẩm định lần đầu
          </Button>
          <Button
            disabled={disabled || dirty || record.period.phase !== "FINAL_REVIEW" || !permissions.canFinalize}
            title={
              record.period.phase !== "FINAL_REVIEW"
                ? "Chỉ có thể xem trước và chốt khi kỳ ở giai đoạn thẩm định cuối"
                : undefined
            }
            onClick={() => onFinalize([record.id])}
          >
            Xem trước và chốt hồ sơ
          </Button>
        </div>
        {dirty && (
          <Typography.Text type="warning">
            Có nháp chưa lưu, cần xử lý trước khi hoàn tất lượt đầu, yêu cầu bổ sung hoặc chốt
          </Typography.Text>
        )}
        {permissions.canRequestSupplement && (
          <Space wrap size={16}>
            <Button
              disabled={disabled || scoreDirty || !supplementDirty || items.some((item) => !item.note.trim())}
              onClick={supplement}
            >
              Lưu yêu cầu chờ mở bổ sung
            </Button>
            <Typography.Text>
              {savedItems.length} tiêu chí đã lưu yêu cầu. Sau khi hoàn tất lượt đầu, hồ sơ có yêu cầu sẽ vào Chờ mở bổ sung.
            </Typography.Text>
          </Space>
        )}
        {notice && <Alert type={notice.type} showIcon title={notice.text} />}
      </Space>
    </Card>
  );
}
