import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { emailEventBody } from "../../../../src/modules/notifications/email-event.js";
import { EmailNotificationProvider } from "../../../../src/modules/notifications/real-notification-providers.js";

test("tổng hợp nhiều nội dung dài vẫn vừa hạn mức payload email, giữ tổng và hướng dẫn xem chi tiết", async () => {
  const originalFetch = globalThis.fetch;
  const provider = new EmailNotificationProvider({ user: { findUnique: async () => ({ email: "test@example.invalid", isActive: true }) } } as never,
    new ConfigService({ EMAIL_ENABLED: true, EMAIL_PROVIDER: "apps_script", MAIL_FROM: "test@example.invalid", APPS_SCRIPT_URL: "https://script.google.com/macros/s/test/exec", APPS_SCRIPT_SECRET: "a".repeat(64) }));
  let checked = 0;
  globalThis.fetch = async (_url, init) => {
    const envelope = JSON.parse(String(init?.body)) as { payload: string };
    const message = JSON.parse(Buffer.from(envelope.payload, "base64url").toString("utf8")) as { text: string; html: string };
    assert.ok(Buffer.byteLength(String(init?.body), "utf8") <= 24000);
    assert.ok(message.text.length <= 8000); assert.ok(message.html.length <= 16000);
    assert.match(message.text, /Tổng hợp 125 cập nhật/u);
    assert.match(message.text, /Xem đầy đủ danh sách/u);
    checked++;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    for (const content of ["ộ".repeat(1000), "<&>\"'".repeat(200)]) {
      const body = emailEventBody(JSON.stringify({ count: 125, items: Array.from({ length: 20 }, (_, i) => ({ title: `Hồ sơ ${i}`, body: content })) }));
      assert.equal((await provider.send({ userId: "user", notificationId: "00000000-0000-4000-8000-000000000001", title: "<&ộ".repeat(85), body, refType: null, refId: null })).kind, "sent");
    }
    assert.equal(checked, 2);
  } finally { globalThis.fetch = originalFetch; }
});
