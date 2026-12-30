import { expect, test } from "vitest";
import { appTheme, palette, themeVariables } from "../theme";

// WCAG sRGB: so sánh giá trị chưa làm tròn ở ngưỡng, tránh báo đạt sai tại 4.49.
function luminance(hex) {
  return [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
}
function contrast(foreground, background) {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

const surfaces = ["surface", "background", "section", "selected", "tableHeader", "neutral"];
test.each(surfaces.flatMap((background) => ["text", "muted", "primary", "primaryHover"].map((foreground) => [foreground, background])))("chữ %s trên %s đạt 4.5:1", (foreground, background) => {
  expect(contrast(palette[foreground], palette[background])).toBeGreaterThanOrEqual(4.5);
});

test.each(["success", "warning", "error"])("trạng thái %s trên nền cùng loại đạt 4.5:1", (tone) => {
  expect(contrast(palette[tone], palette[`${tone}Bg`])).toBeGreaterThanOrEqual(4.5);
});
test.each(["primary", "primaryHover", "error", "errorHover"])("chữ trắng trên nút %s đạt 4.5:1", (tone) => {
  expect(contrast(palette.surface, palette[tone])).toBeGreaterThanOrEqual(4.5);
});
test.each(surfaces)("viền nhập liệu, focus và dấu chọn trên %s đạt 3:1", (background) => {
  for (const foreground of ["inputBorder", "primary", "muted"]) {
    expect(contrast(palette[foreground], palette[background])).toBeGreaterThanOrEqual(3);
  }
});
test("CSS variables và Ant Design dùng cùng nguồn màu", () => {
  expect(themeVariables["--app-muted"]).toBe(appTheme.token.colorTextSecondary);
  expect(themeVariables["--app-input-border"]).toBe(appTheme.components.Input.colorBorder);
  expect(themeVariables["--app-warning"]).toBe(appTheme.token.colorWarning);
  expect(Object.keys(themeVariables)).toHaveLength(Object.keys(palette).length);
});
