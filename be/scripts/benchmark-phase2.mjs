import process from "node:process";
// Cùng máy, cùng kịch bản và cùng rate limit; chỉ đổi bản mã đang chạy giữa hai lượt.
process.env.LOAD_BENCH_PHASE = "phase2";
await import("./benchmark-phase1.mjs");
