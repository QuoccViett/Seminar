/** Chỉ xuất số mẫu và tên hàm/module; không xuất source, argument hoặc profile thô. */
export function summarizeCpuProfile(profile, root) {
  const frames = new Map(profile.nodes.map(node => [node.id, node.callFrame]));
  const totals = new Map();
  for (const id of profile.samples ?? []) {
    const frame = frames.get(id); if (!frame) continue;
    const source = frame.url?.startsWith("file:") ? frame.url.slice(7) : frame.url ?? "";
    const module = source.startsWith(root) ? source.slice(root.length)
      : source.startsWith("node:") || source === "" ? source : "runtime";
    const name = (frame.functionName || "(anonymous)").slice(0, 120);
    const key = `${module}:${name}:${frame.lineNumber}:${frame.columnNumber}`;
    const item = totals.get(key) ?? { module, function: name, line: frame.lineNumber + 1, column: frame.columnNumber + 1, samples: 0 };
    item.samples++; totals.set(key, item);
  }
  const samples = profile.samples?.length ?? 0;
  return { mode: "cpu-diagnostic-only", samples, top: [...totals.values()].sort((a, b) => b.samples - a.samples).slice(0, 60).map(item => ({ ...item, percent: samples ? item.samples / samples * 100 : 0 })) };
}
