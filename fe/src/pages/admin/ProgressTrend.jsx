import { useEffect, useRef, useState } from "react";
import { Alert, Button, Card, Empty, Segmented, Spin } from "antd";
import { CalendarOutlined, CheckCircleOutlined, FileDoneOutlined, SearchOutlined, TableOutlined } from "@ant-design/icons";
import { dashboardService } from "../../services/dashboardService";
import { formatNumber, percentOf } from "./dashboardPresentation";
import styles from "./AdminDashboard.module.css";

const series = [
  { key: "submittedAt", name: "Đơn vị tự nộp", color: "var(--blue)", icon: FileDoneOutlined },
  { key: "firstReviewedAt", name: "Thẩm định lần đầu", color: "var(--teal)", icon: SearchOutlined },
  { key: "finalizedAt", name: "Đã chốt", color: "var(--orange)", icon: CheckCircleOutlined },
];
const label = (date) => date.split("-").reverse().join("/");

function DailyTable({ points }) {
  return <details className={styles.dailyTable}>
    <summary><TableOutlined /> Bảng số liệu theo ngày</summary>
    <p>Số lũy kế ghi nhận mỗi mốc một lần, không tính tự khóa là tự nộp. Các thẻ tổng quan phản ánh trạng thái hiện tại.</p>
    <div className="trend-table" tabIndex={0} role="region" aria-label="Số hồ sơ theo ngày">
      <table>
        <thead><tr><th>Ngày</th>{series.map(({ key, name }) => <th key={key}>{name}</th>)}</tr></thead>
        <tbody>{points.map((point) => <tr key={point.date}>
          <th scope="row">{label(point.date)}</th>
          {series.map(({ key }) => <td key={key}>{formatNumber(point[key])}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </details>;
}

// Mốc đầu có thể bao gồm hồ sơ từ trước khoảng chọn, không phải số phát sinh trong ngày.
function activityPoints(points) {
  return points.filter((point, i) => series.some(({ key }) => point[key] !== (points[i - 1]?.[key] ?? 0)));
}

function MilestoneSummary({ point, totalUnits }) {
  const comparable = totalUnits > 0 && series.every(({ key }) => point[key] <= totalUnits);
  return <figure className={styles.snapshot} aria-label="So sánh các mốc xử lý hồ sơ">
    {comparable && <div className={styles.rings} aria-hidden="true">
      <svg viewBox="0 0 240 240" fill="none" strokeWidth="15">
        {series.map(({ key, color }, index) => {
          const radius = 109 - index * 22;
          const percent = percentOf(point[key], totalUnits);
          return <g key={key} transform="rotate(-90 120 120)">
            <circle cx="120" cy="120" r={radius} stroke={color} opacity=".12" />
            {percent > 0 && <circle cx="120" cy="120" r={radius} stroke={color} pathLength="100"
              strokeLinecap={percent > 96 || percent < 4 ? "butt" : "round"} strokeDasharray={`${percent} 100`} />}
          </g>;
        })}
      </svg>
      <div><strong>{formatNumber(totalUnits)}</strong>Hồ sơ</div>
    </div>}
    <figcaption>
      <div className={styles.summaryTitle}><CalendarOutlined /> Lũy kế đến {label(point.date)}</div>
      {series.map(({ key, name, color, icon: Icon }) => <div className={styles.milestone} key={key} style={{ "--series": color }}>
        <span className={styles.milestoneIcon} aria-hidden="true"><Icon /></span>
        <span>{name}</span>
        <strong>{formatNumber(point[key])}</strong>
        {comparable && <span className={styles.milestoneShare}>{formatNumber(percentOf(point[key], totalUnits))}%</span>}
      </div>)}
    </figcaption>
  </figure>;
}

// Lấy mẫu theo thứ tự các mốc, giữ mốc đầu và cuối. Bảng vẫn có đủ từng ngày.
function useMilestones(points, plot) {
  const [capacity, setCapacity] = useState(7);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (width) setCapacity(Math.max(7, Math.min(16, Math.floor(width / 54))));
    });
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, [plot]);
  if (points.length <= capacity) return points;
  return Array.from({ length: capacity }, (_, i) => points[Math.round(i * (points.length - 1) / (capacity - 1))]);
}

function Plot({ points, dayCount }) {
  const plot = useRef(null);
  const dates = useMilestones(points, plot);
  const [selected, setSelected] = useState(null);
  const [hovered, setHovered] = useState(null);
  const current = dates.find((point) => point.date === (hovered ?? selected)) ?? dates.at(-1);
  const changing = series.filter(({ key }) => dates[0][key] !== dates.at(-1)[key]);
  const showLine = changing.length > 1 && changing.includes(series[2]);
  const bars = showLine ? changing.filter(({ key }) => key !== "finalizedAt") : changing;
  const peak = Math.max(...changing.map(({ key }) => dates.at(-1)[key]));
  const step = Math.max(1, Math.ceil(peak / 5));
  const ticks = Math.max(1, Math.ceil(peak / step));
  const height = (value) => value / (step * ticks) * 100;
  const x = (index) => (index + 0.5) / dates.length * 100;
  const y = (point) => 100 - height(point.finalizedAt);
  const line = dates.map((point, i) => {
    if (!i) return `M${x(i)} ${y(point)}`;
    const mid = x(i - 0.5);
    return `C${mid} ${y(dates[i - 1])} ${mid} ${y(point)} ${x(i)} ${y(point)}`;
  }).join(" ");

  return (
    <div className={styles.withSummary}>
      <figure className={styles.trend} aria-label={showLine ? "Biểu đồ cột và đường tiến độ hồ sơ lũy kế" : "Biểu đồ cột tiến độ hồ sơ lũy kế"}>
        <figcaption className={styles.legend}>
          {changing.map(({ key, color, name }) => <span key={key} style={{ "--series": color }}>
            <i className={showLine && key === "finalizedAt" ? styles.lineKey : styles.barKey} />{name}
          </span>)}
        </figcaption>
        <div className={styles.plot} ref={plot} onMouseLeave={() => setHovered(null)}>
          {Array.from({ length: ticks + 1 }, (_, i) => <div key={i} className={styles.tick}
            style={{ bottom: height(i * step) + "%" }} aria-hidden="true"><span>{formatNumber(i * step)}</span></div>)}
          {dates.map((point) => <button type="button" key={point.date}
            className={styles.day} aria-pressed={current === point}
            aria-label={`${label(point.date)}: ${series.map(({ key, name }) => name + ": " + point[key]).join(", ")}`}
            onMouseEnter={() => setHovered(point.date)}
            onFocus={() => { setHovered(null); setSelected(point.date); }}
            onClick={() => setSelected(point.date)}>
            {bars.map(({ key, color }) => <span key={key} className={styles.bar} style={{ height: height(point[key]) + "%", "--series": color }} />)}
            {showLine && <i className={styles.marker} style={{ bottom: height(point.finalizedAt) + "%" }} />}
            <span className={styles.dayLabel}>{label(point.date).slice(0, 5)}</span>
          </button>)}
          {showLine && <svg className={styles.line} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={line} vectorEffect="non-scaling-stroke" stroke="white" strokeWidth="6" fill="none" />
            <path d={line} vectorEffect="non-scaling-stroke" stroke="var(--orange)" strokeWidth="3" fill="none" />
          </svg>}
        </div>
        {dates.length < dayCount && <small>Hiển thị {dates.length} mốc theo thứ tự thời gian. Bảng bên dưới có đủ {dayCount} ngày.</small>}
      </figure>
      <aside className={styles.summaryPanel} aria-label="Tóm tắt tiến độ theo ngày">
        <div className={styles.summaryTitle}><CalendarOutlined /> Lũy kế đến {label(current.date)}</div>
        {series.map(({ key, color, name }) => <div key={key} className={styles.metric} style={{ "--series": color }}>
          <span><i className={styles.dot} />{name}</span><strong>{formatNumber(current[key])}</strong>
        </div>)}
      </aside>
    </div>
  );
}

export default function ProgressTrend({ periodId, active, refresh, totalUnits, closed = false }) {
  const [selection, setRange] = useState();
  const range = selection ?? (closed ? "all" : "7d");
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!active || !periodId) return;
    const controller = new AbortController();
    setData(null);
    dashboardService.trend(periodId, range, controller.signal).then((value) => {
      if (!controller.signal.aborted) setData(value);
    }).catch(() => {
      if (!controller.signal.aborted) setData({ error: true });
    });
    return () => controller.abort();
  }, [periodId, range, active, retry, refresh]);

  const points = data?.points ?? [];
  const milestones = activityPoints(points);
  const last = points.at(-1);
  const title = closed && range === "all" ? "Tổng kết kỳ đánh giá" : "Tiến độ xử lý hồ sơ";
  return <Card>
    <div className={styles.chartHeader}>
      <div>
        <h3>{title}</h3>
        {data?.updatedAt && <span>Cập nhật: {new Date(data.updatedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</span>}
      </div>
      <Segmented aria-label="Khoảng thời gian thống kê" options={[
        { value: "7d", label: "7 ngày" }, { value: "30d", label: "30 ngày" }, { value: "all", label: "Cả kỳ" },
      ]} value={range} onChange={setRange} />
    </div>
    {!data ? <div className={styles.loading}><Spin /></div>
      : data.error ? <Alert type="error" title="Không tải được tiến độ"
        action={<Button onClick={() => setRetry((n) => n + 1)}>Thử lại</Button>} />
      : !points.length ? <Empty description="Chưa có ngày tự chấm. Chọn kỳ đã mở để xem tiến độ." />
      : <>
        {milestones.length > 1 ? <Plot points={milestones} dayCount={points.length} />
          : milestones.length === 1 ? <MilestoneSummary point={last} totalUnits={totalUnits} />
          : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa ghi nhận hồ sơ tự nộp, thẩm định hoặc chốt." />}
        <DailyTable points={points} />
      </>}
  </Card>;
}
