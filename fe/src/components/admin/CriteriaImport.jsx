import { useState } from "react";
import { Alert, Button, Modal, Space, Upload, message } from "antd";
import { DownloadOutlined, UploadOutlined } from "@ant-design/icons";
import PaginatedTable from "../common/PaginatedTable";
import { criteriaService } from "../../services/criteriaService";

/** Tệp được giữ cố định từ lần xem trước đến xác nhận; thay tệp xóa kết quả cũ. */
export default function CriteriaImport({ periodId, maxTotalScore = 300, published, onImported }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState(null);
  const [onlyErrors,setOnlyErrors] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");

  async function download() {
    setDownloading(true);
    try {
      const response = await criteriaService.downloadImportTemplate(periodId);
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = "mau-nhap-tieu-chi.xlsx";
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) { message.error(err.message || "Không thể tải mẫu Excel tiêu chí."); }
    finally { setDownloading(false); }
  }

  function selectFile(next) {
    setPreview(null);
    setError("");
    if (next && (!/\.xlsx$/i.test(next.name) || next.size > 5 * 1024 * 1024)) {
      setFile(null);
      setError("Chọn tệp .xlsx dung lượng tối đa 5 MB.");
      return;
    }
    setFile(next);
  }

  async function checkFile() {
    setBusy(true);
    setPreview(null);
    setError("");
    try { setPreview(await criteriaService.previewImport(periodId, file)); }
    catch (err) { setError(err.message || "Không thể xem trước tệp tiêu chí."); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!preview || preview.invalidRows || !preview.validRows || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await criteriaService.confirmImport(periodId, file);
      message.success(`Đã nhập ${result.imported} tiêu chí.`);
      setOpen(false);
      setFile(null);
      setPreview(null);
      onImported();
    } catch (err) {
      setPreview(null);
      setError(err.message || "Không thể nhập tiêu chí. Vui lòng xem trước lại tệp.");
    } finally { setBusy(false); }
  }

  return <>
    <Button icon={<UploadOutlined />} disabled={published || !periodId} onClick={() => setOpen(true)}>Import Excel</Button>
    <Modal title="Nhập tiêu chí từ Excel" open={open} width={1000} onCancel={() => { if (!busy) { setOpen(false); selectFile(null); } }}
      onOk={confirm} okText="Xác nhận nhập tiêu chí" cancelText="Đóng" confirmLoading={busy}
      closable={!busy} mask={{ closable: !busy }} cancelButtonProps={{ disabled: busy }}
      okButtonProps={{ "aria-label": "Xác nhận nhập tiêu chí", disabled: busy || !preview || preview.invalidRows > 0 || !preview.validRows || published }}>
      <Space orientation="vertical" style={{ width: "100%" }}>
        <Alert type="info" showIcon title={`Danh sách tiêu chí · Tổng ${maxTotalScore} điểm`} description="Mẫu Excel theo tổng điểm cấu hình của kỳ. Thay nội dung theo kỳ; mỗi tiêu chí từ 5 đến 15 điểm. Bắt buộc mã, tên và điểm tối đa. Các cột còn lại tùy chọn. Minh chứng mặc định không bắt buộc. Chỉ nhập cấu hình, điểm của đơn vị được nhập trên website. Tối đa 1.000 dòng, 5 MB." />
        <Space wrap>
          <Button icon={<DownloadOutlined />} loading={downloading} onClick={download}>Tải mẫu Excel tiêu chí</Button>
          <Upload accept=".xlsx" maxCount={1} disabled={busy} fileList={file ? [file] : []}
            beforeUpload={(next) => { selectFile(next); return false; }} onRemove={() => selectFile(null)}>
            <Button icon={<UploadOutlined />} disabled={busy}>Chọn tệp Excel</Button>
          </Upload>
          <Button aria-label="Kiểm tra và xem trước" onClick={checkFile} disabled={!file || busy} loading={busy}>Kiểm tra và xem trước</Button>
        </Space>
        {error && <Alert type="error" showIcon title={error} />}
        {preview && <>
          <Alert type={preview.totalMaxScore > (preview.periodMaxScore ?? maxTotalScore) ? "error" : "info"} title={`Tổng điểm sau khi nhập: ${preview.totalMaxScore}/${preview.periodMaxScore ?? maxTotalScore}`} description={preview.totalMaxScore > (preview.periodMaxScore ?? maxTotalScore) ? `Tổng điểm vượt ${preview.periodMaxScore ?? maxTotalScore}. Giảm điểm hoặc bớt tiêu chí trong Excel rồi kiểm tra lại.` : preview.remainingScore ? `Còn thiếu ${preview.remainingScore} điểm để công bố kỳ; có thể bổ sung tiêu chí sau khi nhập.` : "Đã đủ tổng điểm cấu hình của kỳ."} />
          <Alert type={preview.invalidRows ? "error" : "success"} showIcon title={`${preview.totalRows} tiêu chí: ${preview.validRows} hợp lệ, ${preview.invalidRows} có lỗi`}
            description={preview.invalidRows ? "Sửa các dòng lỗi trong Excel rồi chọn lại tệp. Chưa có tiêu chí nào được nhập." : "Kiểm tra nội dung rồi bấm Xác nhận nhập tiêu chí để lưu toàn bộ."} />
          {!!preview.invalidRows && <label><input type="checkbox" checked={onlyErrors} onChange={e=>setOnlyErrors(e.target.checked)} /> Chỉ dòng lỗi</label>}
          <PaginatedTable key={String(onlyErrors)} rowKey="rowNumber" dataSource={preview.rows.map((row, index) => ({ ...row, ordinal: index + 1 })).filter(row=>!onlyErrors || !preview.invalidRows || row.errors.length)} columns={[
            { key: "row", title: "STT", dataIndex: "ordinal", render: (value, row) => <span title={`Dòng ${row.rowNumber} trong Excel`}>{value}</span> },
            { key: "source", title: "Dòng Excel", dataIndex: "rowNumber" },
            { key: "code", title: "Mã", dataIndex: "code" },
            { key: "name", title: "Tên tiêu chí", dataIndex: "name", width: 260 },
            { key: "score", title: "Điểm tối đa", dataIndex: "maxScore", align: "center", },
            { key: "order", title: "Thứ tự", dataIndex: "sortOrder", align: "center", },
            { key: "description", title: "Mô tả", dataIndex: "description" },
            { key: "evidence", title: "Yêu cầu minh chứng", dataIndex: "evidenceRequirement" },
            { key: "errors", title: "Kiểm tra", dataIndex: "errors", render: (errors) => errors.length ? <span style={{ color: "var(--app-error)" }}>{errors.join(" ")}</span> : "Hợp lệ" },
          ]} />
        </>}
      </Space>
    </Modal>
  </>;
}
