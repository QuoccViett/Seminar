import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import AdminAuditLog from "../../../pages/admin/AdminAuditLog";
import { auditLogService } from "../../../services/auditLogService";

vi.mock("../../../services/auditLogService", () => ({ auditLogService: { getAuditLogs: vi.fn(), getAuditLog: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

/** Kiểm lọc ID/hành động và modal snapshot, service HTTP được nghiệm thu riêng trên DB thật */
test("audit gửi bộ lọc chuẩn và hiển thị trước sau", async () => {
  auditLogService.getAuditLogs.mockResolvedValue({ items: [{ id: "audit", actorName: "Người duyệt", action: "REVIEW_SCORE", entity: "CriterionScore", entityId: "score", createdAt: "2026-11-18T00:00:00Z" }], total: 1 });
  auditLogService.getAuditLog.mockResolvedValue({ id: "audit", actorName: "Người duyệt", action: "REVIEW_SCORE", entity: "CriterionScore", entityId: "score", createdAt: "2026-11-18T00:00:00Z", before: { adminScore: 8 }, after: { adminScore: 6, adminComment: "Thiếu nội dung" } });
  render(<AdminAuditLog />);
  const action = screen.getByRole("combobox", { name: "Hành động" });
  fireEvent.mouseDown(action); fireEvent.change(action, { target: { value: "Thẩm định điểm" } });
  fireEvent.click(await screen.findByText("Thẩm định điểm", { selector: ".ant-select-item-option-content" }));
  fireEvent.click(screen.getByText("Lọc nhật ký"));
  await waitFor(() => expect(auditLogService.getAuditLogs).toHaveBeenLastCalledWith({ from: expect.stringMatching(/T00:00:00\+07:00$/), to: expect.stringMatching(/\+07:00$/), action: "REVIEW_SCORE", page: 1, pageSize: 10 }));
  expect(screen.queryByRole("columnheader", { name: "Chi tiết" })).toBeNull();
  fireEvent.click(await screen.findByText("Người duyệt")); await screen.findByText("Trước thay đổi"); expect(await screen.findByText(/Thiếu nội dung/)).toBeInTheDocument();
});

/** Snapshot dịch metadata nhưng không được thay mã đơn vị, tên đăng nhập hoặc ghi chú tự nhập */
test("audit dịch trường và enum còn sót, giữ nguyên dữ liệu nghiệp vụ", async () => {
  const row = { id: "audit", actorName: "Hệ thống", action: "NOTIFICATION_DELIVERY", entity: "NotificationDelivery", entityId: "delivery", createdAt: "2026-11-25T00:00:00Z" };
  auditLogService.getAuditLogs.mockResolvedValue({ items: [row], total: 1 });
  auditLogService.getAuditLog.mockResolvedValue({ ...row, after: { supplementStartAt: "2026-11-25T01:00:00Z", attemptCount: 2, channel: "WEB_PUSH", status: "SKIPPED", errorCode: "NO_SUBSCRIPTION", finalRating: "GOOD", reportType: "UNIT_APPRAISAL_MINUTES", unitCode: "DON_VI_TRUC_THUOC", username: "GOOD", adminComment: "Nội dung người dùng giữ nguyên" } });
  render(<AdminAuditLog />);
  fireEvent.click(await screen.findByText("Gửi thông báo"));
  await screen.findByText("Chưa đăng ký thiết bị nhận thông báo");
  expect(screen.getByText("Số lần thử gửi")).toBeInTheDocument();
  expect(screen.getByText("Ngày giờ mở bổ sung")).toBeInTheDocument();
  expect(screen.getByText("Tốt")).toBeInTheDocument();
  expect(screen.getByText("Biên bản thẩm định đơn vị")).toBeInTheDocument();
  expect(screen.getByText("GOOD")).toBeInTheDocument();
  expect(screen.getByText("DON_VI_TRUC_THUOC")).toBeInTheDocument();
  expect(screen.getByText("Nội dung người dùng giữ nguyên")).toBeInTheDocument();
  expect(screen.queryByText(/WEB_PUSH|NO_SUBSCRIPTION|supplementStartAt|attemptCount/u)).toBeNull();
});

/** Lỗi tải không được bị che thành dữ liệu rỗng thành công, người dùng có thể thử lại */
test("audit hiển thị lỗi rồi tải lại trạng thái không có dữ liệu", async () => {
  auditLogService.getAuditLogs.mockRejectedValueOnce(new Error("Không thể tải nhật ký hoạt động")); render(<AdminAuditLog />);
  await screen.findByText("Không thể tải nhật ký hoạt động"); auditLogService.getAuditLogs.mockResolvedValue({ items: [], total: 0 }); fireEvent.click(screen.getByText("Tải lại nhật ký"));
  await waitFor(() => expect(screen.queryByText("Không thể tải nhật ký hoạt động")).toBeNull()); expect(screen.getByText("Không có nhật ký phù hợp")).toBeInTheDocument();
});

test("mặc định lấy từ nửa đêm Việt Nam, qua năm và chỉ hiển thị đến giây không kèm mili giây (ADM-05)",async()=>{
  const { auditWeek }=await import("../../../pages/admin/AdminAuditLog");
  expect(auditWeek(Date.parse("2026-12-31T17:00:00.123Z"))).toEqual({from:"2026-12-26T00:00:00",to:"2027-01-01T00:00:00"});
  expect(auditWeek(Date.parse("2026-12-22T09:23:45.678Z")).from).toBe("2026-12-16T00:00:00");
});

test("chi tiết nhật ký hiển thị trường Năm không có dấu phân cách hàng nghìn (ADM-06) và chặn Từ giờ sau Đến giờ (VAL-C04)", async () => {
  const row = { id: "audit-year", actorName: "Admin", action: "UPDATE", entity: "EvaluationPeriod", entityId: "p1", createdAt: "2026-12-25T00:00:00Z" };
  auditLogService.getAuditLogs.mockResolvedValue({ items: [row], total: 1 });
  auditLogService.getAuditLog.mockResolvedValue({ ...row, before: { year: 2030 }, after: { year: 2031 } });
  render(<AdminAuditLog />);
  fireEvent.click(await screen.findByText("Đợt đánh giá"));
  expect(await screen.findByText("2030")).toBeInTheDocument();
  expect(screen.getByText("2031")).toBeInTheDocument();
  expect(screen.queryByText("2.030")).toBeNull();
  expect(screen.queryByText("2.031")).toBeNull();
  fireEvent.click(screen.getAllByRole("button", { name: "Đóng", exact: true })[0]);
  const callsBefore = auditLogService.getAuditLogs.mock.calls.length;
  fireEvent.change(screen.getByLabelText("Từ giờ Việt Nam"), { target: { value: "2026-12-30T10:00:00" } });
  fireEvent.change(screen.getByLabelText("Đến giờ Việt Nam"), { target: { value: "2026-12-01T10:00:00" } });
  fireEvent.click(screen.getByText("Lọc nhật ký"));
  expect(await screen.findByText("Thời gian bắt đầu không được sau thời gian kết thúc.")).toBeInTheDocument();
  expect(auditLogService.getAuditLogs).toHaveBeenCalledTimes(callsBefore);
});

test("audit che mặc định địa chỉ IP, email và số điện thoại cho đến khi nhấn con mắt", async () => {
  const row = { id: "audit-1", actorName: "Admin", action: "USER_UPDATED", entity: "User", entityId: "u1", ip: "192.168.1.99", createdAt: "2026-11-25T00:00:00Z" };
  auditLogService.getAuditLogs.mockResolvedValue({ items: [row], total: 1 });
  auditLogService.getAuditLog.mockResolvedValue({ ...row, after: { email: "unit01@catp.vn", phone: "0909123456" } });
  render(<AdminAuditLog />);
  await screen.findByText("Cập nhật tài khoản");
  expect(screen.queryByText("192.168.1.99")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Hiện địa chỉ IP" }));
  expect(screen.getByText("192.168.1.99")).toBeInTheDocument();
  expect(auditLogService.getAuditLog).not.toHaveBeenCalled();

  fireEvent.click(screen.getByText("Cập nhật tài khoản"));
  await screen.findByText("Sau thay đổi");
  expect(screen.queryByText("unit01@catp.vn")).toBeNull();
  expect(screen.queryByText("0909123456")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Hiện email" }));
  fireEvent.click(screen.getByRole("button", { name: "Hiện số điện thoại" }));
  expect(screen.getByText("unit01@catp.vn")).toBeInTheDocument();
  expect(screen.getByText("0909123456")).toBeInTheDocument();
});
