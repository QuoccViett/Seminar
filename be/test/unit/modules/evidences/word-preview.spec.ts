import assert from "node:assert/strict";
import { test } from "node:test";
import { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from "docx";
import JSZip from "jszip";
import { wordPreview, WORD_MIMES } from "../../../../src/modules/evidences/word-preview.js";

test("preview DOCX giữ tiếng Việt, định dạng và bảng mà không cần Word cài trên máy", async () => {
  const bytes = await Packer.toBuffer(new Document({ sections: [{ children: [
    new Paragraph({ children: [new TextRun({ text: "Kế hoạch quý 3", bold: true })] }),
    new Table({ rows: [new TableRow({ children: [new TableCell({ children: [new Paragraph("Đã thực hiện")] })] })] }),
  ] }] }));
  const html = (await wordPreview(bytes, "Minh chứng.docx", WORD_MIMES[1]!)).toString();
  assert.match(html, /<strong>Kế hoạch quý 3<\/strong>/);
  assert.match(html, /<table>/);
  assert.match(html, /Đã thực hiện/);
  assert.match(html, /default-src 'none'/);
});

test("preview không thực thi hoặc tải liên kết nhúng trong nội dung Word", async () => {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:hyperlink r:id="rId1"><w:r><w:t>Bài viết</w:t></w:r></w:hyperlink></w:p><w:p><w:r><w:t>&lt;img src=x onerror=alert(1)&gt;</w:t></w:r></w:p></w:body></w:document>');
  zip.file("word/_rels/document.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/></Relationships>');
  const bytes = await zip.generateAsync({ type: "nodebuffer" });
  const html = (await wordPreview(bytes, "Minh chứng.docx", WORD_MIMES[1]!)).toString();
  assert.match(html, /Bài viết/);
  assert.doesNotMatch(html, /href=|<script|<img src=x/);
  assert.match(html, /&lt;img/);
});
