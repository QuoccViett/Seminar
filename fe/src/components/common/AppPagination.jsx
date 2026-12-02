import { useEffect } from "react";
import { Button } from "antd";
import { DoubleLeftOutlined, DoubleRightOutlined, LeftOutlined, RightOutlined } from "@ant-design/icons";
import { PAGE_SIZE } from "../../services/pagination";
import styles from "./AppPagination.module.css";

/** Dùng chung cho bảng và danh sách: chỉ xuất hiện khi có hơn một trang. */
export default function AppPagination({ current = 1, total = 0, pageSize = PAGE_SIZE, onChange, disabled = false, showTotal, loading = false, label = "Phân trang" }) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, current), pageCount);

  // Tổng giảm sau khi xóa/lọc: yêu cầu lại trang hợp lệ, kể cả khi thanh đã ẩn.
  useEffect(() => {
    if (!loading && current !== page) onChange?.(page, pageSize);
  }, [current, page, pageSize, loading, onChange]);

  if (total <= pageSize) return null;
  const start = Math.max(1, Math.min(page - 1, pageCount - 2));
  const pages = Array.from({ length: Math.min(3, pageCount) }, (_, index) => start + index);
  const change = (next) => { if (next !== page) onChange?.(next, pageSize); };

  return <nav aria-label={label} className={styles.pagination}>
    {showTotal && <span className={styles.total}>{showTotal(total, [(page - 1) * pageSize + 1, Math.min(page * pageSize, total)])}</span>}
    <div className={styles.controls}>
      <Button aria-label="Về trang đầu" icon={<DoubleLeftOutlined />} disabled={disabled || loading || page === 1} onClick={() => change(1)} />
      <Button aria-label="Trang trước" icon={<LeftOutlined />} disabled={disabled || loading || page === 1} onClick={() => change(page - 1)} />
      {pages.map((number) => <Button key={number} aria-label={`Trang ${number}`} aria-current={number === page ? "page" : undefined} type={number === page ? "primary" : "default"} disabled={disabled || loading} onClick={() => change(number)}>{number}</Button>)}
      <Button aria-label="Trang tiếp theo" icon={<RightOutlined />} disabled={disabled || loading || page === pageCount} onClick={() => change(page + 1)} />
      <Button aria-label="Đến trang cuối" icon={<DoubleRightOutlined />} disabled={disabled || loading || page === pageCount} onClick={() => change(pageCount)} />
    </div>
  </nav>;
}
