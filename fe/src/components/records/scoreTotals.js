/** Cộng theo phần trăm điểm để 0,1 + 0,2 không tạo sai số hiển thị. */
export function totalPoints(criteria = [], drafts = {}, field = "selfScore") {
  const cents = (rows) => rows.reduce((sum, row) => {
    if (row.children?.length) return sum + cents(row.children);
    const draft = drafts[row.criterionId];
    const value = draft && Object.hasOwn(draft, field) ? draft[field] : field === "adminScore" ? row.adminScore ?? row.selfScore : row.selfScore;
    return sum + (Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : 0);
  }, 0);
  return cents(criteria) / 100;
}
