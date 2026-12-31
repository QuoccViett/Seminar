import { Result } from "antd";
import { Link } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";

/** Hiển thị lỗi tuyến bằng tiếng Việt và cung cấp đường về đúng vai trò đã xác thực
 * URL không tồn tại không giả thành đăng nhập lỗi, guard vẫn chặn các trang nghiệp vụ
 */
export default function StatusPage({ forbidden = false }) {
  const { user, loading } = useAuth();
  // Do not offer a destination until the role and refresh rotation have settled.
  if (loading) return <main role="status">Đang kiểm tra phiên…</main>;
  const home = user?.mustChangePassword ? "/change-password" : user?.vneidLinkRequired ? "/vneid-link" : user?.mfaEnrollmentRequired ? "/security" : user?.role === "ADMIN" ? "/admin/dashboard" : user ? "/unit/dashboard" : "/login";
  return <main><Result status={forbidden ? "403" : "404"} title={<h1 style={{fontSize:24}}>{forbidden ? "Bạn không có quyền truy cập trang này" : "Không tìm thấy trang được yêu cầu"}</h1>} subTitle="Vui lòng kiểm tra đường dẫn hoặc trở về trang chính" extra={<Link to={home}>Về trang chính</Link>} /></main>;
}
