import mammoth from "mammoth";
import WordExtractor from "word-extractor";
import sanitizeHtml from "sanitize-html";
import { UnprocessableEntityException } from "@nestjs/common";
import { checkFile } from "./file-policy.js";

export const WORD_MIMES = ["application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"];

/** Chuyển nội dung Word trong máy chủ, không đưa tệp private sang dịch vụ ngoài. */
export async function wordPreview(bytes: Buffer, fileName: string, mimeType: string): Promise<Buffer> {
  await checkFile(bytes, fileName, mimeType, bytes.length);
  try {
    let content: string;
    if (mimeType === WORD_MIMES[1]) {
      content = (await mammoth.convertToHtml({ buffer: bytes }, {
        externalFileAccess: false, includeEmbeddedStyleMap: false,
        convertImage: mammoth.images.imgElement(async (image) => ({
          src: ["image/png", "image/jpeg"].includes(image.contentType) ? `data:${image.contentType};base64,${await image.readAsBase64String()}` : "",
        })),
      })).value;
    } else {
      const document = await new WordExtractor().extract(bytes);
      const text = [document.getHeaders(), document.getBody(), document.getTextboxes(), document.getFootnotes(), document.getEndnotes(), document.getFooters()].filter(Boolean).join("\n\n");
      content = `<pre>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`;
    }
    const clean = sanitizeHtml(content, {
      allowedTags: ["p", "br", "pre", "strong", "b", "em", "i", "u", "s", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "table", "thead", "tbody", "tr", "td", "th", "sup", "sub", "img"],
      allowedAttributes: { img: ["src", "alt"], td: ["colspan", "rowspan"], th: ["colspan", "rowspan"] },
      allowedSchemes: [], allowedSchemesByTag: { img: ["data"] }, allowProtocolRelative: false,
      exclusiveFilter: (frame) => frame.tag === "img" && !/^data:image\/(?:png|jpeg);base64,/i.test(frame.attribs.src ?? ""),
    });
    return Buffer.from(`<!doctype html><html lang="vi"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{font:16px/1.6 Arial,sans-serif;padding:24px;overflow-wrap:anywhere;color:#222}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #ccc;padding:8px}img{max-width:100%;height:auto}pre{white-space:pre-wrap;font:inherit}</style><body>${clean || "<p>Tài liệu không có nội dung văn bản để xem trước.</p>"}</body></html>`, "utf8");
  } catch {
    throw new UnprocessableEntityException({ code: "PREVIEW_NOT_AVAILABLE", message: "Chưa thể đọc nội dung Word này. Vui lòng cung cấp bản PDF hoặc liên kết minh chứng." });
  }
}
