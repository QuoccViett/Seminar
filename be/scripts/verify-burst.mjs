export async function verifyBurst(db, f) {
  if (f.mode === "A") {
    const live = await db.refreshToken.findMany({
      where: { revokedAt: null, expiresAt: { gt: new Date() } },
      select: { userId: true, sessionId: true },
    });
    const allowed = new Set(f.units.map((u) => u.userId));
    const owners = new Set(live.map((t) => t.userId));
    const valid = live.filter((t) => allowed.has(t.userId) && t.sessionId).length;
    return { runId: f.runId, valid, passed: valid === f.units.length && owners.size === valid && live.length === valid };
  }
  const evaluations = await db.evaluation.findMany({ where: { periodId: f.periodId }, include: { criterionScores: true } });
  const byId = new Map(evaluations.map((e) => [e.id, e]));
  const audits = await db.auditLog.findMany({
    where: { action: { in: ["SUBMIT", "SELF_SCORE"] } },
    select: { entityId: true, actorId: true, action: true, after: true },
  });
  const counts = (items) => {
    const m = new Map();
    for (const k of items) m.set(k, 1 + (m.get(k) || 0));
    return m;
  };
  const history = counts(
    (await db.statusHistory.findMany({ where: { fromStatus: "DRAFT", toStatus: "PENDING_REVIEW" } })).map((h) => h.evaluationId),
  );
  const notices = counts((await db.notification.findMany({ where: { type: "EVALUATION_SUBMITTED" } })).map((n) => n.refId));
  const audit = counts(audits.map((a) => a.entityId + ":" + a.actorId));
  const after = new Map(audits.map((a) => [a.entityId, a.after]));
  const changed = f.mode === "C",
    submitted = f.mode === "D";
  let pairs = 0,
    valid = 0;
  for (const u of f.units) {
    const e = byId.get(u.evaluationId);
    if (!e || e.unitId !== u.unitId || e.criterionScores.length !== 30) continue;
    const map = new Map(e.criterionScores.map((s) => [s.criterionId, s]));
    const matching = f.criteria.filter((c) => {
      const s = map.get(c.id);
      return (
        s &&
        (changed || submitted
          ? s.selfScore?.eq(c.maxScore) && s.selfNote === (submitted ? "READY" : "LOAD") + ":" + f.runId + ":" + u.index
          : s.selfScore === null && s.selfNote === null) &&
        (!changed ||
          (audit.get(s.id + ":" + u.userId) === 1 &&
            after.get(s.id)?.selfScore === c.maxScore &&
            after.get(s.id)?.selfNote === s.selfNote))
      );
    }).length;
    pairs += matching;
    if (
      matching === 30 &&
      !e.autoLockedAt &&
      (submitted
        ? e.status === "PENDING_REVIEW" &&
          e.submittedAt &&
          history.get(e.id) === 1 &&
          audit.get(e.id + ":" + u.userId) === 1 &&
          notices.get(e.id) === f.admins.length
        : e.status === "DRAFT" && !e.submittedAt)
    )
      valid++;
  }
  const n = f.units.length;
  return {
    runId: f.runId,
    pairs,
    valid,
    passed: valid === n && byId.size === n && audits.length === (changed ? 30 * n : submitted ? n : 0),
  };
}
