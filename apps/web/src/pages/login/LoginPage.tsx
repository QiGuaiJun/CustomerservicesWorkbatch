import { useState } from "react";
import { Alert, Button, Card, Form, Input, Typography } from "antd";
import { LockOutlined, UserOutlined } from "@ant-design/icons";
import { useLocation, useNavigate } from "react-router-dom";
import { AGENT_ROLE_LABEL } from "@csw/shared";
import { useAuth } from "@/features/auth/AuthContext";

interface LoginValues {
  username: string;
  password: string;
}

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
        display: "grid",
        placeItems: "center",
        background: "#f5f7fa",
        padding: 24,
      }}
    >
      <div style={{ width: "100%", maxWidth: 400 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20, justifyContent: "center" }}>
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              background: "#185FA5",
              color: "#fff",
              fontSize: 16,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            客
          </div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 500 }}>客服智能工作台</div>
            <div style={{ fontSize: 12, color: "#8b95a5" }}>知识驱动 · 内网部署</div>
          </div>
        </div>

        <Card styles={{ body: { padding: 24 } }}>
          <Typography.Paragraph style={{ fontSize: 13, color: "#5f6b7a", marginBottom: 16 }}>
            {AGENT_ROLE_LABEL.agent}与{AGENT_ROLE_LABEL.manager}使用各自账号登录，审核与配置类操作仅管理人员可用。
          </Typography.Paragraph>

          {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}

          <Form layout="vertical" onFinish={onFinish} requiredMark={false} autoComplete="off">
            <Form.Item name="username" label="账号" rules={[{ required: true, message: "请输入账号" }]}>
              <Input prefix={<UserOutlined style={{ color: "#b6bdc7" }} />} placeholder="例如 A001" size="large" />
            </Form.Item>
            <Form.Item name="password" label="密码" rules={[{ required: true, message: "请输入密码" }]}>
              <Input.Password
                prefix={<LockOutlined style={{ color: "#b6bdc7" }} />}
                placeholder="请输入密码"
                size="large"
              />
            </Form.Item>
            <Button type="primary" htmlType="submit" size="large" block loading={submitting}>
              登录
            </Button>
          </Form>
        </Card>

        <div style={{ fontSize: 12, color: "#8b95a5", textAlign: "center", marginTop: 16, lineHeight: 1.8 }}>
          初始账号 A000（管理人员）、A001～A003（客服）
          <br />
          初始密码 Csw@2026，首次登录后请尽快修改
        </div>
      </div>
    </div>
  );
}
