import { useState } from "react";
import { Alert, Button, Form, Input } from "antd";
import { CheckCircleFilled, LockOutlined, UserOutlined } from "@ant-design/icons";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/features/auth/AuthContext";

interface LoginValues {
  username: string;
  password: string;
}

const HIGHLIGHTS = [
  "四库联动检索：QA、说明书、商品与医药典籍",
  "医药安全红线：特殊人群自动锁定原文摘录",
  "运营闭环：商品推荐、数据分析与 AI 质检",
];

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const from = (location.state as { from?: string } | null)?.from ?? "/home";

  const onFinish = async (values: LoginValues) => {
    setSubmitting(true);
    setError(null);
    try {
      await login(values.username.trim(), values.password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        background: "var(--color-surface)",
      }}
    >
      {/* 左侧 MongoDB 深墨青品牌面板 */}
      <div
        style={{
          flex: "0 0 44%",
          maxWidth: 560,
          minWidth: 360,
          background: "var(--color-brand-teal-deep)",
          color: "var(--color-on-dark)",
          padding: "48px 44px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          borderRight: "1px solid var(--color-hairline-dark)",
          position: "relative",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: -120,
            right: -120,
            width: 320,
            height: 320,
            borderRadius: "50%",
            background: "radial-gradient(circle, rgba(0,237,100,0.16) 0%, rgba(0,237,100,0) 70%)",
            pointerEvents: "none",
          }}
        />

        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 44 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 10,
                background: "var(--color-brand-green)",
                color: "var(--color-brand-teal-deep)",
                fontSize: 18,
                fontWeight: 800,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              森
            </div>
            <div className="csw-heading" style={{ fontSize: 17, fontWeight: 600, color: "#FFFFFF", letterSpacing: 0.3 }}>
              客服智能工作台
            </div>
          </div>

          <h1
            style={{
              fontSize: 32,
              lineHeight: 1.32,
              fontWeight: 700,
              margin: "0 0 28px",
              color: "#FFFFFF",
              letterSpacing: 0.2,
            }}
          >
            有据可查的
            <br />
            <span style={{ color: "var(--color-brand-green)" }}>医药健康</span> 客服协同中枢
          </h1>

          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {HIGHLIGHTS.map((item) => (
              <div key={item} style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13.5, lineHeight: 1.6, color: "#D6E0E6" }}>
                <CheckCircleFilled style={{ color: "var(--color-brand-green)", marginTop: 4, flexShrink: 0 }} />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>

        <div
          style={{
            paddingTop: 20,
            borderTop: "1px solid var(--color-hairline-dark)",
            display: "flex",
            justifyContent: "space-between",
            fontSize: 12,
            color: "var(--color-stone)",
          }}
        >
          <span>本地 SQLite 数据闭环</span>
          <span style={{ color: "var(--color-brand-green)", fontFamily: "var(--font-code-md)" }}>SYSTEM READY</span>
        </div>
      </div>

      {/* 右侧纯净亮白登录区 */}
      <div
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 32,
        }}
      >
        <div style={{ width: "100%", maxWidth: 400 }}>
          <div style={{ marginBottom: 20 }}>
            <h2 style={{ fontSize: 24, fontWeight: 700, color: "var(--color-ink)", margin: 0 }}>账号登录</h2>
          </div>

          <div
            style={{
              background: "var(--color-canvas)",
              border: "1px solid var(--color-hairline)",
              borderTop: "3px solid var(--color-brand-green-dark)",
              borderRadius: 12,
              padding: 28,
              boxShadow: "0 4px 16px rgba(0, 30, 43, 0.04)",
            }}
          >
            {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 18 }} />}

            <Form layout="vertical" onFinish={onFinish} requiredMark={false} autoComplete="off">
              <Form.Item name="username" label="工号 / 账号" rules={[{ required: true, message: "请输入账号" }]}>
                <Input
                  prefix={<UserOutlined style={{ color: "var(--color-stone)" }} />}
                  placeholder="例如 A000 或 A001"
                  size="large"
                />
              </Form.Item>
              <Form.Item name="password" label="登录密码" rules={[{ required: true, message: "请输入密码" }]}>
                <Input.Password
                  prefix={<LockOutlined style={{ color: "var(--color-stone)" }} />}
                  placeholder="请输入密码"
                  size="large"
                />
              </Form.Item>
              <Button type="primary" htmlType="submit" size="large" block loading={submitting} style={{ height: 44, marginTop: 4 }}>
                进入工作台
              </Button>
            </Form>
          </div>

          <div
            style={{
              marginTop: 18,
              padding: "10px 14px",
              borderRadius: 8,
              background: "var(--color-surface-soft)",
              border: "1px solid var(--color-hairline-soft)",
              fontSize: 12,
              color: "var(--color-steel)",
              lineHeight: 1.75,
            }}
          >
            <div>
              初始账号：<code style={{ fontFamily: "var(--font-code-md)", color: "var(--color-ink)" }}>A000</code>（管理人员）、
              <code style={{ fontFamily: "var(--font-code-md)", color: "var(--color-ink)" }}>A001～A003</code>（客服）
            </div>
            <div>
              初始密码：<code style={{ fontFamily: "var(--font-code-md)", color: "var(--color-ink)" }}>Csw@2026</code>，首次登录后请尽快修改
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
