import assert from "node:assert/strict";
import { test } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  normalizeZaloPhone,
  resolveZaloDemoTemplate,
  ZaloZnsMockNotificationProvider,
} from "../../../../src/modules/notifications/zalo-zns-mock.provider.js";
import { NotificationsService } from "../../../../src/modules/notifications/notifications.service.js";

test("normalizeZaloPhone chuẩn hóa SĐT Việt Nam sang đầu 84 và loại bỏ giá trị sai", () => {
  assert.equal(normalizeZaloPhone("0901234567"), "84901234567");
  assert.equal(normalizeZaloPhone("+84901234567"), "84901234567");
  assert.equal(normalizeZaloPhone("090-123-4567"), "84901234567");
  assert.equal(normalizeZaloPhone("12345"), null);
  assert.equal(normalizeZaloPhone(""), null);
  assert.equal(normalizeZaloPhone(null), null);
});

test("ZaloZnsMockNotificationProvider gửi thành công khi có SĐT, bỏ qua khi thiếu SĐT, hết hạn hoặc tắt chế độ mô phỏng", async () => {
  let storedUser: { phone: string | null; isActive: boolean } | null = { phone: "0901234567", isActive: true };
  const prisma = { user: { findUnique: async () => storedUser } };
  const mockProvider = new ZaloZnsMockNotificationProvider(
    prisma as never,
    new ConfigService({ ZALO_ZNS_MODE: "mock", ZALO_ZNS_ENABLED: false }),
  );

  assert.equal(await mockProvider.resolveRecipient("u1"), true);
  const sent = await mockProvider.send({
    userId: "u1",
    notificationId: "n1",
    title: "Thông báo kiểm tra",
    body: "Nội dung ZNS",
    refType: null,
    refId: null,
  });
  assert.equal(sent.kind, "sent");
  if (sent.kind === "sent") assert.match(sent.providerMessageId ?? "", /^zns-mock-[a-f0-9]{12}$/);

  const expired = await mockProvider.send({
    userId: "u1",
    notificationId: "n2",
    title: "Nhắc hạn",
    body: "Đã quá hạn",
    refType: null,
    refId: null,
    expiresAt: new Date(Date.now() - 1000),
  });
  assert.equal(expired.kind, "skip");
  if (expired.kind === "skip") assert.equal(expired.reasonCode, "EXPIRED");

  storedUser = { phone: null, isActive: true };
  assert.equal(await mockProvider.resolveRecipient("u1"), false);
  const missingPhone = await mockProvider.send({
    userId: "u1",
    notificationId: "n3",
    title: "Thiếu SĐT",
    body: "Nội dung",
    refType: null,
    refId: null,
  });
  assert.equal(missingPhone.kind, "skip");
  if (missingPhone.kind === "skip") assert.equal(missingPhone.reasonCode, "RECIPIENT_MISSING");

  const disabledProvider = new ZaloZnsMockNotificationProvider(
    prisma as never,
    new ConfigService({ ZALO_ZNS_MODE: "disabled", ZALO_ZNS_ENABLED: false }),
  );
  storedUser = { phone: "0901234567", isActive: true };
  assert.equal(await disabledProvider.resolveRecipient("u1"), false);
  const disabledResult = await disabledProvider.send({
    userId: "u1",
    notificationId: "n4",
    title: "Tắt",
    body: "Nội dung",
    refType: null,
    refId: null,
  });
  assert.equal(disabledResult.kind, "skip");
  if (disabledResult.kind === "skip") assert.equal(disabledResult.reasonCode, "PROVIDER_NOT_READY");
});

test("NotificationsService hỗ trợ preferences và hộp thư Zalo ZNS mô phỏng, chặn UNIT xem scope=all", async () => {
  const now = new Date("2027-01-01T02:00:00.000Z");
  const deliveryRow = {
    id: "del-1",
    notificationId: "noti-1",
    status: "SENT",
    reasonCode: null,
    lastError: null,
    attemptCount: 1,
    providerMessageId: "zns-mock-abcdef123456",
    sentAt: now,
    createdAt: now,
    notification: {
      id: "noti-1",
      type: "PERIOD_PHASE_CHANGED",
      title: "Kỳ đánh giá đã chuyển giai đoạn",
      body: "Kỳ 2026 chuyển sang Thẩm định lần đầu",
      refType: "EVALUATION_PERIOD",
      refId: "p1",
      createdAt: now,
      user: {
        id: "u1",
        username: "coso01",
        fullName: "Đơn vị 01",
        phone: "0901234567",
        role: "UNIT",
        unit: { code: "COSO01", name: "Cơ sở Đoàn 01" },
      },
    },
  };
  const prisma = {
    notificationPreference: { findMany: async () => [] },
    user: { findUnique: async () => ({ phone: "0901234567" }) },
    notificationDelivery: {
      count: async () => 1,
      findMany: async () => [deliveryRow],
    },
    $transaction: async (ops: unknown) => Array.isArray(ops) ? Promise.all(ops) : undefined,
  };
  const service = new NotificationsService(
    prisma as never,
    new ConfigService({ ZALO_ZNS_MODE: "mock", ZALO_ZNS_ENABLED: false }),
    [],
    {} as never,
  );
  service.dispatchPendingMockZns = async () => 0;

  const prefs = await service.getPreferences("u1");
  assert.equal(prefs.zaloZnsAvailable, true);
  assert.equal(prefs.zaloZnsMode, "mock");
  assert.equal(prefs.ZALO_ZNS, true);
  assert.equal(prefs.zaloPhoneConfigured, true);

  await assert.rejects(
    () => service.listZaloDemoMessages({ id: "u1", role: "UNIT", unitId: "unit-1" }, { page: 1, pageSize: 10, scope: "all" }),
    ForbiddenException,
  );

  const feed = await service.listZaloDemoMessages({ id: "admin-1", role: "ADMIN", unitId: null }, { page: 1, pageSize: 10, scope: "all" });
  assert.equal(feed.enabled, true);
  assert.equal(feed.mode, "mock");
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].templateId, resolveZaloDemoTemplate("PERIOD_PHASE_CHANGED").templateId);
  assert.equal(feed.items[0].recipient.zaloPhoneNormalized, "84901234567");

  const disabledService = new NotificationsService(
    prisma as never,
    new ConfigService({ ZALO_ZNS_MODE: "disabled", ZALO_ZNS_ENABLED: false }),
    [],
    {} as never,
  );
  const offFeed = await disabledService.listZaloDemoMessages({ id: "admin-1", role: "ADMIN", unitId: null }, { page: 1, pageSize: 10, scope: "mine" });
  assert.equal(offFeed.enabled, false);
  assert.deepEqual(offFeed.items, []);
});
