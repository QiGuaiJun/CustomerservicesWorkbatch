import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  App,
  Avatar,
  Button,
  Card,
  Divider,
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
import {
  CameraOutlined,
  EditOutlined,
  LockOutlined,
  PhoneOutlined,
  PlusOutlined,
  TeamOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { useSearchParams } from "react-router-dom";
import { AGENT_ROLE_LABEL } from "@csw/shared";
import { api, type AgentAdminItem } from "@/features/api/client";
import { useAuth } from "@/features/auth/AuthContext";

const { Text } = Typography;

/**
 * 将用户上传的图片在浏览器端居中裁剪为 200x200 正方形 JPEG（约 10–18 KB），
 * 避免原图过大拖慢页面加载。
 */
function compressAvatarToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      reject(new Error("仅支持 PNG、JPG、WebP 格式图片"));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("无法解析该图片"));
      img.onload = () => {
        const size = 200;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("浏览器不支持画布处理"));
          return;
        }
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve(canvas.toDataURL("image/jpeg", 0.86));
      };
      img.src = typeof reader.result === "string" ? reader.result : "";
    };
    reader.readAsDataURL(file);
  });
}

function AvatarPicker({
  name,
  previewUrl,
  onSelect,
  onClear,
}: {
  name: string;
  previewUrl: string | null;
  onSelect: (dataUrl: string) => void;
  onClear?: () => void;
}) {
  const { message } = App.useApp();

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const dataUrl = await compressAvatarToDataUrl(file);
      onSelect(dataUrl);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "处理头像失败");
    }
  };

  return (
    <Space size={16} align="center">
      <Avatar
        size={64}
        src={previewUrl || undefined}
        style={{
          background: "var(--color-brand-teal-deep)",
          color: "var(--color-brand-green)",
          fontSize: 22,
          fontWeight: 700,
          flexShrink: 0,
        }}
      >
        {(name || "?").slice(0, 1)}
      </Avatar>
      <Space direction="vertical" size={6}>
        <Space size={8} wrap>
          <label style={{ cursor: "pointer" }}>
            <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }} onChange={handleFile} />
            <span className="ant-btn ant-btn-default ant-btn-sm">
              <CameraOutlined /> 上传自定义头像
            </span>
          </label>
          {previewUrl && onClear && (
            <Button size="small" onClick={onClear}>
              恢复默认
            </Button>
          )}
        </Space>
        <span style={{ fontSize: 12, color: "var(--color-stone)" }}>支持 JPG / PNG / WebP，自动居中裁剪</span>
      </Space>
    </Space>
  );
}

export default function TeamPage() {
  const { message } = App.useApp();
  const { agent: me, setAgentDirect } = useAuth();
  const isManager = me?.role === "manager";
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const activeTab = requestedTab === "profile" || !isManager ? "profile" : "agents";

  const [items, setItems] = useState<AgentAdminItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState("");

  // 新增员工
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createAvatar, setCreateAvatar] = useState<string | null>(null);
  const [createForm] = Form.useForm<{
    id: string;
    name: string;
    phone?: string;
    role: "agent" | "manager";
    password: string;
  }>();

  // 编辑员工信息（头像、姓名、手机号、角色、重置密码）
  const [editTarget, setEditTarget] = useState<AgentAdminItem | null>(null);
  const [editAvatar, setEditAvatar] = useState<string | null>(null);
  const [editClearAvatar, setEditClearAvatar] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm] = Form.useForm<{
    name: string;
    phone?: string;
    role: "agent" | "manager";
    resetPassword?: string;
  }>();

  // 个人资料与密码
  const [profileForm] = Form.useForm<{ name: string; phone?: string }>();
  const [profileAvatar, setProfileAvatar] = useState<string | null>(me?.avatar ?? null);
  const [profileClearAvatar, setProfileClearAvatar] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);

  const [pwdForm] = Form.useForm<{ oldPassword: string; newPassword: string; confirmPassword: string }>();
  const [pwdSaving, setPwdSaving] = useState(false);

  useEffect(() => {
    if (me) {
      profileForm.setFieldsValue({ name: me.name, phone: me.phone ?? "" });
      setProfileAvatar(me.avatar ?? null);
      setProfileClearAvatar(false);
    }
  }, [me, profileForm]);

  const loadAgents = useCallback(async () => {
    if (!isManager) return;
    setLoading(true);
    try {
      const res = await api.listAgents();
      setItems(res.items);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载员工列表失败");
    } finally {
      setLoading(false);
    }
  }, [isManager, message]);

  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);

  const filteredItems = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return items;
    return items.filter(
      (a) =>
        a.id.toLowerCase().includes(kw) ||
        a.name.toLowerCase().includes(kw) ||
        (a.phone ?? "").toLowerCase().includes(kw),
    );
  }, [items, keyword]);

  const handleCreate = async () => {
    try {
      const values = await createForm.validateFields();
      setCreating(true);
      await api.createAgent({
        ...values,
        avatarBase64: createAvatar ?? undefined,
      });
      message.success(`已新增员工 ${values.name}（${values.id}）`);
      setCreateOpen(false);
      createForm.resetFields();
      setCreateAvatar(null);
      await loadAgents();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(err instanceof Error ? err.message : "创建员工失败");
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (row: AgentAdminItem) => {
    setEditTarget(row);
    setEditAvatar(row.avatar);
    setEditClearAvatar(false);
    editForm.setFieldsValue({
      name: row.name,
      phone: row.phone ?? "",
      role: row.role,
      resetPassword: "",
    });
  };

  const handleEditSave = async () => {
    if (!editTarget) return;
    try {
      const values = await editForm.validateFields();
      setEditSaving(true);
      const isNewDataUrl = Boolean(editAvatar && editAvatar.startsWith("data:image/"));
      const res = await api.updateAgent(editTarget.id, {
        name: values.name.trim(),
        phone: values.phone?.trim() ?? "",
        role: values.role,
        resetPassword: values.resetPassword?.trim() || undefined,
        avatarBase64: isNewDataUrl ? editAvatar! : undefined,
        clearAvatar: editClearAvatar ? true : undefined,
      });
      message.success(`已保存 ${res.item.name} 的员工信息`);
      if (me && res.item.id === me.id) {
        setAgentDirect({
          id: res.item.id,
          name: res.item.name,
          role: res.item.role,
          phone: res.item.phone,
          avatar: res.item.avatar,
        });
      }
      setEditTarget(null);
      await loadAgents();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setEditSaving(false);
    }
  };

  const handleToggleStatus = async (row: AgentAdminItem) => {
    const nextStatus = row.status === "active" ? "disabled" : "active";
    try {
      await api.updateAgent(row.id, { status: nextStatus });
      message.success(nextStatus === "disabled" ? `已停用 ${row.name}` : `已重新启用 ${row.name}`);
      await loadAgents();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "操作失败");
    }
  };

  const handleSaveProfile = async () => {
    try {
      const values = await profileForm.validateFields();
      setProfileSaving(true);
      const isNewDataUrl = Boolean(profileAvatar && profileAvatar.startsWith("data:image/"));
      const res = await api.updateProfile({
        name: values.name.trim(),
        phone: values.phone?.trim() ?? "",
        avatarBase64: isNewDataUrl ? profileAvatar! : undefined,
        clearAvatar: profileClearAvatar ? true : undefined,
      });
      setAgentDirect(res.agent);
      setProfileAvatar(res.agent.avatar ?? null);
      setProfileClearAvatar(false);
      message.success("个人资料已更新");
      if (isManager) void loadAgents();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(err instanceof Error ? err.message : "保存个人资料失败");
    } finally {
      setProfileSaving(false);
    }
  };

  const handleChangePassword = async () => {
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
      title: "员工",
      dataIndex: "name",
      width: 220,
      render: (name: string, row) => (
        <Space size={10} style={{ whiteSpace: "nowrap" }}>
          <Avatar
            size={32}
            src={row.avatar || undefined}
            style={{
              background: "var(--color-brand-teal-deep)",
              color: "var(--color-brand-green)",
              fontSize: 13,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {name.slice(0, 1)}
          </Avatar>
          <Text strong style={{ whiteSpace: "nowrap" }}>
            {name}
          </Text>
          {row.id === me?.id && (
            <Tag color="processing" style={{ marginInlineEnd: 0, whiteSpace: "nowrap" }}>
              当前登录
            </Tag>
          )}
        </Space>
      ),
    },
    {
      title: "工号 / 登录账号",
      dataIndex: "id",
      width: 140,
      render: (id: string) => <Text code>{id}</Text>,
    },
    {
      title: "手机号",
      dataIndex: "phone",
      width: 150,
      render: (phone: string | null) =>
        phone ? (
          <span style={{ fontFamily: "var(--font-code-md)", fontSize: 13 }}>{phone}</span>
        ) : (
          <span style={{ color: "var(--color-stone)" }}>未填写</span>
        ),
    },
    {
      title: "角色权限",
      dataIndex: "role",
      width: 110,
      render: (role: "agent" | "manager") => (
        <Tag color={role === "manager" ? "purple" : "default"} style={{ marginInlineEnd: 0 }}>
          {AGENT_ROLE_LABEL[role]}
        </Tag>
      ),
    },
    {
      title: "账号状态",
      dataIndex: "status",
      width: 100,
      render: (st: "active" | "disabled") => (
        <Tag color={st === "active" ? "success" : "error"} style={{ marginInlineEnd: 0 }}>
          {st === "active" ? "正常" : "已停用"}
        </Tag>
      ),
    },
    {
      title: "创建时间",
      dataIndex: "createdAt",
      width: 165,
    },
    {
      title: "操作",
      key: "actions",
      width: 170,
      render: (_, row) => (
        <Space size={8} wrap>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEditModal(row)}>
            编辑信息
          </Button>
          {row.id !== me?.id && (
            <Popconfirm
              title={row.status === "active" ? `确认停用 ${row.name}？` : `确认重新启用 ${row.name}？`}
              onConfirm={() => void handleToggleStatus(row)}
              okText="确认"
              cancelText="取消"
            >
              <Button size="small" danger={row.status === "active"}>
                {row.status === "active" ? "停用" : "启用"}
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Card>
        <Tabs
          activeKey={activeTab}
          onChange={(key) => {
            if (key === "profile") setSearchParams({ tab: "profile" }, { replace: true });
            else setSearchParams({}, { replace: true });
          }}
          items={[
            ...(isManager
              ? [
                  {
                    key: "agents",
                    label: (
                      <span>
                        <TeamOutlined /> 员工管理
                      </span>
                    ),
                    children: (
                      <Space direction="vertical" size={14} style={{ width: "100%" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                          <Space size={12} wrap>
                            <Input.Search
                              allowClear
                              placeholder="搜索工号、姓名或手机号"
                              style={{ width: 240 }}
                              value={keyword}
                              onChange={(e) => setKeyword(e.target.value)}
                            />
                            <Text type="secondary" style={{ fontSize: 13 }}>
                              共 {filteredItems.length} 名员工
                            </Text>
                          </Space>
                          <Button
                            type="primary"
                            icon={<PlusOutlined />}
                            onClick={() => {
                              createForm.resetFields();
                              createForm.setFieldsValue({ role: "agent", password: "Csw@2026" });
                              setCreateAvatar(null);
                              setCreateOpen(true);
                            }}
                          >
                            新增员工
                          </Button>
                        </div>
                        <Table
                          rowKey="id"
                          loading={loading}
                          columns={columns}
                          dataSource={filteredItems}
                          pagination={false}
                          scroll={{ x: 960 }}
                        />
                      </Space>
                    ),
                  },
                ]
              : []),
            {
              key: "profile",
              label: (
                <span>
                  <UserOutlined /> 个人资料与密码
                </span>
              ),
              children: (
                <div style={{ maxWidth: 520, paddingTop: 4 }}>
                  <h3 style={{ fontSize: 16, margin: "0 0 16px" }}>个人资料</h3>
                  <div style={{ marginBottom: 20 }}>
                    <AvatarPicker
                      name={me?.name ?? "?"}
                      previewUrl={profileAvatar}
                      onSelect={(dataUrl) => {
                        setProfileAvatar(dataUrl);
                        setProfileClearAvatar(false);
                      }}
                      onClear={() => {
                        setProfileAvatar(null);
                        setProfileClearAvatar(true);
                      }}
                    />
                  </div>
                  <Form form={profileForm} layout="vertical" onFinish={() => void handleSaveProfile()}>
                    <Form.Item label="工号 / 登录账号">
                      <Input value={me?.id ?? ""} disabled />
                    </Form.Item>
                    <Form.Item name="name" label="姓名" rules={[{ required: true, message: "请输入姓名" }]}>
                      <Input prefix={<UserOutlined />} placeholder="请输入姓名" maxLength={30} />
                    </Form.Item>
                    <Form.Item
                      name="phone"
                      label="手机号"
                      rules={[
                        {
                          pattern: /^$|^[0-9+\-\s]{6,20}$/,
                          message: "请输入正确的手机号",
                        },
                      ]}
                    >
                      <Input prefix={<PhoneOutlined />} placeholder="例如 13800138000" maxLength={20} />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" loading={profileSaving}>
                      保存个人资料
                    </Button>
                  </Form>

                  <Divider style={{ margin: "28px 0 20px" }} />

                  <h3 style={{ fontSize: 16, margin: "0 0 16px" }}>
                    <LockOutlined style={{ marginRight: 6 }} />
                    修改登录密码
                  </h3>
                  <Form form={pwdForm} layout="vertical" onFinish={() => void handleChangePassword()}>
                    <Form.Item name="oldPassword" label="当前密码" rules={[{ required: true, message: "请输入当前密码" }]}>
                      <Input.Password placeholder="请输入当前登录密码" />
                    </Form.Item>
                    <Form.Item
                      name="newPassword"
                      label="新密码"
                      rules={[
                        { required: true, message: "请输入新密码" },
                        { min: 6, message: "新密码至少 6 位" },
                      ]}
                    >
                      <Input.Password placeholder="至少 6 位，建议字母+数字组合" />
                    </Form.Item>
                    <Form.Item
                      name="confirmPassword"
                      label="确认新密码"
                      rules={[{ required: true, message: "请再次输入新密码" }]}
                    >
                      <Input.Password placeholder="请再次输入新密码" />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" loading={pwdSaving}>
                      保存新密码
                    </Button>
                  </Form>
                </div>
              ),
            },
          ]}
        />
      </Card>

      {/* 新增员工弹窗 */}
      <Modal
        title="新增员工"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void handleCreate()}
        confirmLoading={creating}
        okText="创建员工"
        width={500}
      >
        <div style={{ marginBottom: 16 }}>
          <AvatarPicker
            name={createForm.getFieldValue("name") || "新"}
            previewUrl={createAvatar}
            onSelect={setCreateAvatar}
            onClear={() => setCreateAvatar(null)}
          />
        </div>
        <Form form={createForm} layout="vertical">
          <Form.Item
            name="id"
            label="工号 / 登录账号"
            rules={[
              { required: true, message: "请输入工号" },
              { pattern: /^[A-Za-z0-9_-]{2,20}$/, message: "工号支持 2–20 位字母、数字、下划线" },
            ]}
          >
            <Input placeholder="例如 A004" />
          </Form.Item>
          <Form.Item name="name" label="员工姓名" rules={[{ required: true, message: "请输入姓名" }]}>
            <Input placeholder="例如 小陈" maxLength={30} />
          </Form.Item>
          <Form.Item
            name="phone"
            label="手机号"
            rules={[{ pattern: /^$|^[0-9+\-\s]{6,20}$/, message: "请输入正确的手机号" }]}
          >
            <Input prefix={<PhoneOutlined />} placeholder="选填，例如 13800138000" maxLength={20} />
          </Form.Item>
          <Form.Item name="role" label="角色权限" rules={[{ required: true }]}>
            <Select
              options={[
                { value: "agent", label: "客服（智能问答、记录咨询、提交待审 QA）" },
                { value: "manager", label: "管理人员（全量权限：审核、模型配置、员工管理）" },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="password"
            label="初始密码"
            rules={[
              { required: true, message: "请设置初始密码" },
              { min: 6, message: "至少 6 位" },
            ]}
          >
            <Input.Password />
          </Form.Item>
        </Form>
      </Modal>

      {/* 编辑员工信息弹窗 */}
      <Modal
        title={`编辑员工 · ${editTarget?.id ?? ""}`}
        open={Boolean(editTarget)}
        onCancel={() => setEditTarget(null)}
        onOk={() => void handleEditSave()}
        confirmLoading={editSaving}
        okText="保存修改"
        width={500}
      >
        <div style={{ marginBottom: 16 }}>
          <AvatarPicker
            name={editTarget?.name ?? "?"}
            previewUrl={editAvatar}
            onSelect={(dataUrl) => {
              setEditAvatar(dataUrl);
              setEditClearAvatar(false);
            }}
            onClear={() => {
              setEditAvatar(null);
              setEditClearAvatar(true);
            }}
          />
        </div>
        <Form form={editForm} layout="vertical">
          <Form.Item name="name" label="员工姓名" rules={[{ required: true, message: "请输入姓名" }]}>
            <Input maxLength={30} />
          </Form.Item>
          <Form.Item
            name="phone"
            label="手机号"
            rules={[{ pattern: /^$|^[0-9+\-\s]{6,20}$/, message: "请输入正确的手机号" }]}
          >
            <Input prefix={<PhoneOutlined />} placeholder="例如 13800138000" maxLength={20} />
          </Form.Item>
          <Form.Item name="role" label="角色权限" rules={[{ required: true }]}>
            <Select
              disabled={editTarget?.id === me?.id}
              options={[
                { value: "agent", label: "客服" },
                { value: "manager", label: "管理人员" },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="resetPassword"
            label="重置密码（留空则不修改）"
            rules={[{ min: 6, message: "新密码至少 6 位" }]}
          >
            <Input.Password placeholder="如需修改该员工登录密码，请在此输入新密码" />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
