import process from "node:process";
process.env.LOAD_BENCH_PHASE = "phase3";
await import("./benchmark-phase1.mjs");
