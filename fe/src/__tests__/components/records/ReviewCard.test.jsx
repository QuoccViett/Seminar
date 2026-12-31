import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import ReviewCard from "../../../components/records/ReviewCard";
import { requestSupplement, reviewScores } from "../../../services/evaluationService";

vi.mock("../../../services/evaluationService", () => ({ reviewScores: vi.fn(), acceptAllScores: vi.fn(), completeFirstReview: vi.fn(), requestSupplement: vi.fn() }));
vi.mock("../../../components/records/EvidencePanel", () => ({ default: () => <span>Minh chứng chỉ đọc</span> }));

/** JSDOM không có đo kích thước thật, observer giả chỉ phục vụ Ant Table và DatePicker trong unit test */
beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class {
    /** Không đo layout trong unit test, tương tác và giá trị input vẫn dùng DOM thật của JSDOM */
    observe() { /* Không phát sự kiện layout trong môi trường không có bộ dựng trang */ }
    /** Ngừng theo dõi không có tài nguyên ngoài cần giải phóng trong observer giả */
    unobserve() { /* Chỉ giữ giao diện tương thích với Ant */ }
    /** Kết thúc observer giả không tác động component hoặc dữ liệu kiểm thử */
    disconnect() { /* Không có subscription thật */ }
  });
});
/** Mỗi test có DOM và clock riêng để test lỗi không làm rò trạng thái sang trường hợp tiếp theo */
afterEach(() => { sessionStorage.clear(); cleanup(); vi.restoreAllMocks(); });
/** Trả lại API global sau tệp kiểm thử, không thay thế ResizeObserver của browser thật */
afterAll(() => { vi.unstubAllGlobals(); });

/** Dựng snapshot công khai cho test giao diện độc lập, không thay bằng chứng tích hợp backend thật
 * Hai lá ban đầu chưa có Admin để kiểm giá trị mặc định self và giữ nháp của mục lỗi
 */
function record() {
  return { id: "evaluation", unit: { name: "Đơn vị kiểm thử" }, period: { name: "Kỳ kiểm thử", phase: "FIRST_REVIEW" }, status: "PENDING_REVIEW", permissions: { canReview: true, canCompleteFirstReview: true }, criteria: ["A", "B"].map((code) => ({ criterionId: code, code, name: `Tiêu chí ${code}`, maxScore: 60, selfScore: 50, selfNote: "Ban đầu", adminScore: null, adminComment: null, children: [] })) };
}

describe("thẩm định giữ nháp và quyền từ backend", () => {
  it("hiển thị HTML cũ trong cả diễn giải hiện tại và trước bổ sung mà không lộ thẻ", () => {
    const snapshot = record();
    snapshot.criteria[0].selfNote = "<p>Đã triển khai <strong>nghị quyết</strong> trong kỳ.</p>";
    snapshot.criteria[0].supplementBaseline = { content: { selfScore: 45, selfNote: "<p>Nội dung <em>trước bổ sung</em>.</p>" } };
    const view = render(<ReviewCard record={snapshot} summary={{ maxTotalScore: 120 }} onReload={vi.fn()} onBusyChange={vi.fn()} onFinalize={vi.fn()} />);
    expect(screen.getByText("nghị quyết").tagName).toBe("STRONG");
    expect(screen.getByText("trước bổ sung").tagName).toBe("EM");
    expect(view.container.textContent).not.toContain("<p>");
    expect(view.container.textContent).not.toContain("<em>");
  });

  it("chia 5 tiêu chí lá mỗi trang, giữ nháp và yêu cầu bổ sung xuyên trang", async () => {
    const snapshot = record();
    snapshot.permissions.canRequestSupplement = true;
    sessionStorage.setItem("reviewPageSize","5");
    const criteria = Array.from({ length: 12 }, (_, index) => ({ ...snapshot.criteria[0], criterionId: `C${index + 1}`, code: `C${index + 1}`, name: `Tiêu chí ${index + 1}` }));
    snapshot.criteria = [{ criterionId: "group", code: "I", name: "Nhóm tiêu chí", children: [{ criterionId: "subgroup", code: "I.1", name: "Nhóm con", children: criteria }] }];
    const props = { summary: { maxTotalScore: 720 }, onReload: vi.fn(), onBusyChange: vi.fn(), onFinalize: vi.fn() };
    reviewScores.mockResolvedValue({ results: [{ criterionId: "C1", ok: true }, { criterionId: "C6", ok: true }] });
    requestSupplement.mockResolvedValue({ pending: true });
    const view = render(<ReviewCard {...props} record={snapshot} />);
    const pagination = () => within(screen.getByLabelText("Phân trang tiêu chí"));
    expect(screen.getAllByRole("navigation")).toHaveLength(1);
    expect(screen.getAllByRole("spinbutton")).toHaveLength(5);
    expect(screen.getAllByText("I · Nhóm tiêu chí / I.1 · Nhóm con")).toHaveLength(5);
    expect(screen.queryByLabelText("Điểm thẩm định C6", { exact: true })).toBeNull();
    fireEvent.click(screen.getByLabelText("Chọn bổ sung C1", { exact: true }));
    fireEvent.change(screen.getByLabelText("Yêu cầu bổ sung C1", { exact: true }), { target: { value: "Bổ sung kế hoạch" } });
    fireEvent.click(pagination().getByLabelText("Trang 2"));
    fireEvent.click(screen.getByLabelText("Chọn bổ sung C6", { exact: true }));
    fireEvent.change(screen.getByLabelText("Yêu cầu bổ sung C6", { exact: true }), { target: { value: "Bổ sung báo cáo" } });
    view.rerender(<ReviewCard {...props} record={{ ...snapshot }} />);
    expect(pagination().getByLabelText("Trang 2")).toHaveAttribute("aria-current", "page");
    fireEvent.click(pagination().getByLabelText("Đến trang cuối"));
    expect(screen.getAllByRole("spinbutton")).toHaveLength(2);
    fireEvent.click(pagination().getByLabelText("Về trang đầu"));
    expect(screen.getByLabelText("Yêu cầu bổ sung C1", { exact: true })).toHaveValue("Bổ sung kế hoạch");
    fireEvent.click(screen.getByRole("button", { name: "Lưu yêu cầu chờ mở bổ sung" }));
    await waitFor(() => expect(requestSupplement).toHaveBeenCalledWith(snapshot.id, { items: [{ criterionId: "C1", note: "Bổ sung kế hoạch" }, { criterionId: "C6", note: "Bổ sung báo cáo" }] }));
    await waitFor(() => expect(screen.getByLabelText("Điểm thẩm định C1", { exact: true })).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Điểm thẩm định C1", { exact: true }), { target: { value: "49" } });
    fireEvent.change(screen.getByLabelText("Lý do thẩm định C1"), { target: { value: "Giảm điểm" } });
    fireEvent.click(pagination().getByLabelText("Trang 2"));
    fireEvent.change(screen.getByLabelText("Lý do thẩm định C6"), { target: { value: "Giảm điểm" } });
    fireEvent.change(screen.getByLabelText("Điểm thẩm định C6", { exact: true }), { target: { value: "48" } });
    expect(screen.getByText(/Tổng điểm Admin: 597\/720/u)).toBeInTheDocument();
    fireEvent.click(pagination().getByLabelText("Về trang đầu"));
    expect(screen.getByLabelText("Điểm thẩm định C1", { exact: true })).toHaveValue("49.00");
    fireEvent.click(screen.getByRole("button", { name: /Lưu tất cả thẩm định/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Xác nhận" }));
    await waitFor(() => expect(reviewScores).toHaveBeenCalledWith(snapshot.id, [{ criterionId: "C1", adminScore: 49, adminComment: "Giảm điểm" }, { criterionId: "C6", adminScore: 48, adminComment: "Giảm điểm" }]));
  });

  it("tự cuộn tới tiêu chí khi mở và chuyển trang, giữ vị trí khi polling", () => {
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    const scroll = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: scroll });
    try {
      const snapshot = record();
      sessionStorage.setItem("reviewPageSize","5");
      snapshot.criteria = Array.from({ length: 6 }, (_, index) => ({ ...snapshot.criteria[0], criterionId: `C${index + 1}`, code: `C${index + 1}` }));
      const props = { summary: {}, onReload: vi.fn(), onBusyChange: vi.fn(), onFinalize: vi.fn() };
      const view = render(<ReviewCard {...props} record={snapshot} />);
      expect(scroll).toHaveBeenCalledOnce();
      expect(scroll.mock.instances[0]).toBe(screen.getByRole("region", { name: "Tiêu chí thẩm định" }));
      expect(scroll).toHaveBeenLastCalledWith({ behavior: "smooth", block: "start" });
      view.rerender(<ReviewCard {...props} record={{ ...snapshot }} />);
      expect(scroll).toHaveBeenCalledOnce();
      fireEvent.click(within(screen.getByRole("navigation", { name: "Phân trang tiêu chí" })).getByLabelText("Trang 2"));
      expect(scroll).toHaveBeenCalledTimes(2);
    } finally {
      if (descriptor) Object.defineProperty(Element.prototype, "scrollIntoView", descriptor);
      else delete Element.prototype.scrollIntoView;
    }
  });

  it("khôi phục yêu cầu đã lưu và cho bỏ đánh dấu mà không đặt lịch từng hồ sơ", async () => {
    const snapshot = record(); snapshot.permissions.canRequestSupplement = true;
    snapshot.criteria[0].needsSupplement = true; snapshot.criteria[0].supplementNote = "Bổ sung kế hoạch";
    requestSupplement.mockResolvedValue({ pending: true });
    render(<ReviewCard record={snapshot} summary={{}} onReload={vi.fn()} onBusyChange={vi.fn()} onFinalize={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "Chọn bổ sung A" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Yêu cầu bổ sung A" })).toHaveValue("Bổ sung kế hoạch");
    expect(screen.queryByLabelText(/Ngày giờ mở bổ sung/u)).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Chọn bổ sung A" }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu yêu cầu chờ mở bổ sung" }));
    await waitFor(() => expect(requestSupplement).toHaveBeenCalledWith(snapshot.id, { items: [] }));
  });

  it("chỉ cho xem trước chốt khi kỳ đến thẩm định cuối", () => {
    const snapshot = record(); snapshot.permissions.canFinalize = true; const onFinalize = vi.fn();
    const props = { summary: {}, onReload: vi.fn(), onBusyChange: vi.fn(), onFinalize };
    const view = render(<ReviewCard {...props} record={snapshot} />);
    const button = screen.getByRole("button", { name: "Xem trước và chốt hồ sơ" });
    for (const phase of ["SETUP", "SELF_EVAL", "FIRST_REVIEW", "SUPPLEMENT", "CLOSED"]) {
      view.rerender(<ReviewCard {...props} record={{ ...snapshot, period: { ...snapshot.period, phase } }} />);
      expect(button).toBeDisabled();
    }
    view.rerender(<ReviewCard {...props} record={{ ...snapshot, period: { ...snapshot.period, phase: "FINAL_REVIEW" } }} />);
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onFinalize).toHaveBeenCalledWith([snapshot.id]);
    view.rerender(<ReviewCard {...props} record={{ ...snapshot, period: { ...snapshot.period, phase: "FINAL_REVIEW" }, permissions: { ...snapshot.permissions, canFinalize: false } }} />);
    expect(button).toBeDisabled();
  });
  /** Màn chốt dùng nhãn tùy chỉnh của kỳ, không in mã GOOD hoặc lấy nhãn tự chấm */
  it("hiển thị xếp loại chính thức theo cấu hình kỳ", () => {
    const snapshot = { ...record(), finalResult: { score: 75, percent: 75, rating: "GOOD" } };
    render(<ReviewCard record={snapshot} summary={{ selfTotal: 90, maxTotalScore: 100, ratingLabel: "Xuất sắc" }} ratingThresholds={[{ rating: "GOOD", label: "Hoàn thành tốt nhiệm vụ" }]} onReload={vi.fn()} onBusyChange={vi.fn()} onFinalize={vi.fn()} />);
    expect(screen.getByText("Đã chốt: 75 điểm · 75% · Hoàn thành tốt nhiệm vụ")).toBeInTheDocument();
    expect(screen.queryByText(/\bGOOD\b/u)).toBeNull();
  });
  /** Một ô thành công không được xóa nháp của ô lỗi khi parent tải snapshot mới
   * Polling đổi record object nhưng cùng id phải giữ nháp cho tới khi người dùng lưu thành công
   */
  it("giữ ô lỗi sau batch và sau khi tải snapshot mới", { timeout: 60000 }, async () => {
    const initial = record(); const reload = vi.fn();
    const props = { summary: { selfTotal: 100, maxTotalScore: 120 }, onReload: reload, onBusyChange: vi.fn(), onFinalize: vi.fn() };
    reviewScores.mockResolvedValue({ results: [{ criterionId: "A", ok: true }, { criterionId: "B", ok: false, error: { message: "Cần nhập lý do thẩm định" } }] });
    const view = render(<ReviewCard {...props} record={initial} />);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Điểm thẩm định A", exact: true }), { target: { value: "49" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Điểm thẩm định B", exact: true }), { target: { value: "48" } });
    for (const id of ["A","B"]) fireEvent.change(screen.getByLabelText("Lý do thẩm định "+id),{target:{value:"Ghi chú"}});
    expect(screen.getByText(/Tổng điểm Admin: 97\/120/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Lưu tất cả thẩm định", exact: true }));
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    view.rerender(<ReviewCard {...props} record={{ ...initial, criteria: initial.criteria.map((row) => row.code === "A" ? { ...row, adminScore: 49 } : row) }} />);
    expect(screen.getByRole("spinbutton", { name: "Điểm thẩm định A", exact: true })).toHaveValue("49.00");
    expect(screen.getByRole("spinbutton", { name: "Điểm thẩm định B", exact: true })).toHaveValue("48.00");
    expect(screen.getByText("Cần nhập lý do thẩm định")).toBeInTheDocument();
  });

  /** Giao diện không tự mở lại thao tác khi đồng hồ máy sai mà server đã trả quyền khóa */
  it("khóa thao tác theo cờ server dù giờ máy bị thay đổi", () => {
    vi.spyOn(Date, "now").mockReturnValue(0);
    const snapshot = record(); snapshot.permissions.canReview = false;
    render(<ReviewCard record={snapshot} summary={{}} onReload={vi.fn()} onBusyChange={vi.fn()} onFinalize={vi.fn()} />);
    expect(screen.getByRole("spinbutton", { name: "Điểm thẩm định A", exact: true })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Chấp nhận các ô chưa duyệt", exact: true })).toBeDisabled();
  });
});

it("30 lá: mặc định 10, sửa 5 điểm đã duyệt rồi hoàn nguyên 2 chỉ gửi đúng 3 và giữ lý do", async () => {
  const snapshot=record();
  snapshot.criteria=Array.from({length:30},(_,i)=>({...snapshot.criteria[0],criterionId:"K"+i,code:"K"+i,adminScore:45,adminComment:"Căn cứ cũ",updatedAt:"2026-12-20T00:00:00.000Z"}));
  reviewScores.mockClear().mockImplementationOnce(async(_id,items)=>({results:items.map(item=>({...item,ok:true}))}));
  render(<ReviewCard record={snapshot} summary={{maxTotalScore:1800}} onReload={vi.fn()} onBusyChange={vi.fn()} onFinalize={vi.fn()}/>);
  expect(screen.getAllByRole("spinbutton")).toHaveLength(10);
  const field=i=>screen.getByLabelText("Điểm thẩm định K"+i,{exact:true});
  for(let i=0;i<5;i++)fireEvent.change(field(i),{target:{value:"44"}});
  for(let i=3;i<5;i++)fireEvent.change(field(i),{target:{value:"45"}});
  expect(reviewScores).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Lưu tất cả thẩm định"}));
  await waitFor(()=>expect(reviewScores).toHaveBeenCalledTimes(1));
  expect(reviewScores).toHaveBeenCalledWith(snapshot.id,[0,1,2].map(i=>({criterionId:"K"+i,adminScore:44,adminComment:"Căn cứ cũ",expectedUpdatedAt:"2026-12-20T00:00:00.000Z"})));
  await waitFor(()=>expect(screen.getByRole("button",{name:"Lưu tất cả thẩm định"})).toBeDisabled());
});

it("tách cột chọn checkbox riêng, in đậm nhãn ngoài khung và đóng khung nội dung unit/admin", () => {
  const snapshot = record();
  snapshot.criteria = [{
    ...snapshot.criteria[0],
    supplementNote: "thêm minh chứng",
    supplementChanged: true,
    supplementBaseline: {
      content: { selfScore: 10, selfNote: "<p>da hoan thanh</p>" },
      review: { adminScore: 9, adminComment: "tst" },
    },
  }];
  render(<ReviewCard record={snapshot} summary={{ maxTotalScore: 60 }} onReload={vi.fn()} onBusyChange={vi.fn()} onFinalize={vi.fn()} />);
  const headers = screen.getAllByRole("columnheader").map((el) => el.textContent);
  expect(headers[0]).toBe("Chọn");
  const firstRowCells = within(screen.getAllByRole("row")[1]).getAllByRole("cell");
  expect(within(firstRowCells[0]).getByRole("checkbox", { name: "Chọn để chấm A" })).toBeInTheDocument();
  expect(within(firstRowCells[1]).queryByRole("checkbox")).toBeNull();

  const beforeLabel = screen.getByText(/Trước bổ sung: 10 điểm/u);
  const beforeFrame = screen.getByLabelText("Diễn giải trước bổ sung A");
  expect(beforeLabel.tagName).toBe("STRONG");
  expect(beforeFrame.contains(beforeLabel)).toBe(false);
  expect(within(beforeFrame).getByText("da hoan thanh")).toBeInTheDocument();

  const reviewLabel = screen.getByText("Điểm duyệt trước bổ sung: 9");
  const reviewFrame = screen.getByLabelText("Lý do duyệt trước bổ sung A");
  expect(reviewLabel.tagName).toBe("STRONG");
  expect(reviewFrame.contains(reviewLabel)).toBe(false);
  expect(within(reviewFrame).getByText("tst")).toBeInTheDocument();

  const supplementLabel = within(firstRowCells[1]).getByText("Yêu cầu bổ sung");
  const supplementFrame = screen.getByLabelText("Yêu cầu bổ sung đã lưu A");
  expect(supplementLabel.tagName).toBe("STRONG");
  expect(supplementFrame.contains(supplementLabel)).toBe(false);
  expect(within(supplementFrame).getByText("thêm minh chứng")).toBeInTheDocument();
});
