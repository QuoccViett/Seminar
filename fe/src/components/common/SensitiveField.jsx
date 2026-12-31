import { useState } from "react";
import { Button, Input, Tooltip, Typography } from "antd";
import { EyeInvisibleOutlined, EyeOutlined } from "@ant-design/icons";

export const MASKED_VALUE = "******";

/** Hiển thị thông tin nhạy cảm dưới dạng dấu *** ở lần xem đầu và cho bật/tắt bằng biểu tượng con mắt. */
export function SensitiveText({ value, empty = "—", label = "thông tin nhạy cảm", code = false, nowrap = false }) {
  const [state, setState] = useState({ value, revealed: false });
  const revealed = state.value === value && state.revealed;
  const text = value == null ? "" : String(value).trim();
  if (!text) return empty;
  const toggleLabel = revealed ? `Ẩn ${label}` : `Hiện ${label}`;
  const display = revealed ? text : MASKED_VALUE;
  return (
    <span className={nowrap ? "sensitive-field sensitive-field-nowrap" : "sensitive-field"}>
      {code ? (
        <Typography.Text code className="sensitive-field-value">
          {display}
        </Typography.Text>
      ) : (
        <span className="sensitive-field-value">{display}</span>
      )}
      <Tooltip title={toggleLabel}>
        <Button
          type="text"
          size="small"
          className="sensitive-toggle"
          icon={revealed ? <EyeInvisibleOutlined /> : <EyeOutlined />}
          aria-label={toggleLabel}
          aria-pressed={revealed}
          onClick={(event) => {
            event.stopPropagation();
            setState({ value, revealed: !revealed });
          }}
        />
      </Tooltip>
    </span>
  );
}

/** Ô nhập dữ liệu nhạy cảm: giá trị có sẵn được che bằng dấu *** đến khi nhấn con mắt; giữ nguyên giá trị thật trong Form. */
export function SensitiveInput({ value, onChange, label = "thông tin nhạy cảm", resetKey, readOnly, ...props }) {
  const [state, setState] = useState({ key: resetKey, revealed: false });
  const revealed = state.key === resetKey && state.revealed;
  const hasValue = Boolean(value != null && String(value).length > 0);
  const masked = !revealed && hasValue;
  const toggleLabel = revealed ? `Ẩn ${label}` : `Hiện ${label}`;

  return (
    <Input
      {...props}
      type="text"
      value={masked ? MASKED_VALUE : (value ?? "")}
      readOnly={readOnly || masked}
      onChange={
        masked
          ? undefined
          : (event) => {
              if (!revealed) setState({ key: resetKey, revealed: true });
              onChange?.(event);
            }
      }
      suffix={
        hasValue ? (
          <Tooltip title={masked ? `Nhấn để xem và chỉnh sửa ${label}` : toggleLabel}>
            <Button
              type="text"
              size="small"
              className="sensitive-toggle"
              icon={revealed ? <EyeInvisibleOutlined /> : <EyeOutlined />}
              aria-label={toggleLabel}
              aria-pressed={revealed}
              onClick={(event) => {
                event.stopPropagation();
                setState({ key: resetKey, revealed: !revealed });
              }}
            />
          </Tooltip>
        ) : (
          <span aria-hidden="true" />
        )
      }
    />
  );
}
