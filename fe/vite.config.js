import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

let apiOrigin = "";

export default defineConfig({
  plugins: [react(), {
    name: "production-csp",
    apply: "build",
    configResolved(config) {
      // Dùng giá trị Vite đã nạp từ đúng mode, gồm cả .env.production và biến môi trường CI.
      const apiBase = config.env.VITE_API_URL ?? "http://localhost:3000";
      apiOrigin = apiBase ? new URL(apiBase).origin : "";
    },
    transformIndexHtml(html) {
      const policy = `default-src 'self'; script-src 'self'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ${apiOrigin}; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'self' blob:; worker-src 'self' blob:`;
      return { html, tags: [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: policy }, injectTo: "head-prepend" }] };
    },
  }],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const path = id.replaceAll("\\", "/");
          if (!path.includes("/node_modules/")) return undefined;
          if (path.includes("/exceljs/")) return "excel-import";
          if (/\/(?:jspdf|jspdf-autotable)\//.test(path)) return "pdf-export";
          if (path.includes("/pdfjs-dist/")) return "pdf-preview";
          if (/\/(?:@antv|@ant-design\/charts)\//.test(path)) return "charts";
          return undefined;
        },
      },
    },
  },
  test: {
    // Worker VM tái sử dụng luồng chạy nhưng mỗi tệp vẫn có ngữ cảnh JSDOM cách ly riêng
    // Chạy một worker, tái tạo khi vượt 256 MB để máy demo không tạo nhiều process nặng cùng lúc
    // Ngân sách render 60 giây giữ nguyên mọi assertion quyền và API, không thay timeout nghiệp vụ backend
    pool: "vmThreads",
    isolate: true,
    vmMemoryLimit: "256MB",
    maxWorkers: 1,
    testTimeout: 60000,
    // Entry node của icon bọc CommonJS rồi require màu ESM, worker VM cần dùng entry es như trình duyệt
    // Alias chỉ khớp import gốc trong test, giữ nguyên các import sâu của Ant và không thay thư viện bằng mock
    alias: [{ find: /^@ant-design\/icons$/, replacement: fileURLToPath(new URL("./node_modules/@ant-design/icons/es/index.js", import.meta.url)) }],
    server: { deps: { inline: [/@ant-design\/(icons|colors)/] } },
    environment: "jsdom",
    setupFiles: "./src/__tests__/setup.js",
    restoreMocks: true,
  },
});
