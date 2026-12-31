import { useEffect, useRef, useState } from "react";
import { Table } from "antd";
import AppPagination from "./AppPagination";
import { PAGE_SIZE } from "../../services/pagination";

/** total có nghĩa dữ liệu đã được backend chia trang; còn lại chia danh sách đã tải. */
export default function PaginatedTable({ dataSource = [], pagination = {}, loading, scroll, ...props }) {
  const wrapper = useRef(null);
  useEffect(() => {
    const content = wrapper.current?.querySelector(".ant-table-content");
    if (!content) return;
    content.tabIndex = 0;
    content.setAttribute("role", "region");
    content.setAttribute("aria-label", props["aria-label"] || "Bảng dữ liệu, dùng phím mũi tên để cuộn ngang");
  });
  const [localPage, setLocalPage] = useState(1);
  const pendingScroll = useRef(false);
  const remote = pagination.total !== undefined;
  const total = remote ? pagination.total : dataSource.length;
  const current = pagination.current ?? localPage;
  const page = Math.min(current, Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const isLoading = Boolean(loading && (typeof loading === "object" ? loading.spinning !== false : loading));
  const scrollToTable = () => {
    wrapper.current?.scrollIntoView?.({
      behavior: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
    });
  };
  // Giữ vị trí đầu bảng sau khi dữ liệu trang mới (kể cả API bất đồng bộ) đã render và đổi chiều cao bảng.
  useEffect(() => {
    if (!pendingScroll.current || isLoading) return;
    pendingScroll.current = false;
    scrollToTable();
  }, [current, isLoading, dataSource]);
  const change = (next) => {
    pendingScroll.current = true;
    setLocalPage(next);
    pagination.onChange?.(next, PAGE_SIZE);
    scrollToTable();
  };

  return <div ref={wrapper} className="paginated-table" style={{ minWidth: 0, width: "100%" }}>
    <Table {...props} scroll={{ x: "max-content", ...scroll }} loading={loading} dataSource={remote ? dataSource : dataSource.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)} pagination={false} />
    <AppPagination current={current} total={total} onChange={change} disabled={pagination.disabled} loading={isLoading} showTotal={pagination.showTotal} />
  </div>;
}
