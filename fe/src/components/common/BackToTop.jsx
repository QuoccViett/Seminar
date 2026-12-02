import { useEffect, useState } from "react";
import { FloatButton } from "antd";
import { VerticalAlignTopOutlined } from "@ant-design/icons";

/** Layout cuộn bên trong Content, nên theo dõi vùng đó thay vì cửa sổ trình duyệt. */
export default function BackToTop({ targetRef }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const target = targetRef.current;
    if (!target) return undefined;
    const update = () => setVisible(target.scrollTop > 400);
    update();
    target.addEventListener("scroll", update, { passive: true });
    return () => target.removeEventListener("scroll", update);
  }, [targetRef]);

  if (!visible) return null;
  return <FloatButton
    type="primary"
    aria-label="Lên đầu trang"
    tooltip={{ title: "Lên đầu trang" }}
    icon={<VerticalAlignTopOutlined />}
    style={{ insetInlineEnd: 24, insetBlockEnd: 24, width: 44, height: 44 }}
    onClick={() => targetRef.current?.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}
  />;
}
