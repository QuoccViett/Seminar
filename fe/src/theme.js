/** Màu giao diện dùng chung; màu xếp loại vẫn lấy từ cấu hình từng kỳ */
export const palette = {
  primary: "#3563A9", primaryHover: "#2C528E", background: "#F3F5F7", surface: "#FFFFFF",
  section: "#EAF0F7", selected: "#D8E5F5", tableHeader: "#E4E9EE", border: "#D5DCE5",
  text: "#253247", muted: "#475569", neutral: "#F1F3F5",
  // Viền điều khiển cần tương phản cả với nền trắng bên trong và nền nhạt bên ngoài.
  inputBorder: "#6E7F96", tableBorder: "#CBD3DE",
  success: "#2F7D50", successBg: "#EAF5EE", warning: "#855A00", warningBg: "#FFF4DA",
  error: "#B33D3D", errorHover: "#972F2F", errorBg: "#FCEDEC",
  successBorder: "#C5DECE", warningBorder: "#EAD9AA", errorBorder: "#EAC8C8",
};

// CSS và Ant Design cùng đọc palette này; không duy trì một bảng mã màu thứ hai.
export const themeVariables = Object.fromEntries(Object.entries(palette).map(([name, value]) => [
  `--app-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, value,
]));

export const appTheme = {
  token: {
    motion: !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    colorPrimary: palette.primary, colorPrimaryHover: palette.primaryHover, colorPrimaryActive: palette.primaryHover,
    colorInfo: palette.primary, colorInfoText: palette.primary, colorInfoBg: palette.section, colorInfoBorder: palette.selected,
    colorSuccess: palette.success, colorSuccessText: palette.success, colorSuccessBg: palette.successBg, colorSuccessBorder: palette.successBorder,
    colorWarning: palette.warning, colorWarningText: palette.warning, colorWarningBg: palette.warningBg, colorWarningBorder: palette.warningBorder,
    colorError: palette.error, colorErrorHover: palette.errorHover, colorErrorActive: palette.errorHover, colorErrorText: palette.error, colorErrorBg: palette.errorBg, colorErrorBorder: palette.errorBorder,
    colorBgLayout: palette.background, colorBgContainer: palette.surface,
    colorText: palette.text, colorTextSecondary: palette.muted, colorTextDescription: palette.muted,
    colorTextTertiary: palette.muted, colorTextQuaternary: palette.muted, colorTextPlaceholder: palette.muted,
    colorTextDisabled: palette.muted, colorIcon: palette.muted, colorIconHover: palette.primary,
    colorLink: palette.primary, colorLinkHover: palette.primaryHover, colorLinkActive: palette.primaryHover,
    colorBorder: palette.border, colorBorderSecondary: palette.border, borderRadius: 8,
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    fontSize: 16, fontSizeSM: 14, fontSizeLG: 18, lineHeight: 1.55,
    controlHeight: 44, controlHeightLG: 44, controlHeightSM: 40,
    controlOutline: palette.primary, controlOutlineWidth: 2,
    fontSizeHeading1: 39, fontSizeHeading2: 31, fontSizeHeading3: 25, fontSizeHeading4: 21, fontSizeHeading5: 17,
  },
  components: {
    Card: { headerBg: palette.section },
    Table: { headerBg: palette.tableHeader, headerColor: palette.text, borderColor: palette.tableBorder, rowHoverBg: palette.section, rowSelectedBg: palette.selected, rowSelectedHoverBg: palette.selected },
    Menu: { itemHeight: 48, itemSelectedBg: palette.selected, itemSelectedColor: palette.primary, itemHoverBg: palette.tableHeader, itemHoverColor: palette.primaryHover, itemColor: palette.text },
    Button: { defaultColor: palette.text, defaultBg: palette.surface, defaultBorderColor: palette.inputBorder, primaryShadow: "none", dangerShadow: "none" },
    Input: { colorBorder: palette.inputBorder, activeBorderColor: palette.primary, hoverBorderColor: palette.primaryHover },
    InputNumber: { colorBorder: palette.inputBorder, activeBorderColor: palette.primary, hoverBorderColor: palette.primaryHover },
    Select: { colorBorder: palette.inputBorder, optionSelectedBg: palette.selected, optionSelectedColor: palette.primary, optionActiveBg: palette.section },
    DatePicker: { colorBorder: palette.inputBorder, activeBorderColor: palette.primary, hoverBorderColor: palette.primaryHover },
    Checkbox: { colorBorder: palette.inputBorder },
    Radio: { colorBorder: palette.inputBorder },
    Progress: { defaultColor: palette.primary, remainingColor: palette.tableHeader },
    Tag: { defaultBg: palette.neutral, defaultColor: palette.muted },
  },
};
