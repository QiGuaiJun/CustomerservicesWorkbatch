import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { ApiOutlined, PlusOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { api, type ModelInfo } from "@/features/api/client";
import { useAuth } from "@/features/auth/AuthContext";

interface FormValues {
  name: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  purpose: "generate" | "embed";
  temperature?: number;
}

interface Preset {
  label: string;
  baseUrl: string;
  model: string;
  needKey: boolean;
}

/** baseUrl 必须写到 /v1，界面不做智能补全，避免猜错路径 */
const PRESETS: Preset[] = [
  { label: "Ollama（本地）", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:14b", needKey: false },
  { label: "vLLM（本地）", baseUrl: "http://127.0.0.1:8000/v1", model: "Qwen2.5-14B-Instruct", needKey: false },
  { label: "LM Studio（本地）", baseUrl: "http://127.0.0.1:1234/v1", model: "local-model", needKey: false },
  { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", needKey: true },
  {
    label: "阿里百炼（通义）",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    needKey: true,
  },
];

export default function ModelSettings() {
  const { message } = App.useApp();
  const { agent } = useAuth();
  const canManage = agent?.role === "manager";

  const [items, setItems] = useState<ModelInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<ModelInfo | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [form] = Form.useForm<FormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listModels();
      setItems(res.items);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载模型配置失败");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ purpose: "generate", temperature: 0.2 });
    setDrawerOpen(true);
  };

  const openEdit = (row: ModelInfo) => {
    setEditing(row);
    form.setFieldsValue({
      name: row.name,
      baseUrl: row.baseUrl,
      model: row.model,
      purpose: row.purpose,
      temperature: row.temperature,
      apiKey: "",
    });
    setDrawerOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      if (editing) {
        await api.updateModel(editing.id, {
          name: values.name,
          baseUrl: values.baseUrl,
          model: values.model,
          temperature: values.temperature,
          ...(values.apiKey ? { apiKey: values.apiKey } : {}),
        });
        message.success("已更新模型配置");
      } else {
        await api.createModel({
          name: values.name,
          baseUrl: values.baseUrl,
          model: values.model,
          purpose: values.purpose,
          temperature: values.temperature,
          apiKey: values.apiKey || undefined,
        });
        message.success("已新增模型配置");
      }
      setDrawerOpen(false);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSubmitting(false);
    }
  };

  const test = async (row: ModelInfo) => {
    setTestingId(row.id);
    try {
      const res = await api.testModel(row.id);
      if (!res.ok) {
        message.error(`连接失败：${res.message}`);
        return;
      }
      const warm = res.warmup;
      const warmText = warm.ok
        ? `模型已加载（${(warm.latencyMs / 1000).toFixed(1)}s），后续问答约 2～3 秒`
        : `端口通，但预热失败：${warm.message}`;

      if (res.models.length === 0) {
        message.success(`连接正常，耗时 ${res.latencyMs}ms；${warmText}`);
        return;
      }
      if (res.models.includes(row.model)) {
        message.success(`${warmText}（探测 ${res.latencyMs}ms）`);
        return;
      }
      Modal.warning({
        title: `连接正常，但没有找到「${row.model}」`,
        content: (
          <div style={{ fontSize: 13, lineHeight: 1.9 }}>
            <div>该服务当前可用的模型共 {res.models.length} 个，请从下面选一个填到「模型标识」：</div>
            <div style={{ marginTop: 8, fontFamily: "monospace", fontSize: 12, color: "#185FA5" }}>
              {res.models.join("\n")}
            </div>
          </div>
        ),
        okText: "知道了",
      });
    } catch (err) {
      message.error(err instanceof Error ? err.message : "测试失败");
    } finally {
      setTestingId(null);
    }
  };

  const setDefault = async (row: ModelInfo) => {
    try {
      await api.setDefaultModel(row.id);
      message.success(`已将 ${row.name} 设为默认`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "操作失败");
    }
  };

  const remove = async (row: ModelInfo) => {
    try {
      await api.deleteModel(row.id);
      message.success("已删除");
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "删除失败");
    }
  };

  const columns: ColumnsType<ModelInfo> = [
    {
      title: "名称",
      dataIndex: "name",
      render: (v: string, row) => (
        <Space size={6}>
          <span>{v}</span>
          {row.isDefault && <Tag color="blue">{row.purpose === "generate" ? "生成默认" : "向量默认"}</Tag>}
          {!row.enabled && <Tag>已停用</Tag>}
        </Space>
      ),
    },
    { title: "模型标识", dataIndex: "model", width: 160, render: (v: string) => <code style={{ fontSize: 12 }}>{v}</code> },
    {
      title: "服务地址",
      dataIndex: "baseUrl",
      render: (v: string) => <span style={{ fontSize: 12, color: "#5f6b7a" }}>{v}</span>,
    },
    {
      title: "用途",
      dataIndex: "purpose",
      width: 90,
      render: (v: ModelInfo["purpose"]) => (v === "generate" ? <Tag>生成</Tag> : <Tag>向量</Tag>),
    },
    {
      title: "API Key",
      dataIndex: "keyMask",
      width: 130,
      render: (v: string | null) =>
        v ? <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span> : <span style={{ color: "#8b95a5" }}>未设置</span>,
    },
    {
      title: "操作",
      width: 220,
      render: (_, row) => (
        <Space size={4} wrap>
          <Button
            size="small"
            type="link"
            style={{ padding: 0 }}
            icon={<ThunderboltOutlined />}
            loading={testingId === row.id}
            onClick={() => void test(row)}
          >
            测试
          </Button>
          {!row.isDefault && (
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void setDefault(row)}>
              设默认
            </Button>
          )}
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openEdit(row)}>
            编辑
          </Button>
          <Popconfirm title="删除该模型配置？" onConfirm={() => void remove(row)} okText="删除" cancelText="取消">
            <Button size="small" type="link" danger style={{ padding: 0 }}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Card
      size="small"
      title={
        <Space size={6}>
          <ApiOutlined />
          <span>生成模型</span>
        </Space>
      }
      extra={
        canManage ? (
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            新增模型
          </Button>
        ) : (
          <span style={{ fontSize: 12, color: "#8b95a5" }}>仅管理人员可配置</span>
        )
      }
      styles={{ body: { padding: 0 } }}
    >
      <div style={{ padding: "12px 16px", borderBottom: "1px solid #eef0f3" }}>
        <Alert
          type="info"
          showIcon
          style={{ border: "none", background: "transparent", padding: 0 }}
          message="按 OpenAI 兼容协议接入，地址请填到 /v1 一级"
          description={
            <span style={{ fontSize: 12, color: "#5f6b7a" }}>
              本地示例：vLLM <code>http://127.0.0.1:8000/v1</code>、Ollama <code>http://127.0.0.1:11434/v1</code>、LM Studio
              <code>http://127.0.0.1:1234/v1</code>。未配置或调用失败时，问答页自动回退为知识库原文，不影响使用。
            </span>
          }
        />
      </div>
      <Table
        rowKey="id"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={items}
        pagination={false}
        locale={{ emptyText: "尚未配置生成模型，当前问答只返回知识库原文" }}
      />

      <Drawer
        title={editing ? `编辑模型 ${editing.name}` : "新增模型"}
        width={480}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        destroyOnClose
        extra={
          <Space>
            <Button onClick={() => setDrawerOpen(false)}>取消</Button>
            <Button type="primary" loading={submitting} onClick={() => void submit()}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical" requiredMark="optional">
          {!editing && (
            <Form.Item label="常用服务" extra="选择后自动填入地址与模型标识，仍可手工修改">
              <Select
                allowClear
                placeholder="例如 Ollama、DeepSeek、阿里百炼"
                options={PRESETS.map((p) => ({ value: p.label, label: p.label }))}
                onChange={(label?: string) => {
                  const preset = PRESETS.find((p) => p.label === label);
                  if (!preset) return;
                  form.setFieldsValue({
                    name: preset.label,
                    baseUrl: preset.baseUrl,
                    model: preset.model,
                    apiKey: "",
                  });
                }}
              />
            </Form.Item>
          )}
          <Form.Item name="name" label="显示名称" rules={[{ required: true, message: "请填写名称" }]}>
            <Input placeholder="例如 本地 Qwen-14B" />
          </Form.Item>
          <Form.Item
            name="baseUrl"
            label="服务地址"
            rules={[{ required: true, message: "请填写地址" }]}
            extra="需包含 /v1，例如 http://127.0.0.1:11434/v1"
          >
            <Input placeholder="http://127.0.0.1:11434/v1" />
          </Form.Item>
          <Form.Item name="model" label="模型标识" rules={[{ required: true, message: "请填写模型标识" }]}>
            <Input placeholder="例如 qwen2.5:14b" />
          </Form.Item>
          <Form.Item
            name="apiKey"
            label="API Key"
            extra={
              editing?.hasKey
                ? `当前已设置（${editing.keyMask}），留空表示不修改`
                : "本地服务通常可留空；云端服务需填写"
            }
          >
            <Input.Password placeholder="本地部署一般无需填写" autoComplete="new-password" />
          </Form.Item>
          {!editing && (
            <Form.Item name="purpose" label="用途" rules={[{ required: true }]}>
              <Select
                options={[
                  { value: "generate", label: "生成（对话补全）" },
                  { value: "embed", label: "向量（embedding，M2 后续接入）" },
                ]}
              />
            </Form.Item>
          )}
          <Form.Item name="temperature" label="温度" extra="客服场景建议 0.1～0.3，越低越保守">
            <InputNumber min={0} max={2} step={0.1} style={{ width: "100%" }} />
          </Form.Item>
        </Form>
      </Drawer>
    </Card>
  );
}
