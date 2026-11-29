import { Prisma } from "../../generated/prisma/client.js";

/** Mã hóa kiểu Prisma trước JSON, giữ Date/Decimal/BigInt và cả undefined qua L2. */
function pack(value: unknown): unknown {
  if (value === undefined) return ["undefined"];
  if (value instanceof Date) return ["date", value.toISOString()];
  if (Prisma.Decimal.isDecimal(value)) return ["decimal", value.toString()];
  if (typeof value === "bigint") return ["bigint", value.toString()];
  if (Array.isArray(value)) return ["array", value.map(pack)];
  if (value !== null && typeof value === "object") return ["object", Object.entries(value).map(([key, item]) => [key, pack(item)])];
  return ["value", value];
}

function unpack(node: [string, unknown]): unknown {
  const [kind, value] = node;
  switch (kind) {
    case "undefined": return undefined;
    case "date": return new Date(value as string);
    case "decimal": return new Prisma.Decimal(value as string);
    case "bigint": return BigInt(value as string);
    case "array": return (value as [string, unknown][]).map(unpack);
    case "object": return Object.fromEntries((value as [string, [string, unknown]][]).map(([key, item]) => [key, unpack(item)]));
    case "value": return value;
    default: throw new Error("Dữ liệu cache không hợp lệ.");
  }
}

export function encodeCacheValue(value: unknown): string { return JSON.stringify(pack(value)); }
export function decodeCacheValue(value: string): unknown { return unpack(JSON.parse(value)); }
