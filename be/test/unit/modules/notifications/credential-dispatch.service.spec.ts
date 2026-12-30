import "reflect-metadata";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import bcrypt from "bcrypt";
import type { CredentialDelivery, CredentialDispatch } from "../../../../src/generated/prisma/client.js";
import type { NotificationSendRequest, NotificationSendResult } from "../../../../src/modules/notifications/notification-provider.js";
import { CredentialDispatchService } from "../../../../src/modules/notifications/credential-dispatch.service.js";

type DeliveryInput = Partial<CredentialDelivery> & Pick<CredentialDelivery, "id" | "channel" | "status" | "createdAt" | "updatedAt">;
type DispatchInput = Omit<CredentialDispatch, "canceledAt" | "emailConfirmedAt"> & {
  canceledAt?: Date | null;
  emailConfirmedAt?: Date | null;
  deliveries: { create: DeliveryInput | DeliveryInput[] };
};
type Dispatch = CredentialDispatch & { deliveries: CredentialDelivery[] };

/** DB/provider giả chỉ ở bộ nhớ: mọi phép thử email đều không mở kết nối ra ngoài. */
async function fixture() {
  const user = { id: "11111111-1111-4111-8111-111111111111", username: "unit-test", email: "unit@example.invalid", passwordHash: await bcrypt.hash("12345678", 4),
    isActive: true, credentialVersion: 0, mustChangePassword: true, credentialsSentAt: null as Date | null };
  const state = { dispatch: null as Dispatch | null, result: { kind: "sent", providerMessageId: "accepted" } as NotificationSendResult };
  const sent: NotificationSendRequest[] = [];
  const records: unknown[] = [];
  const newDelivery = (data: DeliveryInput, dispatchId: string): CredentialDelivery => ({ dispatchId, attemptCount: 0, claimedAt: null, leaseUntil: null,
    claimToken: null, nextAttemptAt: null, errorCode: null, messageId: null, sentAt: null, ...data });
  const matches = (item: CredentialDelivery, where: Partial<CredentialDelivery>) => Object.entries(where).every(([key, value]) => item[key as keyof CredentialDelivery] === value);
  const db = {
    user: { findUnique: async () => user, updateMany: async ({ data }: { data: Partial<typeof user> }) => { Object.assign(user, data); return { count: 1 }; } },
    credentialDispatch: {
      findUnique: async () => state.dispatch,
      create: async ({ data }: { data: DispatchInput }) => {
        const { deliveries, ...fields } = data;
        const inputs = Array.isArray(deliveries.create) ? deliveries.create : [deliveries.create];
        state.dispatch = { canceledAt: null, emailConfirmedAt: null, ...fields, deliveries: inputs.map(input => newDelivery(input, data.id)) };
        return state.dispatch;
      },
      update: async ({ data }: { data: Partial<CredentialDispatch> }) => { Object.assign(state.dispatch!, data); return state.dispatch; },
    },
    credentialDelivery: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const delivery = state.dispatch?.deliveries.find(item => item.id === where.id);
        return delivery ? { ...delivery, dispatch: { ...state.dispatch!, user } } : null;
      },
      findFirst: async ({ where }: { where: { id: string; claimToken: string } }) => state.dispatch?.deliveries.find(item => item.id === where.id && item.claimToken === where.claimToken) ?? null,
      deleteMany: async ({ where }: { where: Partial<CredentialDelivery> }) => {
        state.dispatch!.deliveries = state.dispatch!.deliveries.filter(item => !matches(item, where));
        return { count: 1 };
      },
      create: async ({ data }: { data: DeliveryInput & { dispatchId: string } }) => { const item = newDelivery(data, data.dispatchId); state.dispatch!.deliveries.push(item); return item; },
      updateMany: async ({ where, data }: { where: Partial<CredentialDelivery>; data: Partial<CredentialDelivery> }) => {
        const items = state.dispatch?.deliveries.filter(item => matches(item, where)) ?? [];
        for (const item of items) Object.assign(item, data);
        return { count: items.length };
      },
      count: async () => state.dispatch?.deliveries.filter(item => ["PENDING", "FAILED"].includes(item.status)).length ?? 0,
    },
    $executeRaw: async () => 1,
    $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation(db),
  };
  const config = new ConfigService({ EMAIL_ENABLED: true, WEB_PUSH_ENABLED: false, PUBLIC_APP_URL: "https://seminar.example.invalid", CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
  const provider = { resolveRecipient: async () => true, send: async (request: NotificationSendRequest) => { sent.push(request); return state.result; } };
  const service = new CredentialDispatchService(db as never, config, provider as never, provider as never, { record: async (record: unknown) => { records.push(record); } } as never);
  const enqueue = () => service.enqueue(db as never, { userId: user.id, version: user.credentialVersion, username: user.username, password: "12345678", email: user.email });
  const processEmail = async () => {
    const delivery = state.dispatch!.deliveries.find(item => item.channel === "EMAIL")!;
    delivery.claimToken = `claim-${sent.length}`;
    await service.processClaim({ id: delivery.id, claim_token: delivery.claimToken });
  };
  return { service, user, state, sent, records, enqueue, processEmail };
}

test("tạo tài khoản tự xếp email nền và gửi mật khẩu rõ cùng liên kết đăng nhập, không cần xác nhận", async () => {
  const h = await fixture();
  assert.equal(await h.enqueue(), true);
  assert.ok(h.state.dispatch?.emailConfirmedAt);
  assert.equal(h.state.dispatch!.deliveries[0]!.status, "PENDING");
  assert.equal(h.state.dispatch!.ciphertext!.includes("12345678"), false);
  assert.equal(h.sent.length, 0);
  await h.processEmail();
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0]!.body, /Tên đăng nhập: unit-test\nMật khẩu tạm: 12345678\nĐăng nhập: https:\/\/seminar.example.invalid\/login/);
  assert.equal(h.sent[0]!.body.includes(h.user.passwordHash), false);
  assert.equal(h.state.dispatch!.ciphertext, null);
  const status = await h.service.status(h.user.id);
  assert.equal(status.status, "SENT");
  assert.equal(status.mustChangePassword, true);
  assert.equal(/password|ciphertext|tokenHash/.test(JSON.stringify(status)), false);
});

test("gửi lại được sau lần đã gửi, payload đã dọn và hạn cũ đã hết; ID mới tránh provider chặn resend", async () => {
  const h = await fixture();
  await h.enqueue();
  await h.processEmail();
  const originalDeliveryId = h.state.dispatch!.deliveries[0]!.id;
  h.state.dispatch!.expiresAt = new Date(Date.now() - 1000);
  const queued = await h.service.confirmEmail(h.user.id, h.user.email, "admin");
  assert.equal(queued.status, "QUEUED");
  assert.equal(queued.channels[0]!.attemptCount, 0);
  assert.notEqual(h.state.dispatch!.deliveries[0]!.id, originalDeliveryId);
  assert.ok(h.state.dispatch!.expiresAt > new Date());
  assert.equal(h.sent.length, 1);
  assert.equal(/password|ciphertext|tokenHash/.test(JSON.stringify(queued)), false);
  await h.processEmail();
  assert.equal(h.sent.length, 2);
  assert.notEqual(h.sent[0]!.notificationId, h.sent[1]!.notificationId);
  assert.equal((await h.service.status(h.user.id)).status, "SENT");
});

test("email đang chờ từ phiên bản cũ cũng không yêu cầu Admin xác nhận trước khi gửi", async () => {
  const h = await fixture();
  await h.enqueue();
  h.state.dispatch!.emailConfirmedAt = null;
  await h.processEmail();
  assert.equal(h.sent.length, 1);
  assert.equal((await h.service.status(h.user.id)).status, "SENT");
});

test("lỗi gửi tạm thời giữ payload và tự thử lại, lỗi provider vĩnh viễn hiển thị FAILED để gửi lại", async () => {
  const h = await fixture();
  await h.enqueue();
  h.state.result = { kind: "retry", reasonCode: "TEMPORARY_FAILURE", message: "Mô phỏng mất kết nối" };
  await h.processEmail();
  const delivery = h.state.dispatch!.deliveries[0]!;
  assert.equal(delivery.status, "PENDING");
  assert.equal(delivery.attemptCount, 1);
  assert.ok(delivery.nextAttemptAt! > new Date());
  assert.ok(h.state.dispatch!.ciphertext);
  assert.equal(h.user.credentialsSentAt, null);
  h.state.result = { kind: "skip", reasonCode: "PERMANENT_FAILURE", message: "Mô phỏng từ chối người nhận" };
  await h.processEmail();
  assert.equal(delivery.status, "FAILED");
  assert.equal((await h.service.status(h.user.id)).status, "FAILED");
  assert.ok(h.state.dispatch!.ciphertext);
  await h.service.confirmEmail(h.user.id, h.user.email, "admin");
  h.state.result = { kind: "sent" };
  await h.processEmail();
  assert.equal((await h.service.status(h.user.id)).status, "SENT");
});

test("email mới có thể nhận lại sau khi thiếu dispatch, nhưng không gửi sau đổi mật khẩu hoặc tới email sai", async () => {
  const h = await fixture();
  h.user.email = "updated@example.invalid";
  assert.equal((await h.service.confirmEmail(h.user.id, h.user.email, "admin")).status, "QUEUED");
  await h.processEmail();
  assert.equal(h.sent[0]!.recipientEmail, h.user.email);
  await assert.rejects(h.service.confirmEmail(h.user.id, "wrong@example.invalid", "admin"), /không khớp/);
  h.user.mustChangePassword = false;
  assert.equal((await h.service.status(h.user.id)).status, "COMPLETED");
  await assert.rejects(h.service.confirmEmail(h.user.id, h.user.email, "admin"), /chưa đổi mật khẩu/);
  assert.equal(h.sent.length, 1);
});

test("không đoán mật khẩu tài khoản cũ khi payload đã dọn và mật khẩu mặc định không khớp", async () => {
  const h = await fixture();
  h.user.passwordHash = await bcrypt.hash("legacy-temporary-password", 4);
  await assert.rejects(h.service.confirmEmail(h.user.id, h.user.email, "admin"), /đặt lại mật khẩu/);
  assert.equal(h.state.dispatch, null);
  assert.equal(h.sent.length, 0);
});
