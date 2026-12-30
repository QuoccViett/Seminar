import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import type { PrismaService } from "../../src/prisma/prisma.service.js";
import type { AuditService } from "../../src/common/services/audit.service.js";
import type { NotifyUserInput } from "../../src/modules/notifications/notifications.service.js";
import type { NotificationProvider, NotificationSendRequest } from "../../src/modules/notifications/notification-provider.js";

/** PostgreSQL thật + provider kiểm thử: không gửi email ra ngoài. */
export async function verifyEmailEvents(db: PrismaService, audit: AuditService, recipients: [string, string], evaluationId: string) {
  const { NotificationsService } = await import(new URL("../../dist/modules/notifications/notifications.service.js", import.meta.url).href) as typeof import("../../src/modules/notifications/notifications.service.js");
  const event = `TEST_EVENT:${randomUUID()}`;
  const eventKeys = [event, `${event}:other`].map(key => `EMAIL_EVENT:${createHash("sha256").update(key).digest("hex")}`);
  const digestWhere = { userId: { in: recipients }, type: "EMAIL_EVENT_SUMMARY", dedupeKey: { in: eventKeys } };
  const inputs: NotifyUserInput[] = Array.from({ length: 125 }, (_, i) => ({
    userId: recipients[0], type: "TEST_EVENT", title: "Hồ sơ hết hạn bổ sung", body: `Hồ sơ kiểm thử ${i + 1}`,
    dedupeKey: `${event}:${i}`, channels: ["EMAIL"], emailEvent: { key: event, title: "Tổng hợp sự kiện kiểm thử" },
  }));
  inputs.push({ ...inputs[0]!, userId: recipients[1], dedupeKey: `${event}:recipient-2` });
  inputs.push({ ...inputs[0]!, dedupeKey: `${event}:other`, body: "Sự kiện độc lập", emailEvent: { key: `${event}:other` } });
  const sent: NotificationSendRequest[] = [];
  const attempts: NotificationSendRequest[] = [];
  const digestIds = new Set<string>();
  const providerCalls: string[] = [];
  let retryId = "";
  const provider: NotificationProvider = { channel: "EMAIL", resolveRecipient: async () => true, send: async (request) => {
    providerCalls.push(request.notificationId);
    if (!digestIds.has(request.notificationId)) return { kind: "skip", reasonCode: "RECIPIENT_MISSING", message: "Bỏ qua dữ liệu ngoài bài kiểm thử" };
    attempts.push(request);
    if (request.notificationId === retryId && attempts.filter(item => item.notificationId === retryId).length === 1) {
      return { kind: "retry", reasonCode: "TEMPORARY_FAILURE", message: "Giả lập thử lại" };
    }
    sent.push(request);
    return { kind: "sent", providerMessageId: `test-${request.notificationId}` };
  } };
  const config = new ConfigService({ EMAIL_ENABLED: true, WEB_PUSH_ENABLED: false, NOTIFICATION_WORKER_CONCURRENCY: 4, WORKER_BUDGET_MS: 15000 });
  const first = new NotificationsService(db as never, config, [provider], audit as never);
  const second = new NotificationsService(db as never, config, [provider], audit as never);
  await db.$transaction(tx => first.enqueueMany(tx, inputs));
  await first.flushOutbox();
  const digests = await db.notification.findMany({ where: digestWhere });
  assert.equal(digests.length, 3, "125 mục qua hai lô chỉ tạo một email cho người nhận/sự kiện");
  const main = digests.find(item => JSON.parse(item.body).count === 125)!;
  assert.ok(main);
  assert.equal(digests.filter(item => item.userId === recipients[1]).length, 1);
  assert.equal(await db.notificationDelivery.count({ where: { channel: "EMAIL", notification: { userId: { in: recipients }, type: "TEST_EVENT" } } }), 0);
  digests.forEach(item => digestIds.add(item.id)); retryId = main.id;
  const waiting = await db.notificationDelivery.findMany({ where: { notificationId: { in: [...digestIds] } } });
  assert.ok(waiting.every(item => item.nextAttemptAt && +item.nextAttemptAt > Date.now()));
  // Đến thời điểm gửi trong DB kiểm thử; không thay đồng hồ production hoặc chờ một phút.
  const makeDue = () => db.notificationDelivery.updateMany({ where: { notificationId: { in: [...digestIds] }, status: "PENDING" }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
  await makeDue();
  await Promise.all([first.dispatchPending(), second.dispatchPending()]);
  assert.equal(attempts.length, 3, "Hai worker chỉ claim một delivery cho mỗi email");
  assert.equal(sent.length, 2);
  const beforeRetry = (await db.notification.findUniqueOrThrow({ where: { id: main.id } })).body;
  await db.$transaction(tx => first.notifyUser(tx, { ...inputs[0]!, dedupeKey: `${event}:during-retry`, body: "Mục đến trong lúc thử lại" }));
  assert.equal((await db.notification.findUniqueOrThrow({ where: { id: main.id } })).body, beforeRetry, "Payload đã gửi phải giữ nguyên khi retry");
  await makeDue(); await Promise.all([first.dispatchPending(), second.dispatchPending()]);
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map(item => item.notificationId)).size, 3);
  const retried = attempts.filter(item => item.notificationId === retryId);
  assert.equal(retried.length, 2); assert.equal(retried[0]!.body, retried[1]!.body);
  assert.match(retried[0]!.body, /Tổng hợp 125 cập nhật/u);
  await db.$transaction(tx => first.enqueueMany(tx, inputs)); await first.flushOutbox();
  await db.$transaction(tx => first.notifyUser(tx, { ...inputs[0]!, dedupeKey: `${event}:late`, body: "Mục đến sau khi đã gửi" }));
  await Promise.all([first.dispatchPending(), second.dispatchPending()]);
  assert.equal(attempts.length, 4, "Chạy lại hoặc mục đến muộn không gửi lại cùng sự kiện");
  assert.equal(await db.notification.count({ where: digestWhere }), 3);
  await first.setPreferences(recipients[1], { EMAIL: false });
  await db.$transaction(tx => first.notifyUser(tx, { ...inputs[0]!, userId: recipients[1], dedupeKey: `${event}:disabled`, emailEvent: { key: `${event}:disabled` } }));
  assert.equal(await db.notification.count({ where: { ...digestWhere, userId: recipients[1] } }), 1);
  const rollbackKey = `${event}:rollback`;
  await assert.rejects(db.$transaction(async tx => {
    await first.notifyUser(tx, { ...inputs[0]!, dedupeKey: rollbackKey, emailEvent: { key: rollbackKey } });
    throw new Error("Rollback sự kiện kiểm thử");
  }));
  assert.equal(await db.notification.count({ where: { userId: recipients[0], dedupeKey: rollbackKey } }), 0);
  assert.equal(await db.notification.count({ where: digestWhere }), 3);
  const rollingKey = `${event}:rolling`;
  const rollingPrefix = `EMAIL_EVENT:${createHash("sha256").update(rollingKey).digest("hex")}:`;
  await Promise.all([0, 1].map(i => db.$transaction(tx => first.notifyUser(tx, { ...inputs[0]!, dedupeKey: `${rollingKey}:${i}`, emailEvent: { key: rollingKey, repeatable: true } }))));
  let rolling = await db.notification.findMany({ where: { userId: recipients[0], dedupeKey: { startsWith: rollingPrefix } } });
  assert.equal(rolling.length, 1); assert.equal(JSON.parse(rolling[0]!.body).count, 2);
  digestIds.add(rolling[0]!.id); await makeDue(); await Promise.all([first.dispatchPending(), second.dispatchPending()]);
  assert.equal(sent.filter(item => item.notificationId === rolling[0]!.id).length, 1);
  await db.$transaction(tx => first.notifyUser(tx, { ...inputs[0]!, dedupeKey: `${rollingKey}:next`, emailEvent: { key: rollingKey, repeatable: true } }));
  rolling = await db.notification.findMany({ where: { userId: recipients[0], dedupeKey: { startsWith: rollingPrefix } } });
  assert.equal(rolling.length, 2, "Lần nộp mới sau đợt đã gửi tạo đợt tổng hợp mới");
  const legacy = await db.$transaction(tx => first.notifyUser(tx, { ...inputs[0]!, type: "EVALUATION_SUBMITTED", refType: "EVALUATION", refId: evaluationId, dedupeKey: `${event}:legacy`, emailEvent: undefined }));
  const legacyClaim = await first.claimOne(); assert.ok(legacyClaim); assert.equal(legacyClaim.id, legacy.deliveries[0]!.id);
  await Promise.all([first.processClaim(legacyClaim), second.processClaim(legacyClaim)]);
  assert.equal((await db.notificationDelivery.findUniqueOrThrow({ where: { id: legacyClaim.id } })).reasonCode, "BATCHED_NOTIFICATION");
  assert.ok(!providerCalls.includes(legacy.id), "Email cũ được gom nguyên tử, không gọi provider gửi riêng");
  console.log("Email event PostgreSQL: 125 mục/2 lô, 2 worker, retry cùng payload, một thư/người nhận/sự kiện, rollback và preference: PASS");
}
