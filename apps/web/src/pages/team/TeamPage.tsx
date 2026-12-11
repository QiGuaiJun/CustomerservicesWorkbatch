import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { KeyOutlined, LockOutlined, PlusOutlined, SafetyCertificateOutlined, TeamOutlined } from "@ant-design/icons";
import { AGENT_ROLE_LABEL } from "@csw/shared";
import { api, type AgentAdminItem } from "@/features/api/client";
import { useAuth } from "@/features/auth/AuthContext";

const { Text } = Typography;

export default function TeamPage() {
  const { message } = App.useApp();
  const { agent: me } = useAuth();
  const isManager = me?.role === "manager";

  const [items, setItems] = useState<AgentAdminItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm] = Form.useForm<{ id: string; name: string; role: "agent" | "manager"; password: string }>();

  const [resetTarget, setResetTarget] = useState<AgentAdminItem | null>(null);
  const [resetPwd, setResetPwd] = useState("Csw@2026");
  const [resetting, setResetting] = useState(false);

  const [pwdForm] = Form.useForm<{ oldPassword: string; newPassword: string; confirmPassword: string }>();
  const [pwdSaving, setPwdSaving] = useState(false);

  const loadAgents = useCallback(async () => {
    if (!isManager) return;
    setLoading(true);
    try {
      const res = await api.listAgents();
      setItems(res.items);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载人员列表失败");
    } finally {
      setLoading(false);
    }
  }, [isManager, message]);

  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);

  const handleCreate = async () => {
    try {
      const values = await createForm.validateFields();
      setCreating(true);
      await api.createAgent(values);
      message.success(`已新增账号 ${values.id}（${values.name}）`);
      setCreateOpen(false);
      createForm.resetFields();
      await loadAgents();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(err instanceof Error ? err.message : "新增失败");
    } finally {
      setCreating(false);
    }
  };

  const handleToggleStatus = async (row: AgentAdminItem) => {
    const nextStatus = row.status === "active" ? "disabled" : "active";
    try {
      await api.updateAgent(row.id, { status: nextStatus });
      message.success(nextStatus === "disabled" ? `已停用 ${row.name}（并强制下线）` : `已重新启用 ${row.name}`);
      await loadAgents();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "操作失败");
    }
  };

  const handleToggleRole = async (row: AgentAdminItem) => {
    const nextRole = row.role === "manager" ? "agent" : "manager";
    try {
      await api.updateAgent(row.id, { role: nextRole });
      message.success(`已将 ${row.name} 角色调整为 ${AGENT_ROLE_LABEL[nextRole]}`);
      await loadAgents();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "角色修改失败");
    }
  };

  const handleResetPassword = async () => {
    if (!resetTarget || resetPwd.trim().length < 6) {
      message.warning("新密码至少需要 6 位");
      return;
    }
    setResetting(true);
    try {
      await api.updateAgent(resetTarget.id, { resetPassword: resetPwd.trim() });
      message.success(`已重置 ${resetTarget.name}（${resetTarget.id}）的登录密码`);
      setResetTarget(null);
      setResetPwd("Csw@2026");
    } catch (err) {
      message.error(err instanceof Error ? err.message : "重置密码失败");
    } finally {
      setResetting(false);
    }
  };

  const handleChangeMyPassword = async () => {
    try {
      const values = await pwdForm.validateFields();
      if (values.newPassword !== values.confirmPassword) {
        message.warning("两次输入的新密码不一致");
        return;
      }
      setPwdSaving(true);
      await api.changePassword({ oldPassword: values.oldPassword, newPassword: values.newPassword });
      message.success("密码已修改，下次登录请使用新密码");
      pwdForm.resetFields();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(err instanceof Error ? err.message : "修改密码失败");
    } finally {
      setPwdSaving(false);
    }
  };

  const columns: ColumnsType<AgentAdminItem> = [
    {
      title: "工号 / 登录账号",
      dataIndex: "id",
      width: 140,
      render: (id: string) => <Text code>{id}</Text>,
    },
    {
      title: "姓名",
      dataIndex: "name",
      width: 140,
      render: (name: string, row) => (
        <Space size={6}>
          <Text strong>{name}</Text>
          {row.id === me?.id && <Tag color="processing">当前登录</Tag>}
        </Space>
      ),
    },
    {
      title: "角色权限",
      dataIndex: "role",
      width: 120,
      render: (role: "agent" | "manager") => (
        <Tag color={role === "manager" ? "purple" : "default"}>{AGENT_ROLE_LABEL[role]}</Tag>
      ),
    },
    {
      title: "账号状态",
      dataIndex: "status",
      width: 100,
      render: (st: "active" | "disabled") => (
        <Tag color={st === "active" ? "success" : "error"}>{st === "active" ? "正常" : "已停用"}</Tag>
      ),
    },
    {
      title: "创建时间",
      dataIndex: "createdAt",
      width: 170,
    },
    {
      title: "操作",
      key: "actions",
      render: (_, row) => (
        <Space size={8} wrap>
          <Button
            size="small"
            icon={<KeyOutlined />}
            onClick={() => {
              setResetTarget(row);
              setResetPwd("Csw@2026");
            }}
          >
            重置密码
          </Button>
          {row.id !== me?.id && (
            <>
              <Popconfirm
                title={`确认将 ${row.name} 角色切换为「${row.role === "manager" ? "客服" : "管理人员"}」？`}
                onConfirm={() => void handleToggleRole(row)}
              >
                <Button size="small">切换角色</Button>
              </Popconfirm>
              <Popconfirm
                title={row.status === "active" ? `停用后 ${row.name} 将立即下线，确认停用？` : `确认重新启用 ${row.name}？`}
                onConfirm={() => void handleToggleStatus(row)}
              >
                <Button size="small" danger={row.status === "active"}>
                  {row.status === "active" ? "停用" : "启用"}
                </Button>
              </Popconfirm>
            </>
          )}
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Alert
        type="info"
        showIcon
        icon={<SafetyCertificateOutlined />}
        message="独立账号与角色隔离（A01–A05）：2–5 人局域网共用工作台时每人使用独立工号登录，咨询留痕、QA 审核与模型配置权限严格隔离。"
      />

      <Card>
        <Tabs
          defaultActiveKey={isManager ? "agents" : "password"}
          items={[
            ...(isManager
              ? [
                  {
                    key: "agents",
                    label: (
                      <span>
                        <TeamOutlined /> 团队账号管理
                      </span>
                    ),
                    children: (
                      <Space direction="vertical" size={14} style={{ width: "100%" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <Text type="secondary">共 {items.length} 个账号（停用账号将立即清除在线会话）</Text>
                          <Button
                            type="primary"
                            icon={<PlusOutlined />}
                            onClick={() => {
                              createForm.setFieldsValue({ role: "agent", password: "Csw@2026" });
                              setCreateOpen(true);
                            }}
                          >
                            新增人员账号
                          </Button>
                        </div>
                        <Table<AgentAdminItem>
                          rowKey="id"
                          loading={loading}
                          columns={columns}
                          dataSource={items}
                          pagination={false}
                        />
                      </Space>
                    ),
                  },
                ]
              : []),
            {
              key: "password",
              label: (
                <span>
                  <LockOutlined /> 修改我的密码
                </span>
              ),
              children: (
                <Form form={pwdForm} layout="vertical" style={{ maxWidth: 420 }}>
                  <Form.Item name="oldPassword" label="当前密码" rules={[{ required: true, message: "请输入当前密码" }]}>
                    <Input.Password placeholder="输入当前登录密码" />
                  </Form.Item>
                  <Form.Item
                    name="newPassword"
                    label="新密码（至少 6 位）"
                    rules={[{ required: true, min: 6, message: "新密码至少 6 位" }]}
                  >
                    <Input.Password placeholder="输入新密码" />
                  </Form.Item>
                  <Form.Item
                    name="confirmPassword"
                    label="确认新密码"
                    rules={[{ required: true, message: "请再次输入新密码" }]}
                  >
                    <Input.Password placeholder="再次输入新密码" />
                  </Form.Item>
                  <Button type="primary" loading={pwdSaving} onClick={() => void handleChangeMyPassword()}>
                    保存新密码
                  </Button>
                </Form>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="新增人员账号"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void handleCreate()}
        confirmLoading={creating}
        okText="创建账号"
      >
        <Form form={createForm} layout="vertical" style={{ marginTop: 12 }}>
          <Form.Item name="id" label="工号 / 登录名" rules={[{ required: true, message: "请填写工号，例如 A004" }]}>
            <Input placeholder="例如 A004" />
          </Form.Item>
          <Form.Item name="name" label="姓名" rules={[{ required: true, message: "请填写姓名" }]}>
            <Input placeholder="例如 陈客服" />
          </Form.Item>
          <Form.Item name="role" label="角色权限" rules={[{ required: true }]}>
            <Select
              options={[
                { value: "agent", label: "客服（日常问答、咨询、商品推荐、查阅图书馆）" },
                { value: "manager", label: "管理人员（全部权限：QA/资料审核、模型与质检配置、人员管理）" },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="password"
            label="初始密码"
            rules={[{ required: true, min: 6, message: "初始密码至少 6 位" }]}
          >
            <Input.Password placeholder="默认 Csw@2026" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={resetTarget ? `重置密码 · ${resetTarget.name}（${resetTarget.id}）` : "重置密码"}
        open={Boolean(resetTarget)}
        onCancel={() => setResetTarget(null)}
        onOk={() => void handleResetPassword()}
        confirmLoading={resetting}
        okText="确认重置"
      >
        <Space direction="vertical" size={8} style={{ width: "100%", marginTop: 8 }}>
          <Text type="secondary">请设置至少 6 位的新密码（后台采用 scrypt 哈希加密存储，不存明文）：</Text>
          <Input.Password value={resetPwd} onChange={(e) => setResetPwd(e.target.value)} />
        </Space>
      </Modal>
    </Space>
  );
}
