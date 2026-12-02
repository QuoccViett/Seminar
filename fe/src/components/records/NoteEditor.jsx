import { createElement, Fragment, useMemo, useRef, useState } from "react";
import { Button, Input, Space, Tabs, Typography } from "antd";

const noteTags = new Set(["p", "div", "span", "strong", "b", "em", "i", "u", "s", "del", "br", "ul", "ol", "li", "blockquote", "pre", "code"]);
const blockedTags = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "template", "noscript", "form", "input", "textarea", "select", "button", "img", "video", "audio", "source", "link", "meta", "base"]);

function inlineNote(text) {
  return text.split(/(\*\*[^*\n]+\*\*|_[^_\n]+_)/g).map((part, i) => part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part.startsWith("_") && part.endsWith("_") ? <em key={i}>{part.slice(1, -1)}</em> : part);
}

/** Chỉ tạo lại thẻ định dạng đã cho phép, không chuyển thuộc tính từ HTML sang React. */
function htmlNote(nodes) {
  return Array.from(nodes, (node, index) => {
    if (node.nodeType === Node.TEXT_NODE) return <Fragment key={index}>{inlineNote(node.textContent ?? "")}</Fragment>;
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const tag = node.tagName.toLowerCase();
    if (blockedTags.has(tag)) return null;
    if (tag === "br") return <br key={index} />;
    const children = htmlNote(node.childNodes);
    return noteTags.has(tag) ? createElement(tag, { key: index }, children) : <Fragment key={index}>{children}</Fragment>;
  });
}

/** Hỗ trợ Markdown hiện hành và HTML cũ bằng các phần tử React chỉ có định dạng cơ bản. */
export function NoteContent({ value }) {
  const content = useMemo(() => {
    const text = value ?? "";
    if (/<\/?[a-z][^>]*>/i.test(text)) {
      // Nội dung template không hoạt động và không được gắn vào DOM của trang.
      const template = document.createElement("template");
      template.innerHTML = text;
      return htmlNote(template.content.childNodes);
    }
    return text.split("\n").map((line, i) => <div key={i}>{line ? inlineNote(line.startsWith("- ") ? `• ${line.slice(2)}` : line) : "\u00a0"}</div>);
  }, [value]);
  return <div className="note-content" style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{content}</div>;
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
