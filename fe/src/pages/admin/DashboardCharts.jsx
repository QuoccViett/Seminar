import { formatNumber, percentOf } from "./dashboardPresentation";
import styles from "./AdminDashboard.module.css";

export function Donut({ items, label, value, caption }) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  let offset = 0;
  return <div className={styles.donut} role="img" aria-label={`${label}: ${value} ${caption}`}>
    <svg viewBox="0 0 100 100" aria-hidden="true" fill="none" strokeWidth="11">
      <circle cx="50" cy="50" r="43" stroke="var(--app-neutral)" />
      {items.map((item) => {
        const start = offset;
        const size = percentOf(item.count, total);
        offset += size;
        const gap = size === 100 ? 0 : Math.min(0.65, size / 5);
        return size > 0 && <circle key={item.rating ?? item.label} cx="50" cy="50" r="43" pathLength="100"
          stroke={item.color || "var(--app-input-border)"}
          strokeDasharray={`${size - gap} 100`} strokeDashoffset={-start} />;
      })}
    </svg>
    <div><strong>{value}</strong>{caption}</div>
  </div>;
}

export function HorizontalBar({ label, value, maximum, color = "var(--blue)" }) {
  return <div className={styles.horizontalBar}>
    <span>{label}</span>
    <div className={styles.track} aria-hidden="true">
      <span style={{ width: percentOf(value, maximum) + "%", "--series": color }} />
    </div>
    <strong>{formatNumber(value)}</strong>
  </div>;
}
