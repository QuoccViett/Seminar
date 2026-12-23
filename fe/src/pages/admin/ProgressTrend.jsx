import { useEffect, useState } from "react";
import { Alert, Button, Card, Empty, Select, Spin } from "antd";
import { dashboardService } from "../../services/dashboardService";

const series = [
  ["submittedAt", "Đơn vị tự nộp", "#1759ae", ""],
  ["firstReviewedAt", "Đã thẩm định lần đầu", "#824523", "10 4"],
  ["finalizedAt", "Đã chốt", "#067054", "2 5"],
];
const label = (date) => date.split("-").reverse().join("/");

function Plot({ points }) {
  const max = Math.max(1, ...points.flatMap((p) => series.map(([key]) => p[key])));
  const step = Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const x = (i) => (points.length === 1 ? 360 : 54 + (i * 622) / (points.length - 1));
  const y = (n) => 201 - (175 * n) / top;
  return (
    <>
      <div className="trend-legend">
        {series.map(([key, name, color, dash]) => (
          <span key={key}>
            <svg aria-hidden="true" width="36" height="12">
              <path d="M0 6H36" strokeWidth="3" stroke={color} strokeDasharray={dash} />
            </svg>{" "}
            {name}
          </span>
        ))}
      </div>
      <svg viewBox="0 0 730 238" width="100%" role="img" aria-label="Số hồ sơ lũy kế. Xem bảng số liệu bên dưới.">
        {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((n) => (
          <g key={n}>
            <path d={`M50 ${y(n)}H680`} stroke="#bccadb" />
            <text x="44" textAnchor="end" y={y(n) + 5}>
              {n}
            </text>
          </g>
        ))}
        {series.map(([key, name, color, dash], index) => (
          <g key={key} stroke={color}>
            <polyline
              fill="none"
              strokeWidth={4 - index}
              strokeDasharray={dash}
              points={points.map((p, i) => x(i) + "," + y(p[key])).join(" ")}
            />
            {points.map((p, i) => (
              <circle key={p.date} cx={x(i)} cy={y(p[key])} r={points.length > 60 ? 2 : 5 - index} fill={color}>
                <title>
                  {label(p.date)} · {name}: {p[key]}
                </title>
              </circle>
            ))}
          </g>
        ))}
        {points.map(
          (p, i) =>
            i % Math.ceil(points.length / 6) === 0 && (
              <text key={p.date} x={x(i)} y="227" textAnchor="middle">
                {label(p.date)}
              </text>
            ),
        )}
      </svg>
      <details>
        <summary>Bảng số liệu theo ngày</summary>
        <div className="trend-table" tabIndex={0} role="region" aria-label="Số hồ sơ theo ngày">
          <table>
            <thead>
              <tr>
                <th>Ngày</th>
                {series.map(([key, name]) => (
                  <th key={key}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.date}>
                  <th scope="row">{label(p.date)}</th>
                  {series.map(([key]) => (
                    <td key={key}>{p[key]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p>Số lũy kế ghi nhận mỗi mốc một lần, không tính tự khóa là tự nộp. Thẻ phía trên phản ánh trạng thái hiện tại.</p>
    </>
  );
}

export default function ProgressTrend({ periodId, active, refresh }) {
  const [range, setRange] = useState("7d");
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!active || !periodId) return;
    const controller = new AbortController();
    setData(null);
    dashboardService
      .trend(periodId, range, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setData({ error: true });
      });
    return () => controller.abort();
  }, [periodId, range, active, retry, refresh]);
  return (
    <Card title="Tiến độ xử lý hồ sơ theo ngày">
      <div className="trend-legend">
        <Select
          aria-label="Khoảng thời gian thống kê"
          value={range}
          onChange={setRange}
          options={[
            { value: "7d", label: "7 ngày" },
            { value: "30d", label: "30 ngày" },
            { value: "all", label: "Cả kỳ" },
          ]}
        />
        {data?.updatedAt && (
          <span>Cập nhật: {new Date(data.updatedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</span>
        )}
      </div>
      {!data ? (
        <Spin />
      ) : data.error ? (
        <Alert
          type="error"
          title="Không tải được tiến độ"
          action={<Button onClick={() => setRetry((n) => n + 1)}>Thử lại</Button>}
        />
      ) : !data.points.length ? (
        <Empty description="Chưa có ngày tự chấm. Chọn kỳ đã mở để xem tiến độ." />
      ) : (
        <Plot points={data.points} />
      )}
    </Card>
  );
}
