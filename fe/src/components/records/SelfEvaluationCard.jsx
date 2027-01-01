import { useEffect, useRef, useState } from "react";
import { EVALUATION_STATUS_LABELS, ratingLabel, systemMessage } from "../../services/displayLabels";
import { INPUT_LIMITS } from "../../services/inputValidation";
import FeedbackPanel from "./FeedbackPanel";
import { Alert, Button, Card, Input, InputNumber, Popconfirm, Space, Table, Typography } from "antd";
import { saveSelfScores, submitEvaluation, submitSupplement } from "../../services/evaluationService";
import EvidencePanel from "./EvidencePanel";
import { useRecordDrafts } from "../../contexts/WorkspaceContext";
import EvaluationStatusTag from "../common/EvaluationStatusTag";
import NoteEditor from "./NoteEditor";
import { totalPoints } from "./scoreTotals";

/** Định dạng ISO theo giờ Việt Nam để trình bày, không dùng kết quả để cấp quyền */
export function vietnamTime(value) {
  return value
    ? new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }).format(
        new Date(value),
      )
    : "Chưa xác định";
}

/** Ánh xạ trạng thái ổn định sang nhãn tiếng Việt cho luồng người dùng */
export const statusLabels = EVALUATION_STATUS_LABELS;

/** Bỏ children rỗng chỉ ở dữ liệu trình bày để Ant Table không vẽ nút mở rộng trên lá
 * Giữ nguyên snapshot API và các field quyền, nhóm có con được chuyển đổi đệ quy theo cùng quy tắc
 */
export function tableRows(criteria) {
  return criteria.map(({ children, ...row }) => (children?.length ? { ...row, children: tableRows(children) } : row));
}

/** Hiện một hồ sơ thật, giữ nháp tách snapshot để polling không làm mất nội dung
 * record/summary do server cấp, onReload tải lại quyền/tổng sau ghi, disconnected khóa khi lỗi mạng
 * Lưu thủ công có kết quả từng ô, không cho nộp khi còn nháp hoặc đang lưu
 */
export default function SelfEvaluationCard({ period, record, summary, onReload, disconnected = false }) {
  const [drafts, setDrafts] = useRecordDrafts(`self:${record.id}`);
  const [states, setStates] = useState({});
  const [busy, setBusy] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [remaining, setRemaining] = useState(null);
  const busyRef = useRef(false);
  const [term, setTerm] = useState("");
  const [filter, setFilter] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [lastVisited, setLastVisited] = useState("");
  const [target, setTarget] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const flat = (nodes) => nodes.flatMap((r) => (r.children?.length ? [r, ...flat(r.children)] : [r]));
  const all = flat(record.criteria ?? []);
  const leaves = all.filter((r) => !r.children?.length);
  const groups = all.filter((r) => r.children?.length).map((r) => r.criterionId);
  const missingScore = (r) => ({ ...r, ...drafts[r.criterionId] }).selfScore == null;
  const missingProof = (r) =>
    r.evidenceRequired &&
    !(r.allowText && { ...r, ...drafts[r.criterionId] }.selfNote?.trim()) &&
    !r.evidences?.some((e) => (e.kind === "LINK" ? r.allowLink && e.externalUrl : r.allowFile && e.kind === "FILE"));
  const match = (row) => {
    const needle = term.trim().toLocaleLowerCase("vi");
    return (!needle || (row.code + " " + row.name).toLocaleLowerCase("vi").includes(needle)) &&
      (!filter ||
        {
          missing: missingScore(row),
          proof: missingProof(row),
          draft: drafts[row.criterionId],
          error: fieldErrors[row.criterionId],
          supplement: row.needsSupplement,
        }[filter]);
  };
  const tree = (rows) =>
    rows.flatMap((r) => {
      if (!r.children?.length) return match(r) ? [r] : [];
      const children = tree(r.children);
      return children.length ? [{ ...r, children }] : [];
    });
  const needsWork = leaves.filter(
    (r) => r.canEditSelf && (missingScore(r) || missingProof(r) || fieldErrors[r.criterionId] || r.needsSupplement),
  );
  function goTo(row) {
    setFilter("");
    setTerm("");
    setExpanded(groups);
    setTarget(row.criterionId);
    setLastVisited(row.criterionId);
  }
  useEffect(() => {
    if (!target) return;
    const input = document.getElementById("self-" + target);
    input?.scrollIntoView?.({ block: "center" });
    input?.focus({ preventScroll: true });
    setTarget(null);
  }, [target]);
  const dirty = Object.keys(drafts).length > 0;
  const liveTotal = totalPoints(record.criteria, drafts);
  /** Đối chiếu mọi lá có nháp với quyền mới nhất, không cho nút lưu hàng loạt bỏ qua khóa server */
  const editableIds = (nodes) =>
    nodes.flatMap((row) => (row.children?.length ? editableIds(row.children) : row.canEditSelf ? [row.criterionId] : []));
  const allowed = editableIds(record.criteria ?? []);
  const canSaveDrafts = Object.keys(drafts).every((id) => allowed.includes(id));
  // Nhãn chính thức phải đi theo mã xếp loại đã chốt và bộ nhãn của kỳ do server trả
  // Không lấy nhãn tự chấm tạm tính thay kết quả Admin khi hai tổng điểm khác nhau
  const finalRatingLabel = ratingLabel(record.finalResult?.rating, record.finalResult?.ratingLabel, period.ratingThresholds);

  /** Hiển thị thời gian còn lại từ snapshot server và thời gian đã trôi đơn điệu
   * Đồng hồ trình duyệt chỉ cập nhật nhãn, không quyết định quyền lưu hoặc nộp
   * Mỗi lần polling nhận serverTime mới thì đặt lại điểm bắt đầu để giảm sai lệch
   */
  useEffect(() => {
    const limit =
      record.status === "SUPPLEMENT_REQUESTED"
        ? record.supplementDeadline
        : record.status === "DRAFT"
          ? period.selfEvalDeadline
          : null;
    if (!record.serverTime || !limit) {
      setRemaining(null);
      return undefined;
    }
    const serverTime = Date.parse(record.serverTime);
    const deadline = Date.parse(limit);
    // Snapshot đã quá hạn đã mang quyền khóa từ BE, không hỏi lại vô hạn mỗi lần serverTime thay đổi
    // Chỉ làm mới khi bộ đếm đi qua hạn của snapshot còn hiệu lực lúc nhận để bắt đúng cạnh thời gian
    const wasOpen = deadline > serverTime;
    const started = performance.now();
    let expired = false;
    const update = () => {
      const delay = deadline - serverTime - (performance.now() - started);
      setRemaining(Math.max(0, Math.ceil(delay / 60000)));
      if (delay <= 0 && !expired) {
        expired = true;
        if (wasOpen) onReload();
      }
    };
    update();
    const timer = setInterval(update, 30000);
    return () => clearInterval(timer);
  }, [record.status, record.serverTime, record.supplementDeadline, period.selfEvalDeadline]);

  /** Giữ cả điểm/diễn giải của lá trong nháp, thay đổi không sửa trực tiếp dữ liệu server
   * Mỗi lần nhập đánh dấu cần lưu và xóa thông báo cũ, 0/null không bị thay bằng giá trị mặc định
   */
  function change(row, field, value) {
    const id = row.criterionId;
    const next = { ...drafts[id], [field]: value };
    if (value === row[field] || (field === "selfNote" && value === "" && row.selfNote == null)) delete next[field];
    const changed = "selfScore" in next || "selfNote" in next;
    if (row.updatedAt) next.expectedUpdatedAt ??= row.updatedAt;
    setDrafts((current) => {
      const result = { ...current, [id]: next };
      if (!changed) delete result[id];
      return result;
    });
    setFieldErrors((current) => ({ ...current, [id]: null }));
    setStates((current) => ({ ...current, [id]: changed ? "Chưa lưu" : "Đã lưu" }));
    setNotice(null);
  }

  /** Lưu một lá hoặc mọi nháp, chỉ xóa ô đã thành công và tải tổng mới từ backend
   * busyRef chặn nhấn lặp trước render, lỗi từng ô giữ nháp để kiểm tra hoặc gửi lại có chủ đích
   * HTTP 200 vẫn phải kiểm results vì một ô lỗi DB không hủy các ô đã lưu
   */
  async function save(criterionId) {
    if (busyRef.current) return;
    const entries = Object.entries(drafts).filter(([id]) => !criterionId || id === criterionId);
    if (!entries.length) return;
    busyRef.current = true;
    setBusy(true);
    setNotice(null);
    setStates((current) => ({ ...current, ...Object.fromEntries(entries.map(([id]) => [id, "Đang lưu"])) }));
    try {
      const result = { results: [] };
      for (let i = 0; i < entries.length; i += 100) {
        const chunk = entries.slice(i, i + 100);
        const valid = chunk.filter(([id, values]) => {
          const row = leaves.find((r) => r.criterionId === id);
          const value = values.selfScore;
          const reason = !row?.canEditSelf
            ? "Tiêu chí đã khóa"
            : values.expectedUpdatedAt && values.expectedUpdatedAt !== row.updatedAt
              ? "Dòng đã thay đổi, đối chiếu và bỏ nháp trước khi sửa"
              : value != null &&
                  (!Number.isFinite(value) || value < 0 || value > row.maxScore || Number(value.toFixed(2)) !== value)
                ? "Điểm không hợp lệ"
                : values.selfNote?.length > 5000 || (!row.allowText && values.selfNote?.trim())
                  ? "Diễn giải không hợp lệ"
                  : null;
          if (reason) result.results.push({ criterionId: id, ok: false, error: { message: reason } });
          return !reason;
        });
        if (!valid.length) continue;
        const response = await saveSelfScores(
          record.id,
          valid.map(([criterionId, values]) => ({ criterionId, ...values })),
        );
        const saved = new Map();
        for (const [id, values] of valid) {
          const item = response.results.find((r) => r.criterionId === id);
          result.results.push(item ?? { criterionId: id, ok: false });
          if (item?.ok) saved.set(id, values);
        }
        setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id, body]) => saved.get(id) !== body)));
      }
      setFieldErrors((current) => ({
        ...current,
        ...Object.fromEntries(result.results.map((item) => [item.criterionId, !item.ok])),
      }));
      setStates((current) => ({
        ...current,
        ...Object.fromEntries(
          result.results.map((item) => [
            item.criterionId,
            item.ok ? "Đã lưu" : systemMessage(item.error?.message, "Không thể lưu tiêu chí"),
          ]),
        ),
      }));
      setNotice(
        result.results.some((item) => !item.ok)
          ? { type: "error", text: "Có tiêu chí chưa lưu được, vui lòng kiểm tra thông báo từng ô" }
          : { type: "success", text: "Đã lưu điểm và diễn giải" },
      );
      await onReload();
    } catch (error) {
      setNotice({ type: "error", text: error.message || "Không thể lưu hồ sơ" });
      setStates((current) => ({ ...current, ...Object.fromEntries(entries.map(([id]) => [id, "Lưu chưa thành công"])) }));
      // Cạnh tranh với deadline hoặc khóa tài khoản cần hỏi lại server, nháp vẫn giữ để người dùng đối chiếu
      await onReload();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** Nộp sau xác nhận chỉ khi không còn nháp, backend kiểm lại giờ và minh chứng
   * Lỗi hiển thị cả details để không nuốt lý do thiếu điểm/minh chứng, sau lỗi vẫn tải lại quyền
   */
  async function submit() {
    if (busyRef.current || dirty || evidenceBusy) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (record.status === "SUPPLEMENT_REQUESTED") await submitSupplement(record.id);
      else await submitEvaluation(record.id);
      setNotice({
        type: "success",
        text:
          record.status === "SUPPLEMENT_REQUESTED"
            ? "Đã nộp nội dung bổ sung và khóa chỉnh sửa"
            : "Đã nộp hồ sơ, nội dung tự chấm đã khóa chỉnh sửa",
      });
    } catch (error) {
      for (const item of error.fieldErrors ?? []) {
        setFieldErrors((current) => ({ ...current, [item.field]: true }));
        setStates((current) => ({ ...current, [item.field]: item.messages.join("; ") }));
      }
      const details = (error.fieldErrors || []).flatMap((item) => item.messages).join("; ");
      setNotice({ type: "error", text: [error.message || "Không thể nộp hồ sơ", details].filter(Boolean).join(": ") });
    } finally {
      onReload();
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** Chỉ lá có input, quyền canEditSelf lấy từ server còn nhóm chỉ tổ chức nội dung
   * Hàng vừa khóa vẫn giữ nháp chưa gửi, TextArea hiển thị văn bản thuần qua React
   */
  const columns = [
    { title: "Mã", dataIndex: "code", width: "9%" },
    {
      title: "Tiêu chí",
      render: (_, row) => (
        <Space orientation="vertical">
          <Typography.Text>{row.name}</Typography.Text>
          {row.description && <Typography.Text type="secondary">{row.description}</Typography.Text>}
          {row.evidenceRequirement && (
            <Typography.Text type="secondary">Hướng dẫn minh chứng: {row.evidenceRequirement}</Typography.Text>
          )}
          {row.supplementNote && (
            <div className="review-framed-block">
              <Typography.Text strong>Yêu cầu bổ sung</Typography.Text>
              <div className="review-frame review-frame-text" aria-label={`Yêu cầu bổ sung ${row.code}`}>
                {row.supplementNote}
              </div>
            </div>
          )}
        </Space>
      ),
    },
    { title: "Điểm tối đa", dataIndex: "maxScore", align: "center", width: "10%" },
    {
      title: "Điểm tự chấm",
      width: "14%",
      render: (_, row) =>
        row.children?.length ? null : (
          <InputNumber
            id={"self-" + row.criterionId}
            aria-label={`Điểm ${row.code}`}
            controls={false}
            min={0}
            max={row.maxScore}
            step={0.01}
            precision={2}
            value={drafts[row.criterionId]?.selfScore !== undefined ? drafts[row.criterionId].selfScore : (row.selfScore ?? null)}
            disabled={!row.canEditSelf || busy || disconnected}
            onChange={(value) => change(row, "selfScore", value)}
          />
        ),
    },
    {
      title: "Diễn giải / minh chứng",
      width: "32%",
      render: (_, row) =>
        row.children?.length ? null : (
          <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
            {row.allowText && (
              <NoteEditor
                label={`Diễn giải ${row.code}`}
                value={
                  drafts[row.criterionId]?.selfNote !== undefined
                    ? (drafts[row.criterionId].selfNote ?? "")
                    : (row.selfNote ?? "")
                }
                disabled={!row.canEditSelf || busy || disconnected}
                onChange={(value) => change(row, "selfNote", value)}
              />
            )}
            {row.evidenceRequired && (
              <Typography.Text type="secondary" style={{ display: "block", lineHeight: 1.6 }}>
                Cần minh chứng thuộc loại được phép{row.allowText ? ", có thể dùng diễn giải" : ""}
              </Typography.Text>
            )}
            <EvidencePanel
              evaluationId={record.id}
              row={row}
              disabled={busy || disconnected || evidenceBusy}
              onBusyChange={setEvidenceBusy}
              onReload={onReload}
            />
          </Space>
        ),
    },
    {
      title: "Lưu",
      width: "17%",
      render: (_, row) =>
        row.children?.length ? null : (
          <Space orientation="vertical" size="middle">
            <Button
              onClick={() => save(row.criterionId)}
              disabled={!drafts[row.criterionId] || !row.canEditSelf || busy || disconnected}
            >
              Lưu tiêu chí {row.code}
            </Button>
            <Typography.Text role="status">{states[row.criterionId] || row.lockedReason || "Đã tải từ máy chủ"}</Typography.Text>
          </Space>
        ),
    },
  ];

  return (
    <Card
      title={period.name}
      extra={
        <EvaluationStatusTag status={record.status}>
          {statusLabels[record.status] || "Trạng thái chưa xác định"}
        </EvaluationStatusTag>
      }
    >
      <Space orientation="vertical" style={{ width: "100%" }} size="middle">
        <Typography.Text>
          Mở: {vietnamTime(record.period.selfEvalStart)} · Kết thúc: {vietnamTime(record.period.selfEvalDeadline)} (giờ Việt Nam)
        </Typography.Text>
        {record.supplementStartAt && (
          <Typography.Text>
            Lịch bổ sung: {vietnamTime(record.supplementStartAt)} đến trước {vietnamTime(record.supplementDeadline)} (giờ Việt
            Nam)
          </Typography.Text>
        )}
        {remaining !== null && (
          <Typography.Text>
            Thời gian đến hạn {record.status === "SUPPLEMENT_REQUESTED" ? "bổ sung" : "tự chấm"}: khoảng {remaining} phút · Quyền
            thao tác do máy chủ kiểm tra
          </Typography.Text>
        )}
        {!record.criteriaVisible ? (
          <Alert type="info" showIcon title="Kỳ đánh giá chưa đến giờ mở tiêu chí" />
        ) : (
          <>
            {record.lockedReason && <Alert type="info" showIcon title={record.lockedReason} />}
            {record.deadlineWarning && <Alert type="warning" showIcon title={record.deadlineWarning} />}
            {summary && (
              <Typography.Text strong role="status">
                Tổng tự chấm tạm tính: {liveTotal}/{summary.maxTotalScore} ·{" "}
                {Math.round((liveTotal / summary.maxTotalScore) * 10000) / 100}% ·{" "}
                {dirty ? "Có điểm/diễn giải chưa lưu" : summary.ratingLabel || "Chưa có xếp loại"}
              </Typography.Text>
            )}
            {record.finalResult && (
              <Alert
                type="success"
                title={`Kết quả đã chốt: ${record.finalResult.score} điểm · ${record.finalResult.percent}% · ${finalRatingLabel}`}
              />
            )}
            <div className="score-tools">
              <Input
                aria-label="Tìm tiêu chí"
                placeholder="Tìm mã hoặc tên tiêu chí…"
                maxLength={INPUT_LIMITS.SEARCH_MAX}
                disabled={evidenceBusy}
                value={term}
                onChange={(e) => {
                  setTerm(e.target.value);
                  setExpanded(null);
                }}
                allowClear
              />
              <select
                aria-label="Lọc tiêu chí"
                disabled={evidenceBusy}
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setExpanded(null);
                }}
              >
                <option value="">Tất cả tiêu chí</option>
                <option value="missing">Chưa nhập điểm</option>
                <option value="proof">Thiếu minh chứng</option>
                <option value="draft">Chưa lưu</option>
                <option value="error">Có lỗi</option>
                <option value="supplement">Cần bổ sung</option>
              </select>
              {needsWork.length > 0 && (
                <Button
                  disabled={evidenceBusy}
                  onClick={() =>
                    goTo(
                      needsWork.find((r) => leaves.indexOf(r) > leaves.findIndex((l) => l.criterionId === lastVisited)) ??
                        needsWork[0],
                    )
                  }
                >
                  Đến tiêu chí cần xử lý
                </Button>
              )}
              {dirty && (
                <Popconfirm
                  title="Bỏ các nháp điểm và diễn giải chưa lưu?"
                  onConfirm={() => {
                    setDrafts({});
                    setStates({});
                    setFieldErrors({});
                  }}
                >
                  <Button disabled={busy}>Bỏ nháp</Button>
                </Popconfirm>
              )}
            </div>
            <p role="status">
              Thiếu điểm: {leaves.filter(missingScore).length} · Thiếu minh chứng: {leaves.filter(missingProof).length} · Nháp:{" "}
              {Object.keys(drafts).length} · {evidenceBusy ? "Đang xử lý tệp" : "Không có tệp đang truyền"}
            </p>
            {leaves.filter((r) => fieldErrors[r.criterionId] || missingProof(r) || missingScore(r)).length > 0 && (
              <details>
                <summary>Xem mục cần kiểm tra trước khi nộp</summary>
                {leaves
                  .filter((r) => fieldErrors[r.criterionId] || missingProof(r) || missingScore(r))
                  .map((r) => (
                    <Button key={r.criterionId} type="link" onClick={() => goTo(r)}>
                      {r.code}: {fieldErrors[r.criterionId] ? "Có lỗi" : missingScore(r) ? "Thiếu điểm" : "Thiếu minh chứng"}
                    </Button>
                  ))}
              </details>
            )}
            <div className="score-tools score-bar">
              <Button
                aria-label="Lưu tất cả thay đổi"
                disabled={!dirty || !canSaveDrafts || busy || disconnected}
                loading={busy}
                onClick={() => save()}
              >
                Lưu tất cả thay đổi
              </Button>
              <Popconfirm
                title={record.status === "SUPPLEMENT_REQUESTED" ? "Nộp nội dung bổ sung?" : "Nộp hồ sơ tự chấm?"}
                description={`${period.name} · ${record.unit?.name ?? "Đơn vị"}. Sau khi nộp, đơn vị không thể chỉnh sửa nội dung đã nộp`}
                okText="Nộp hồ sơ"
                cancelText="Quay lại"
                onConfirm={submit}
                disabled={!(record.canSubmit || record.canSubmitSupplement) || dirty || busy || evidenceBusy || disconnected}
              >
                <Button
                  type="primary"
                  disabled={!(record.canSubmit || record.canSubmitSupplement) || dirty || busy || evidenceBusy || disconnected}
                >
                  {record.status === "SUPPLEMENT_REQUESTED" ? "Nộp bổ sung" : "Nộp hồ sơ"}
                </Button>
              </Popconfirm>
              {dirty && <Typography.Text type="warning">Có nội dung chưa lưu, cần lưu hết trước khi nộp</Typography.Text>}
            </div>
            <Table
              className="self-evaluation-table"
              bordered
              rowKey="criterionId"
              dataSource={tree(tableRows(record.criteria))}
              columns={columns}
              pagination={false}
              expandable={{ expandedRowKeys: expanded ?? groups, onExpandedRowsChange: setExpanded }}
              tableLayout="fixed"
              summary={() => (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={3}>
                    <strong>Tổng điểm tự chấm</strong>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={3}>
                    <strong>
                      {liveTotal}/{summary?.maxTotalScore ?? 300}
                    </strong>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={4} colSpan={2} />
                </Table.Summary.Row>
              )}
            />
          </>
        )}
        {notice && <Alert type={notice.type} showIcon title={notice.text} />}
        {record.criteriaVisible && <FeedbackPanel key={record.id} evaluationId={record.id} status={record.status} />}
      </Space>
    </Card>
  );
}
