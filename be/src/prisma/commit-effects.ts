type Effect = () => Promise<unknown>;
const pending = new WeakMap<object, Map<string, Effect>>();

/** Đăng ký xóa cache sau commit, gộp cùng namespace và bỏ toàn bộ khi transaction rollback. */
export function afterCommit(tx: object, key: string, effect: Effect): void {
  const effects = pending.get(tx);
  if (effects) effects.set(key, effect);
}

export function collectCommitEffects(tx: object): Map<string, Effect> {
  const effects = new Map<string, Effect>();
  pending.set(tx, effects);
  return effects;
}

export function clearCommitEffects(tx: object): void { pending.delete(tx); }
