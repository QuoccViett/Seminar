import { IsIn, IsUUID } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class TrendQuery {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  periodId!: string;
  @ApiProperty({ enum: ["7d", "30d", "all"] })
  @IsIn(["7d", "30d", "all"])
  range!: "7d" | "30d" | "all";
}

const dayMs = 86400000;
const day = (time: Date) => Math.floor((time.getTime() + 7 * 3600000) / dayMs);
type Milestones = { submittedAt: Date | null; firstReviewedAt: Date | null; finalizedAt: Date | null };
export function progressTrend(
  start: Date | null,
  closed: Date | null,
  now: Date,
  range: TrendQuery["range"],
  rows: Milestones[],
) {
  if (!start || start > now) return [];
  const end = day(closed && closed < now ? closed : now);
  const first = range === "all" ? day(start) : Math.max(day(start), end - (range === "7d" ? 6 : 29));
  const points = Array.from({ length: end - first + 1 }, (_, i) => ({
    date: new Date((first + i) * dayMs).toISOString().slice(0, 10),
    submittedAt: 0,
    firstReviewedAt: 0,
    finalizedAt: 0,
  }));
  for (const key of ["submittedAt", "firstReviewedAt", "finalizedAt"] as const) {
    for (const row of rows) {
      const stamp = row[key];
      if (stamp && stamp <= now && day(stamp) <= end && points.length) points[Math.max(day(stamp) - first, 0)]![key]++;
    }
    for (let i = 1; i < points.length; i++) points[i]![key] += points[i - 1]![key];
  }
  return points;
}
