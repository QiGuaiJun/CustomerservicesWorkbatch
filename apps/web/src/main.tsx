import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App as AntApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import App from "./App";
import { AuthProvider } from "./features/auth/AuthContext";
import "./styles/global.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        token: {
          colorPrimary: "#00684A",
          colorInfo: "#00684A",
          colorInfoBg: "#E3FCEF",
          colorInfoBorder: "#9CE0BC",
          colorSuccess: "#00874E",
          colorSuccessBg: "#E8F8F0",
          colorSuccessBorder: "#A3E0C2",
          colorWarning: "#7A5418",
          colorWarningBg: "#FFF8E0",
          colorWarningBorder: "#F0D590",
          colorLink: "#00684A",
          colorLinkHover: "#00523A",
          colorText: "#001E2B",
          colorTextSecondary: "#2C3E4A",
          colorTextTertiary: "#4D5F6E",
          colorTextQuaternary: "#697B8A",
          colorTextDescription: "#4D5F6E",
          colorTextPlaceholder: "#6C7C89",
          colorBgLayout: "#F9FBFA",
          colorBgContainer: "#FFFFFF",
          colorBorder: "#E1E5E8",
          colorBorderSecondary: "#ECEFF1",
          borderRadius: 8,
          fontSize: 14,
          fontFamily:
            '"Noto Sans SC", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          fontFamilyCode: '"JetBrains Mono", "Cascadia Mono", "Source Code Pro", Consolas, monospace',
        },
        components: {
          Layout: {
            headerBg: "#FFFFFF",
            siderBg: "#001E2B",
            bodyBg: "#F9FBFA",
          },
          Button: {
            primaryShadow: "none",
            fontWeight: 500,
          },
          Card: {
            headerFontSize: 14,
            borderRadiusLG: 10,
          },
          Tag: {
            borderRadiusSM: 6,
          },
          Tabs: {
            inkBarColor: "#00684A",
            itemActiveColor: "#00684A",
            itemSelectedColor: "#00684A",
          },
        },
      }}
    >
      <AntApp>
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>,
);
