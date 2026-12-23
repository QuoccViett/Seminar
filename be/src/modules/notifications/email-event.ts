import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";

/** Khóa nghiệp vụ ổn định cho cả sự kiện, không dùng ID của từng lô xử lý. */
export type EmailEvent = { key: string; title?: string; refType?: string; refId?: string; repeatable?: boolean };
type Item = { title: string; body: string };
type Digest = { count: number; items: Item[] };

/** Một hàng email riêng, không nhân bản thông báo trong hộp thư SYSTEM.
 * Chờ một phút để nhận các lô của sự kiện. Nội dung được đóng băng từ lần claim đầu
 * để retry dùng đúng một payload/idempotency key. Mục đến muộn vẫn có trong hộp thư.
 */
export async function queueEmailEvent(tx: Prisma.TransactionClient, input: {
  userId: string; title: string; body: string; refType?: string; refId?: string; expiresAt?: Date;
}, event: EmailEvent, items: Item[] = [input]): Promise<void> {
  let key = `EMAIL_EVENT:${createHash("sha256").update(event.key).digest("hex")}`;
  if (event.repeatable) {
    // Các lần nộp độc lập được gom vào một đợt đang chờ. Đợt đã gửi không mở lại.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${`${input.userId}:${key}`}, 0))`;
    const prefix = `${key}:`;
    const [pending] = await tx.$queryRaw<{ dedupe_key: string }[]>`SELECT n.dedupe_key
      FROM notifications n JOIN notification_deliveries d ON d.notification_id = n.id
      WHERE n.user_id = ${input.userId}::uuid AND n.channel = 'EMAIL'
        AND left(n.dedupe_key, length(${prefix})) = ${prefix}
        AND d.channel = 'EMAIL' AND d.status = 'PENDING' AND d.attempt_count = 0 AND d.claim_token IS NULL
      ORDER BY n.created_at DESC, n.id DESC LIMIT 1 FOR UPDATE OF n, d`;
    key = pending?.dedupe_key ?? `${prefix}${randomUUID()}`;
  }
  const payload = JSON.stringify({ count: items.length, items: items.slice(0, 20).map(item => ({ title: item.title, body: item.body.slice(0, 1000) })) } satisfies Digest);
  const id = randomUUID();
  const [row] = await tx.$queryRaw<{ id: string; scheduled_at: Date }[]>`
    INSERT INTO notifications (id, user_id, channel, type, title, body, ref_type, ref_id,
      is_read, dedupe_key, created_at, scheduled_at, expires_at)
    VALUES (${id}::uuid, ${input.userId}::uuid, 'EMAIL', 'EMAIL_EVENT_SUMMARY',
      ${(event.title ?? input.title).slice(0, 255)}, ${payload}, ${event.refType ?? input.refType ?? null},
      ${event.refId ?? input.refId ?? null}::uuid, false, ${key},
      clock_timestamp() AT TIME ZONE 'UTC', (clock_timestamp() AT TIME ZONE 'UTC') + interval '1 minute', ${input.expiresAt ?? null})
    ON CONFLICT (user_id, dedupe_key) DO UPDATE SET
      scheduled_at = (clock_timestamp() AT TIME ZONE 'UTC') + interval '1 minute',
      body = jsonb_build_object(
      'count', (notifications.body::jsonb->>'count')::integer + ${items.length},
      'items', (SELECT jsonb_agg(entry.value) FROM (
        SELECT value FROM jsonb_array_elements((notifications.body::jsonb->'items') || (${payload}::jsonb->'items'))
        WITH ORDINALITY AS part(value, position) WHERE position <= 20 ORDER BY position
      ) entry))::text
    WHERE notifications.channel = 'EMAIL' AND NOT EXISTS (
      SELECT 1 FROM notification_deliveries d WHERE d.notification_id = notifications.id
        AND (d.status <> 'PENDING' OR d.attempt_count > 0 OR d.claim_token IS NOT NULL))
    RETURNING id, scheduled_at
  `;
  if (!row) return;
  await tx.notificationDelivery.createMany({ data: [{ id: randomUUID(), notificationId: row.id,
    channel: "EMAIL", status: "PENDING", nextAttemptAt: row.scheduled_at, createdAt: new Date(), updatedAt: new Date() }], skipDuplicates: true });
  await tx.notificationDelivery.updateMany({ where: { notificationId: row.id, channel: "EMAIL", status: "PENDING", attemptCount: 0, claimToken: null }, data: { nextAttemptAt: row.scheduled_at } });
}

/** Một lần nộp gửi cùng nội dung tới nhiều quản trị viên. Khóa cùng khóa với queueEmailEvent,
 * rồi dùng statement mới để thấy digest của giao dịch vừa nhả khóa. Không sửa digest đã claim.
 */
export async function queueSubmissionDigests(tx: Prisma.TransactionClient, users: string[], item: Item, event: EmailEvent) {
  if (!users.length) return;
  const key = "EMAIL_EVENT:" + createHash("sha256").update(event.key).digest("hex");
  const prefix = key + ":";
  const ids = Prisma.join(users.map(id => Prisma.sql`(${id}::uuid)`));
  await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(u.id::text || ':' || ${key},0))
    FROM (VALUES ${ids}) AS u(id) ORDER BY u.id) locks`;
  const payload = JSON.stringify({ count: 1, items: [{ title: item.title, body: item.body.slice(0,1000) }] });
  const changed = await tx.$executeRaw`
    WITH recipients(id) AS (VALUES ${ids}), targets AS (
      SELECT r.id, p.dedupe_key FROM recipients r LEFT JOIN LATERAL (
        SELECT n.dedupe_key FROM notifications n JOIN notification_deliveries d ON d.notification_id=n.id
        WHERE n.user_id=r.id AND n.channel='EMAIL' AND left(n.dedupe_key,length(${prefix}))=${prefix}
          AND d.channel='EMAIL' AND d.status='PENDING' AND d.attempt_count=0 AND d.claim_token IS NULL
        ORDER BY n.created_at DESC,n.id DESC LIMIT 1 FOR UPDATE OF n,d
      ) p ON true
    ), digests AS (
      INSERT INTO notifications(id,user_id,channel,type,title,body,ref_type,ref_id,is_read,dedupe_key,created_at,scheduled_at)
      SELECT gen_random_uuid(), id, 'EMAIL', 'EMAIL_EVENT_SUMMARY', ${(event.title ?? item.title).slice(0,255)}, ${payload},
        ${event.refType ?? null}, ${event.refId ?? null}::uuid, false, coalesce(dedupe_key,${prefix} || gen_random_uuid()::text),
        statement_timestamp() AT TIME ZONE 'UTC', (statement_timestamp() AT TIME ZONE 'UTC') + interval '1 minute'
      FROM targets
      ON CONFLICT (user_id,dedupe_key) DO UPDATE SET scheduled_at=excluded.scheduled_at,
        body=jsonb_build_object('count',(notifications.body::jsonb->>'count')::int+1,
          'items',CASE WHEN jsonb_array_length(notifications.body::jsonb->'items')<20
            THEN (notifications.body::jsonb->'items') || (excluded.body::jsonb->'items')
            ELSE notifications.body::jsonb->'items' END)::text
      RETURNING id,scheduled_at
    )
    INSERT INTO notification_deliveries(id,notification_id,channel,status,next_attempt_at,created_at,updated_at)
    SELECT gen_random_uuid(),id,'EMAIL','PENDING',scheduled_at,statement_timestamp() AT TIME ZONE 'UTC',statement_timestamp() AT TIME ZONE 'UTC' FROM digests
    ON CONFLICT (notification_id,channel) DO UPDATE SET next_attempt_at=excluded.next_attempt_at
      WHERE notification_deliveries.status='PENDING' AND notification_deliveries.attempt_count=0 AND notification_deliveries.claim_token IS NULL`;
  if (changed !== users.length) throw new Error("Không khớp số thông báo tổng hợp");
}

export function emailEventBody(body: string): string {
  const digest = JSON.parse(body) as Digest;
  const items = [...new Map(digest.items.map(item => [JSON.stringify(item), item])).values()];
  const lines: string[] = [];
  let previewLength = 0;
  for (const item of items) {
    const line = `• ${item.title}: ${item.body}`;
    // Chừa chỗ cho tiêu đề, HTML escape và base64 của cổng email hiện tại.
    if (previewLength + line.length > 1800) break;
    lines.push(line); previewLength += line.length + 1;
  }
  const included = lines.length === items.length ? digest.items.length : lines.length;
  return [`Tổng hợp ${digest.count} cập nhật của cùng sự kiện.`, "",
    ...lines,
    ...(digest.count > included ? [`Và ${digest.count - included} cập nhật khác.`] : []),
    "", "Xem đầy đủ danh sách và chi tiết từng hồ sơ trong hộp thư thông báo trên hệ thống."].join("\n");
}
