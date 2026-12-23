export const formatNumber = (value) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(value ?? 0);
export const formatScore = (value) => value == null ? "Chưa có kết quả" : formatNumber(value);
export const formatDate = (value) => value ? new Date(value).toLocaleString("vi-VN") : "—";
export const matchesName = (name, search) => {
  const normalize = (value) => (value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/gi, "d").toLocaleLowerCase("vi");
  return normalize(name).includes(normalize(search.trim()));
};
export const percentOf = (value, total) => total ? value / total * 100 : 0;
