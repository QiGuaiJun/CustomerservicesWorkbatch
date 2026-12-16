import { useEffect, useMemo, useState } from "react";
import { Avatar, Dropdown, Layout, Menu, Space, Tag } from "antd";
import type { MenuProps } from "antd";
import { LogoutOutlined, UserOutlined } from "@ant-design/icons";
import {
  BarChartOutlined,
  BookOutlined,
  CloudServerOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  HomeOutlined,
  MessageOutlined,
  ReadOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  ShoppingOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { AGENT_ROLE_LABEL, type OverviewMetrics } from "@csw/shared";
import { api } from "@/features/api/client";
import { useAuth } from "@/features/auth/AuthContext";

const { Sider, Header, Content } = Layout;

const NAV_ITEMS: MenuProps["items"] = [
  { key: "/home", icon: <HomeOutlined />, label: "首页" },
  {
    type: "group",
    label: "客服业务",
    children: [
      { key: "/ask", icon: <MessageOutlined />, label: "智能问答" },
      { key: "/consultations", icon: <FileTextOutlined />, label: "咨询记录" },
      { key: "/products", icon: <ShoppingOutlined />, label: "商品推荐" },
    ],
  },
  {
    type: "group",
    label: "知识管理",
    children: [
      { key: "/qa", icon: <BookOutlined />, label: "QA 知识库" },
      { key: "/knowledge/product", icon: <DatabaseOutlined />, label: "产品知识库" },
      { key: "/knowledge/medical", icon: <ReadOutlined />, label: "医药知识库" },
    ],
  },
  {
    type: "group",
    label: "运营管理",
    children: [
      { key: "/analytics", icon: <BarChartOutlined />, label: "客服数据分析" },
      { key: "/quality", icon: <SafetyCertificateOutlined />, label: "AI 质检" },
    ],
  },
  {
    type: "group",
    label: "系统管理",
    children: [
      { key: "/data", icon: <CloudServerOutlined />, label: "数据中心" },
      { key: "/settings", icon: <SettingOutlined />, label: "系统设置" },
      { key: "/team", icon: <TeamOutlined />, label: "人员与权限" },
    ],
  },
];

const TITLES: Record<string, string> = {
  "/home": "工作台首页",
  "/ask": "智能问答中心",
  "/qa": "QA 知识管理",
  "/consultations": "咨询记录",
  "/products": "商品推荐",
  "/knowledge/product": "产品知识库",
  "/knowledge/medical": "医药知识库",
  "/analytics": "客服数据分析",
  "/quality": "AI 质检",
  "/data": "数据中心",
  "/settings": "系统设置",
  "/team": "人员与权限",
};

export default function AppLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const selected = useMemo(() => [location.pathname], [location.pathname]);
  const title = TITLES[location.pathname] ?? "工作台";
  const { agent, logout } = useAuth();
  const [overview, setOverview] = useState<OverviewMetrics | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .overview()
      .then((data) => {
        if (alive) setOverview(data);
      })
      .catch(() => {
        // 顶部状态条属于弱信息，失败时静默，不打断页面加载
      });
    return () => {
      alive = false;
    };
  }, [location.pathname]);

  return (
    <Layout style={{ minHeight: "100vh", background: "var(--color-surface)" }}>
      <Sider
        width={224}
        theme="dark"
        className="mdb-sider"
        style={{ position: "sticky", top: 0, height: "100vh", overflowY: "auto" }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "16px 18px 14px",
            borderBottom: "1px solid var(--color-hairline-dark)",
            marginBottom: 8,
          }}
        >
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: "var(--color-brand-green)",
              color: "var(--color-brand-teal-deep)",
              fontSize: 15,
              fontWeight: 800,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            森
          </div>
          <div style={{ lineHeight: 1.25 }}>
            <div className="csw-heading" style={{ fontSize: 15, fontWeight: 600, color: "#FFFFFF", letterSpacing: 0.2 }}>
              客服智能工作台
            </div>
          </div>
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={selected}
          items={NAV_ITEMS}
          onClick={({ key }) => navigate(key)}
          style={{ borderInlineEnd: "none", paddingBottom: 20 }}
        />
      </Sider>

      <Layout style={{ background: "var(--color-surface)" }}>
        <Header
          style={{
            height: 56,
            padding: "0 24px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "var(--color-canvas)",
            borderBottom: "1px solid var(--color-hairline)",
          }}
        >
          <Space size={10}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: "var(--color-brand-green)",
                display: "inline-block",
                boxShadow: "0 0 0 3px var(--color-surface-feature)",
              }}
            />
            <h1 className="csw-page-title">{title}</h1>
          </Space>
          <Space size={16}>
            <Tag
              style={{
                marginInlineEnd: 0,
                background: overview && overview.pendingExport > 0 ? "var(--color-semantic-warning-bg)" : "var(--color-surface-feature)",
                color: overview && overview.pendingExport > 0 ? "var(--color-semantic-warning-text)" : "var(--color-brand-green-dark)",
                borderColor: overview && overview.pendingExport > 0 ? "#F2DFB6" : "var(--color-brand-green-soft)",
                fontWeight: 500,
              }}
            >
              {overview?.lastSyncAt ? `上次导出 ${overview.lastSyncAt}` : "尚未导出"} · 待导出{" "}
              {overview?.pendingExport ?? 0}
            </Tag>
            <Dropdown
              trigger={["click", "hover"]}
              menu={{
                items: [
                  { key: "profile", icon: <UserOutlined />, label: "修改个人信息" },
                  { type: "divider" },
                  { key: "logout", icon: <LogoutOutlined />, label: "退出登录" },
                ],
                onClick: ({ key }) => {
                  if (key === "profile") {
                    navigate("/team?tab=profile");
                  } else if (key === "logout") {
                    void logout().then(() => navigate("/login", { replace: true }));
                  }
                },
              }}
              placement="bottomRight"
            >
              <Space style={{ cursor: "pointer" }} size={8}>
                <Avatar
                  size={28}
                  src={agent?.avatar || undefined}
                  style={{
                    background: "var(--color-brand-teal-deep)",
                    color: "var(--color-brand-green)",
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  {(agent?.name ?? "?").slice(0, 1)}
                </Avatar>
                <span style={{ fontSize: 13, color: "var(--color-slate)", fontWeight: 500 }}>
                  {agent?.name ?? "未登录"}
                  {agent ? ` · ${AGENT_ROLE_LABEL[agent.role]}` : ""}
                </span>
              </Space>
            </Dropdown>
          </Space>
        </Header>
        <Content style={{ padding: 20 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
