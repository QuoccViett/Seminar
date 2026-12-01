import { useRef, useState } from "react";
import { Button, Input, Space, Tabs, Typography } from "antd";

/** Hiển thị định dạng cơ bản bằng React; nội dung nhập không được diễn giải thành HTML. */
export function NoteContent({ value }) {
  const inline = (text) => text.split(/(\*\*[^*\n]+\*\*|_[^_\n]+_)/g).map((part, i) => part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part.startsWith("_") && part.endsWith("_") ? <em key={i}>{part.slice(1, -1)}</em> : part);
  return <div style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{(value || "").split("\n").map((line, i) => <div key={i}>{line ? inline(line.startsWith("- ") ? `• ${line.slice(2)}` : line) : "\u00a0"}</div>)}</div>;
}

export default function NoteEditor({ label, value = "", disabled, onChange }) {
  const input = useRef(null);
  const [tab, setTab] = useState("edit");
  function format(before, after = before) {
    const node = input.current?.resizableTextArea?.textArea;
    const start = node?.selectionStart ?? value.length;
    const end = node?.selectionEnd ?? start;
    const selected = value.slice(start, end) || "nội dung";
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    if (next.length > 5000) return;
    onChange(next);
    setTab("edit");
    requestAnimationFrame(() => { node?.focus(); node?.setSelectionRange(start + before.length, start + before.length + selected.length); });
  }
  return <Tabs activeKey={tab} onChange={setTab} size="small" items={[
    { key: "edit", label: "Soạn diễn giải", children: <Space orientation="vertical" style={{ width: "100%" }}>
      <Space wrap><Button size="small" disabled={disabled} onClick={() => format("**")} aria-label={`In đậm ${label}`}><strong>Đậm</strong></Button><Button size="small" disabled={disabled} onClick={() => format("_")} aria-label={`In nghiêng ${label}`}><em>Nghiêng</em></Button><Button size="small" disabled={disabled} onClick={() => format("\n- ", "")}>Danh sách</Button></Space>
      <Input.TextArea ref={input} aria-label={label} maxLength={5000} showCount rows={4} style={{ resize: "vertical" }} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </Space> },
    { key: "preview", label: "Xem trước diễn giải", children: value ? <NoteContent value={value} /> : <Typography.Text type="secondary">Chưa có diễn giải</Typography.Text> },
  ]} />;
}
