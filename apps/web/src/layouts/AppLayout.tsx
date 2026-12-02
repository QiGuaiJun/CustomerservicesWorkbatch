import { useEffect, useMemo, useState } from "react";
import { Avatar, Dropdown, Layout, Menu, Space, Tag } from "antd";
import type { MenuProps } from "antd";
import { LogoutOutlined } from "@ant-design/icons";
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
    <Layout style={{ minHeight: "100vh" }}>
      <Sider width={216} theme="light" style={{ borderRight: "1px solid #eef0f3", position: "sticky", top: 0, height: "100vh", overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "16px 20px 12px" }}>
          <div style={{ width: 26, height: 26, borderRadius: 6, background: "#185FA5", color: "#fff", fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center" }}>
            客
          </div>
          <div style={{ lineHeight: 1.2 }}>
            <div style={{ fontSize: 14, fontWeight: 500 }}>客服智能工作台</div>
            <div style={{ fontSize: 11, color: "#8b95a5" }}>知识驱动 · V1.0 原型</div>
          </div>
        </div>
        <Menu
          mode="inline"
          selectedKeys={selected}
          items={NAV_ITEMS}
          onClick={({ key }) => navigate(key)}
          style={{ borderInlineEnd: "none", paddingBottom: 16 }}
        />
      </Sider>

      <Layout>
        <Header
          style={{
            height: 56,
            padding: "0 24px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottom: "1px solid #eef0f3",
          }}
        >
          <div style={{ fontSize: 15, fontWeight: 500 }}>{title}</div>
          <Space size={16}>
            <Tag color={overview && overview.pendingExport > 0 ? "processing" : "success"} style={{ marginInlineEnd: 0 }}>
              {overview?.lastSyncAt ? `上次导出 ${overview.lastSyncAt}` : "尚未导出"} · 待导出{" "}
              {overview?.pendingExport ?? 0}
            </Tag>
            <Dropdown
              menu={{
                items: [{ key: "logout", icon: <LogoutOutlined />, label: "退出登录" }],
                onClick: ({ key }) => {
                  if (key === "logout") {
                    void logout().then(() => navigate("/login", { replace: true }));
                  }
                },
              }}
              placement="bottomRight"
            >
              <Space style={{ cursor: "pointer" }} size={8}>
                <Avatar size={26} style={{ background: "#E6F1FB", color: "#185FA5", fontSize: 12 }}>
                  {(agent?.name ?? "?").slice(0, 1)}
                </Avatar>
                <span style={{ fontSize: 13, color: "#5f6b7a" }}>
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
