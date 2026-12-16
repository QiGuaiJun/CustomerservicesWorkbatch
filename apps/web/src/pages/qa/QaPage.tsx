import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Drawer,
  Form,
  Input,
  Modal,
  Radio,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { DownloadOutlined, PlusOutlined, UploadOutlined } from "@ant-design/icons";
import { CATEGORIES, QA_STATUS_LABEL, type ProductItem, type QaItem, type QaStatus } from "@csw/shared";
import { api, type QaStats } from "@/features/api/client";
import { useAuth } from "@/features/auth/AuthContext";

const STATUS_COLOR: Record<QaStatus, string> = {
  published: "success",
  pending: "warning",
  draft: "default",
  rejected: "error",
  disabled: "default",
};

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "all", label: "全部状态" },
  ...(Object.keys(QA_STATUS_LABEL) as QaStatus[]).map((s) => ({ value: s, label: QA_STATUS_LABEL[s] })),
];

interface QaFormValues {
  question: string;
  similar: string;
  answer: string;
  category: string;
  caution?: string;
  relatedProductId?: string | null;
}

export default function QaPage() {
  const { message } = App.useApp();
  const { agent } = useAuth();
  const isManager = agent?.role === "manager";
  const [rows, setRows] = useState<QaItem[]>([]);
  const [stats, setStats] = useState<QaStats | null>(null);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<QaItem | null>(null);
  const [rejectTarget, setRejectTarget] = useState<QaItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<{ name: string; base64: string } | null>(null);
  const [importStrategy, setImportStrategy] = useState<"insert-only" | "upsert">("insert-only");
  const [importStatus, setImportStatus] = useState<"pending" | "draft" | "published">("published");
  const [importPreview, setImportPreview] = useState<Awaited<ReturnType<typeof api.uploadImportQa>> | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [committingImport, setCommittingImport] = useState(false);
  const [form] = Form.useForm<QaFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, s] = await Promise.all([
        api.listQa({ keyword, status: statusFilter, category: categoryFilter }),
        api.qaStats(),
      ]);
      setRows(list.items);
      setStats(s);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载 QA 失败");
    } finally {
      setLoading(false);
    }
  }, [keyword, statusFilter, categoryFilter, message]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void api
      .listProducts({ pageSize: 200 })
      .then((res) => setProducts(res.items))
      .catch(() => undefined);
  }, []);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    setDrawerOpen(true);
  };

  const openEdit = (row: QaItem) => {
    setEditing(row);
    form.setFieldsValue({
      question: row.question,
      similar: row.similar.join("\n"),
      answer: row.answer,
      category: row.category,
      caution: row.caution ?? undefined,
      relatedProductId: row.relatedProductId ?? undefined,
    });
    setDrawerOpen(true);
  };

  const submitForm = async () => {
    const values = await form.validateFields();
    const similar = values.similar
      ? values.similar
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const payload = {
      question: values.question,
      answer: values.answer,
      category: values.category,
      similar,
      caution: values.caution ?? null,
      isMedical: values.category === "医药安全",
      relatedProductId: values.relatedProductId ?? null,
    };

    setSubmitting(true);
    try {
      if (editing) {
        await api.updateQa(editing.id, payload);
        message.success("已保存，答案或相似问法变更后需重新审核");
      } else {
        const created = await api.createQa(payload);
        message.success(`已新建 ${created.id}，状态为草稿，提交审核后方可进入检索`);
      }
      setDrawerOpen(false);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSubmitting(false);
    }
  };

  const review = async (row: QaItem, action: "approve" | "reject" | "disable", reason?: string) => {
    try {
      await api.reviewQa(row.id, action, reason);
      const text = action === "approve" ? "审核通过，已进入检索范围" : action === "disable" ? "已停用，已从检索移除" : "已驳回";
      message.success(`${row.id} ${text}`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "操作失败");
    }
  };

  const exportQaCsv = async () => {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (keyword.trim()) params.set("keyword", keyword.trim());
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (categoryFilter !== "all") params.set("category", categoryFilter);
      const qs = params.toString();
      const resp = await fetch(`/api/qa/export${qs ? `?${qs}` : ""}`, { credentials: "include" });
      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(text || `导出失败 (${resp.status})`);
      }
      const blob = await resp.blob();
      const cd = resp.headers.get("content-disposition") ?? "";
      const utf8Match = cd.match(/filename\*=UTF-8''([^;]+)/i);
      const filename = utf8Match ? decodeURIComponent(utf8Match[1]) : "森山QA知识库.csv";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      message.success(`已导出 ${rows.length} 条 QA 到 ${filename}（可直接用 Excel / WPS 打开）`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "导出 QA 失败");
    } finally {
      setExporting(false);
    }
  };

  const runQaPreview = async (
    file: { name: string; base64: string },
    strategy: "insert-only" | "upsert",
    status: "pending" | "draft" | "published",
  ) => {
    setPreviewing(true);
    try {
      const res = await api.uploadImportQa({
        fileName: file.name,
        fileBase64: file.base64,
        dryRun: true,
        strategy,
        status: isManager ? status : "pending",
      });
      setImportPreview(res);
    } catch (err) {
      setImportPreview(null);
      message.error(err instanceof Error ? err.message : "解析文件失败");
    } finally {
      setPreviewing(false);
    }
  };

  const handleQaFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = typeof reader.result === "string" ? reader.result : "";
      const nextFile = { name: file.name, base64 };
      setImportFile(nextFile);
      void runQaPreview(nextFile, importStrategy, importStatus);
    };
    reader.readAsDataURL(file);
  };

  const commitQaUpload = async () => {
    if (!importFile) {
      message.warning("请先选择 Excel 或 CSV 文件");
      return;
    }
    setCommittingImport(true);
    try {
      const res = await api.uploadImportQa({
        fileName: importFile.name,
        fileBase64: importFile.base64,
        dryRun: false,
        strategy: importStrategy,
        status: isManager ? importStatus : "pending",
      });
      message.success(`导入完成：新增 ${res.inserted} 条，更新 ${res.updated} 条，跳过 ${res.skipped} 条`);
      setImportOpen(false);
      setImportFile(null);
      setImportPreview(null);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "批量导入失败");
    } finally {
      setCommittingImport(false);
    }
  };

  const confirmReject = async () => {
    if (!rejectTarget) return;
    if (!rejectReason.trim()) {
      message.warning("驳回需填写原因，便于客服修改");
      return;
    }
    await review(rejectTarget, "reject", rejectReason.trim());
    setRejectTarget(null);
    setRejectReason("");
  };

  const columns: ColumnsType<QaItem> = [
    {
      title: "QA 编号",
      dataIndex: "id",
      width: 158,
      render: (v: string) => <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>,
    },
    {
      title: "标准问题",
      dataIndex: "question",
      render: (v: string, row) => (
        <div>
          <div style={{ fontSize: 13 }}>{v}</div>
          <div style={{ fontSize: 12, color: "var(--color-stone)" }}>
            相似问法 {row.similar.length} 条{row.isMedical ? " · 医药类" : ""}
          </div>
        </div>
      ),
    },
    { title: "分类", dataIndex: "category", width: 100 },
    {
      title: "状态",
      dataIndex: "status",
      width: 90,
      render: (v: QaStatus) => <Tag color={STATUS_COLOR[v]}>{QA_STATUS_LABEL[v]}</Tag>,
    },
    {
      title: "更新于",
      dataIndex: "updatedAt",
      width: 136,
      render: (v: string) => v.slice(0, 16),
    },
    { title: "采用次数", dataIndex: "usedCount", width: 90, align: "right" },
    {
      title: "操作",
      width: 190,
      render: (_, row) => (
        <Space size={4} wrap>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openEdit(row)}>
            编辑
          </Button>
          {(row.status === "pending" || row.status === "rejected") && (
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void review(row, "approve")}>
              通过
            </Button>
          )}
          {row.status === "pending" && (
            <Button size="small" type="link" danger style={{ padding: 0 }} onClick={() => setRejectTarget(row)}>
              驳回
            </Button>
          )}
          {row.status === "published" && (
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void review(row, "disable")}>
              停用
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Row gutter={16}>
        <Col span={6}>
          <Card size="small">
            <Statistic title="QA 总数" value={stats?.total ?? 0} valueStyle={{ fontSize: 22 }} />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic
              title="已发布（可检索）"
              value={stats?.published ?? 0}
              valueStyle={{ fontSize: 22, color: "#1D9E75" }}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic title="待审核" value={stats?.pending ?? 0} valueStyle={{ fontSize: 22, color: "#BA7517" }} />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic title="草稿" value={stats?.draft ?? 0} valueStyle={{ fontSize: 22 }} />
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="QA 列表"
        extra={
          <Space wrap>
            <Button
              icon={<UploadOutlined />}
              onClick={() => {
                setImportFile(null);
                setImportPreview(null);
                setImportOpen(true);
              }}
            >
              批量导入 (Excel/CSV)
            </Button>
            <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportQaCsv()}>
              一键导出下载
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              新增 QA
            </Button>
          </Space>
        }
        styles={{ body: { padding: 0 } }}
      >
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", padding: "12px 16px", borderBottom: "1px solid #eef0f3" }}>
          <Input.Search
            allowClear
            placeholder="搜索问题、答案或编号"
            style={{ width: 280 }}
            onSearch={setKeyword}
          />
          <Select value={statusFilter} style={{ width: 130 }} onChange={setStatusFilter} options={STATUS_OPTIONS} />
          <Select
            value={categoryFilter}
            style={{ width: 130 }}
            onChange={setCategoryFilter}
            options={[{ value: "all", label: "全部分类" }, ...CATEGORIES.map((c) => ({ value: c, label: c }))]}
          />
        </div>
        <Table
          rowKey="id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          pagination={{ pageSize: 8, showSizeChanger: false, showTotal: (t) => `共 ${t} 条` }}
          scroll={{ x: 900 }}
          locale={{ emptyText: "没有符合条件的 QA" }}
        />
      </Card>

      <Drawer
        title={editing ? `编辑 ${editing.id}` : "新增 QA"}
        width={560}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        destroyOnClose
        extra={
          <Space wrap>
            <Button onClick={() => setDrawerOpen(false)}>取消</Button>
            <Button type="primary" loading={submitting} onClick={() => void submitForm()}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical" requiredMark="optional">
          <Form.Item name="question" label="标准问题" rules={[{ required: true, message: "请填写标准问题" }]}>
            <Input placeholder="标准化后的问题表述" />
          </Form.Item>
          <Form.Item
            name="similar"
            label="相似问法"
            extra="每行一条，逐条建立独立检索单元，直接影响同义问题命中率"
          >
            <Input.TextArea autoSize={{ minRows: 3, maxRows: 6 }} placeholder={"钙片怎么吃\n钙片一天吃几片"} />
          </Form.Item>
          <Form.Item name="answer" label="标准答案" rules={[{ required: true, message: "请填写标准答案" }]}>
            <Input.TextArea autoSize={{ minRows: 4, maxRows: 10 }} placeholder="经审核的客服标准答复" />
          </Form.Item>
          <Form.Item name="category" label="知识分类" rules={[{ required: true, message: "请选择分类" }]}>
            <Select options={CATEGORIES.map((c) => ({ value: c, label: c }))} placeholder="选择分类" />
          </Form.Item>
          <Form.Item name="relatedProductId" label="关联有赞商品（选填）" extra="绑定后，智能问答页命中本 QA 时会自动展示该商品">
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="选择关联商品"
              options={products.map((p) => ({
                value: p.youzanProductId,
                label: `${p.productName}（${p.youzanProductId} · ¥${p.price}）`,
              }))}
            />
          </Form.Item>
          <Form.Item name="caution" label="注意事项" extra="回复限制与风险提示；分类为「医药安全」时建议必填">
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} placeholder="例如：不得给出超出说明书的加量建议" />
          </Form.Item>
        </Form>
      </Drawer>

      <Modal
        title={`驳回 ${rejectTarget?.id ?? ""}`}
        open={rejectTarget !== null}
        onCancel={() => {
          setRejectTarget(null);
          setRejectReason("");
        }}
        onOk={() => void confirmReject()}
        okText="确认驳回"
        okButtonProps={{ danger: true }}
      >
        <div style={{ fontSize: 13, color: "#5f6b7a", marginBottom: 8 }}>
          驳回原因会通知创建人，请写清需要补充或修改的内容。
        </div>
        <Input.TextArea
          rows={4}
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
          placeholder="例如：答案中出现了未在说明书中记载的服用建议，请删除后重新提交"
        />
      </Modal>
      <Modal
        title="QA 知识库批量导入（Excel / CSV）"
        width={760}
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        onOk={() => void commitQaUpload()}
        okText="确认批量导入"
        confirmLoading={committingImport}
        okButtonProps={{ disabled: !importPreview || importPreview.inserted + importPreview.updated === 0 }}
      >
        <Space direction="vertical" size={14} style={{ width: "100%" }}>
          <Space wrap align="center">
            <label style={{ cursor: "pointer" }}>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                style={{ display: "none" }}
                onChange={handleQaFileSelect}
              />
              <span className="ant-btn ant-btn-primary">
                <UploadOutlined /> 选择 Excel / CSV 文件
              </span>
            </label>
            <Button icon={<DownloadOutlined />} href={api.qaTemplateUrl()}>
              下载 Excel 导入模板（含下拉选项）
            </Button>
            {importFile && <Tag color="processing">{importFile.name}</Tag>}
          </Space>

          <Space wrap size={20}>
            <Space size={8}>
              <span style={{ fontSize: 13, color: "var(--color-steel)" }}>重复处理：</span>
              <Radio.Group
                size="small"
                value={importStrategy}
                onChange={(e) => {
                  const next = e.target.value as "insert-only" | "upsert";
                  setImportStrategy(next);
                  if (importFile) void runQaPreview(importFile, next, importStatus);
                }}
              >
                <Radio.Button value="insert-only">仅新增（跳过已有）</Radio.Button>
                <Radio.Button value="upsert">同问题/编号覆盖更新</Radio.Button>
              </Radio.Group>
            </Space>
            {isManager && (
              <Space size={8}>
                <span style={{ fontSize: 13, color: "var(--color-steel)" }}>入库状态：</span>
                <Radio.Group
                  size="small"
                  value={importStatus}
                  onChange={(e) => {
                    const next = e.target.value as "pending" | "draft" | "published";
                    setImportStatus(next);
                    if (importFile) void runQaPreview(importFile, importStrategy, next);
                  }}
                >
                  <Radio.Button value="published">直接发布</Radio.Button>
                  <Radio.Button value="pending">待审核</Radio.Button>
                  <Radio.Button value="draft">草稿</Radio.Button>
                </Radio.Group>
              </Space>
            )}
          </Space>

          {importPreview && (
            <>
              <Alert
                type={importPreview.errors.length > 0 ? "warning" : "success"}
                showIcon
                message={`工作表「${importPreview.sheetName}」共 ${importPreview.totalRows} 行：将新增 ${importPreview.inserted} 条 · 更新 ${importPreview.updated} 条 · 跳过 ${importPreview.skipped} 条`}
                description={
                  importPreview.errors.length > 0
                    ? importPreview.errors
                        .slice(0, 5)
                        .map((e) => `第 ${e.rowNo} 行：${e.message}`)
                        .join("；")
                    : undefined
                }
              />
              <Table
                rowKey="rowNo"
                size="small"
                loading={previewing}
                pagination={false}
                scroll={{ y: 240 }}
                dataSource={importPreview.sample}
                columns={[
                  { title: "行", dataIndex: "rowNo", width: 52 },
                  {
                    title: "动作",
                    dataIndex: "action",
                    width: 72,
                    render: (v: "insert" | "update" | "skip") =>
                      v === "insert" ? (
                        <Tag color="success">新增</Tag>
                      ) : v === "update" ? (
                        <Tag color="processing">更新</Tag>
                      ) : (
                        <Tag>跳过</Tag>
                      ),
                  },
                  { title: "标准问题", dataIndex: "question", ellipsis: true },
                  { title: "分类", dataIndex: "category", width: 92 },
                  { title: "答案预览", dataIndex: "answerPreview", ellipsis: true },
                ]}
              />
            </>
          )}
        </Space>
      </Modal>
    </Space>
  );
}
