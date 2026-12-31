import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Avatar, Badge, Breadcrumb, Button, Dropdown, Layout, Menu, Space, Typography } from "antd";
import { BellOutlined, DashboardOutlined, FileTextOutlined, LogoutOutlined, MenuFoldOutlined, MenuUnfoldOutlined, UserOutlined } from "@ant-design/icons";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import UsageRequirements from "../components/common/UsageRequirements";
import { getUnreadCount } from "../services/notificationService";
import styles from "./UnitLayout.module.css";
import { startVisiblePolling } from "../services/visiblePolling";
import BackToTop from "../components/common/BackToTop";

const { Header, Sider, Content } = Layout;

/** Khung UNIT có sidebar riêng, chỉ hiển thị các trang mà vai trò này được phép truy cập */
export default function UnitLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const contentRef = useRef(null);
  const [help, setHelp] = useState(false);
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  /** Đưa vùng nội dung về đầu trang khi chuyển sang chức năng khác để không giữ vị trí cuộn của trang trước. */
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content) {
      content.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
      content.scrollTop = 0;
      content.scrollLeft = 0;
    }
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const result = await getUnreadCount();
        if (active) setUnreadCount(result.count);
      } catch { return false; }
    };
    const stop = startVisiblePolling(refresh, { intervalMs: 30000, events: ["notifications:changed"] });
    return () => {
      active = false;
      stop();
    };
  }, [location.pathname]);

  const currentTitle = location.pathname.includes("notifications") ? "Hộp thư thông báo"
    : location.pathname.includes("profile") ? "Hồ sơ cá nhân"
      : location.pathname.includes("records") ? "Hồ sơ tự chấm" : "Tổng quan";
  const menuItems = [
    { key: "/unit/dashboard", icon: <DashboardOutlined />, label: "Tổng quan" },
    { key: "/unit/records", icon: <FileTextOutlined />, label: "Hồ sơ tự chấm" },
    { key: "/unit/notifications", icon: <BellOutlined />, label: "Hộp thư thông báo" },
    { key: "/unit/profile", icon: <UserOutlined />, label: "Hồ sơ cá nhân" },
  ];
  const userMenu = {
    items: [
      { key: "password", label: "Đổi mật khẩu", onClick: () => navigate("/change-password") },
      ...(user?.vneidAvailable === false ? [] : [{ key: "vneid", label: "Định danh VNeID", onClick: () => navigate("/vneid-link") }]),
      ...(user?.mfaAvailable === false ? [] : [{ key: "security", label: "Xác thực hai bước", onClick: () => navigate("/security") }]),
      { key: "requirements", label: "Cấu hình sử dụng", onClick: () => setHelp(true) },
      { key: "logout", icon: <LogoutOutlined />, label: "Đăng xuất", onClick: () => logout() },
    ],
  };

  return <Layout className={styles.layoutContainer}>
    <a className="skip-link" href="#workspace-content">Đến nội dung chính</a>
      <Sider aria-label="Hệ Thống Đánh Giá Xếp Loại" trigger={null} collapsible collapsed={collapsed} breakpoint="lg" onBreakpoint={setCollapsed} width={280} collapsedWidth={64} className={styles.sider}>
      <div className={styles.siderHeader}>
        {!collapsed && <span className={styles.logoText}><span>Hệ Thống Đánh Giá</span><span>Xếp Loại</span></span>}
        <button aria-label={collapsed ? "Mở menu đơn vị" : "Thu gọn menu đơn vị"} aria-expanded={!collapsed} aria-controls="workspace-menu" className={styles.collapseBtn} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
        </button>
      </div>
      <Menu id="workspace-menu" theme="light" mode="inline" selectedKeys={[location.pathname]} items={menuItems} onClick={({ key }) => navigate(key)} />
    </Sider>

    <Layout className={styles.mainLayout}>
      <Header className={styles.header}>
        <Typography.Title level={1} style={{ margin: 0, fontSize: 21 }}>{currentTitle}</Typography.Title>
        <Space className={styles.headerActions}>
          <Badge count={unreadCount} size="small">
            <Button type="text" aria-label={`Mở hộp thư thông báo${unreadCount ? `, ${unreadCount} chưa đọc` : ""}`} onClick={() => navigate("/unit/notifications")} icon={<BellOutlined style={{ fontSize: 18, color: "var(--app-muted)" }} />} />
          </Badge>
          <Dropdown popupRender={menu => <nav aria-label="Tùy chọn tài khoản">{menu}</nav>} menu={userMenu} placement="bottomRight" trigger={["click"]}>
            <button className={styles.userInfo} aria-label={`Mở tùy chọn tài khoản: ${user?.fullName || user?.username || ""}`}>
              <Avatar size="small" icon={<UserOutlined />} />
              <span>{user?.fullName || user?.username}</span>
            </button>
          </Dropdown>
        </Space>
      </Header>
      <Content id="workspace-content" tabIndex={-1} ref={contentRef} className={styles.content}>
        <div className={styles.innerContent}>
          <UsageRequirements open={help} onClose={() => setHelp(false)} />
          <Breadcrumb items={[{ title: "Đơn vị" }, { title: currentTitle }]} style={{ marginBottom: 16 }} />
          <Outlet />
        </div>
      </Content>
      <BackToTop targetRef={contentRef} />
    </Layout>
  </Layout>;
}
