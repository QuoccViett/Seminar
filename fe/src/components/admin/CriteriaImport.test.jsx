import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { message } from "antd";
import CriteriaImport from "./CriteriaImport";
import { criteriaService } from "../../services/criteriaService";

vi.mock("../../services/criteriaService", () => ({ criteriaService: { downloadImportTemplate: vi.fn(), previewImport: vi.fn(), confirmImport: vi.fn() } }));
vi.mock("../common/PaginatedTable", () => ({ default: ({ dataSource }) => <div>{dataSource.map((row) => <div key={row.rowNumber}>{row.code} {row.name} {row.errors.join(" ")}</div>)}</div> }));
afterEach(() => { cleanup(); message.destroy(); vi.resetAllMocks(); });

const row = { rowNumber: 2, code: "A", name: "Tiêu chí mẫu", maxScore: 10, parentCode: "", errors: [] };
const preview = { rows: [row], totalRows: 1, validRows: 1, invalidRows: 0, totalMaxScore: 10, remainingScore: 290 };

async function selectFile() {
  const file = new File(["xlsx"], "tieu-chi.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [file] } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Kiểm tra và xem trước" })).toBeEnabled());
  return file;
}

test("nhập cần xem trước; xác nhận dùng đúng file và kỳ rồi tải lại cây", async () => {
  criteriaService.previewImport.mockResolvedValue(preview);
  criteriaService.confirmImport.mockResolvedValue({ imported: 1 });
  const onImported = vi.fn();
  render(<CriteriaImport periodId="period" onImported={onImported} />);
  fireEvent.click(screen.getByRole("button", { name: /Import Excel/u }));
  expect(screen.getByRole("button", { name: "Xác nhận nhập tiêu chí" })).toBeDisabled();
  const file = await selectFile();
  fireEvent.click(screen.getByRole("button", { name: "Kiểm tra và xem trước" }));
  await screen.findByText("1 tiêu chí: 1 hợp lệ, 0 có lỗi");
  await waitFor(() => expect(screen.getByRole("button", { name: "Xác nhận nhập tiêu chí" })).toBeEnabled());
  expect(criteriaService.previewImport).toHaveBeenCalledWith("period", file);
  expect(criteriaService.confirmImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận nhập tiêu chí" }));
  await waitFor(() => expect(onImported).toHaveBeenCalledOnce());
  expect(criteriaService.confirmImport).toHaveBeenCalledWith("period", file);
});

test("tệp có lỗi chặn xác nhận; đổi tệp bỏ kết quả xem trước cũ", async () => {
  criteriaService.previewImport.mockResolvedValueOnce({ ...preview, validRows: 0, invalidRows: 1, rows: [{ ...row, errors: ["Trùng mã tiêu chí"] }] }).mockResolvedValueOnce(preview);
  render(<CriteriaImport periodId="period" onImported={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: /Import Excel/u }));
  await selectFile();
  fireEvent.click(screen.getByRole("button", { name: "Kiểm tra và xem trước" }));
  await screen.findByText("1 tiêu chí: 0 hợp lệ, 1 có lỗi");
  expect(screen.getByRole("button", { name: "Xác nhận nhập tiêu chí" })).toBeDisabled();
  await selectFile();
  fireEvent.click(screen.getByRole("button", { name: "Kiểm tra và xem trước" }));
  await screen.findByText("1 tiêu chí: 1 hợp lệ, 0 có lỗi");
  await waitFor(() => expect(screen.getByRole("button", { name: "Xác nhận nhập tiêu chí" })).toBeEnabled());
  await selectFile();
  expect(screen.queryByText("1 tiêu chí: 1 hợp lệ, 0 có lỗi")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Xác nhận nhập tiêu chí" })).toBeDisabled();
});

test("lỗi xác nhận yêu cầu xem trước lại, không tự báo thành công", async () => {
  criteriaService.previewImport.mockResolvedValue(preview);
  criteriaService.confirmImport.mockRejectedValue({ message: "Kỳ đã công bố, không thể nhập." });
  const onImported = vi.fn();
  render(<CriteriaImport periodId="period" onImported={onImported} />);
  fireEvent.click(screen.getByRole("button", { name: /Import Excel/u }));
  await selectFile();
  fireEvent.click(screen.getByRole("button", { name: "Kiểm tra và xem trước" }));
  await screen.findByText("1 tiêu chí: 1 hợp lệ, 0 có lỗi");
  await waitFor(() => expect(screen.getByRole("button", { name: "Xác nhận nhập tiêu chí" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận nhập tiêu chí" }));
  await screen.findByText("Kỳ đã công bố, không thể nhập.");
  expect(screen.getByRole("button", { name: "Xác nhận nhập tiêu chí" })).toBeDisabled();
  expect(onImported).not.toHaveBeenCalled();
});

test("kỳ đã công bố khóa nút nhập, vẫn cho tải mẫu", () => {
  render(<CriteriaImport periodId="period" published onImported={vi.fn()} />);
  expect(screen.getByRole("button", { name: /Import Excel/u })).toBeDisabled();
  expect(screen.getByRole("button", { name: /Tải mẫu Excel/u })).toBeEnabled();
});

test("xem trước theo tổng 100 đã cấu hình và chặn file vượt mức đó", async () => {
  criteriaService.previewImport.mockResolvedValue({ ...preview, periodMaxScore: 100, totalMaxScore: 105, remainingScore: 0, validRows: 0, invalidRows: 1 });
  render(<CriteriaImport periodId="period" maxTotalScore={100} onImported={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: /Import Excel/u }));
  expect(screen.getByText("Danh sách tiêu chí · Tổng 100 điểm")).toBeInTheDocument();
  await selectFile();
  fireEvent.click(screen.getByRole("button", { name: "Kiểm tra và xem trước" }));
  expect(await screen.findByText("Tổng điểm sau khi nhập: 105/100")).toBeInTheDocument();
  expect(screen.getByText(/Tổng điểm vượt 100/u)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Xác nhận nhập tiêu chí" })).toBeDisabled();
});

test("tải đúng mẫu Excel từ API", async () => {
  const blob = new Blob(["xlsx"]);
  criteriaService.downloadImportTemplate.mockResolvedValue({ data: blob });
  const create = vi.fn().mockReturnValue("blob:template");
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    render(<CriteriaImport periodId="period" onImported={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Tải mẫu Excel/u }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(blob));
    expect(criteriaService.downloadImportTemplate).toHaveBeenCalledWith("period");
    expect(click).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith("blob:template");
  } finally { click.mockRestore(); vi.unstubAllGlobals(); }
});
