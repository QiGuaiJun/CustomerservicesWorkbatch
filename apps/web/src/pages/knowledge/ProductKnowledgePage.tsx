import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { DownloadOutlined, PlusOutlined, UploadOutlined } from "@ant-design/icons";
import {
  DOC_REVIEW_STATUS_LABEL,
  DOC_REVIEW_STATUSES,
  type DocReviewStatus,
  type ProductDocItem,
  type ProductItem,
} from "@csw/shared";
import { api } from "@/features/api/client";
import { useAuth } from "@/features/auth/AuthContext";

const STATUS_COLOR: Record<DocReviewStatus, string> = {
  published: "success",
  pending: "warning",
  rejected: "error",
  disabled: "default",
};

interface ProductDocForm {
  productName: string;
  youzanProductId?: string | null;
  productCategory?: string;
  version?: string;
  specification?: string;
  ingredients?: string;
  instructions?: string;
  precautions?: string;
  contraindications?: string;
  sourceText?: string;
}

export default function ProductKnowledgePage() {
  const { message } = App.useApp();
  const { agent } = useAuth();
  const isManager = agent?.role === "manager";

  const [rows, setRows] = useState<ProductDocItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const [detail, setDetail] = useState<ProductDocItem | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProductDocItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadFile, setUploadFile] = useState<{ name: string; base64: string } | null>(null);
  const [form] = Form.useForm<ProductDocForm>();

  const [rejectTarget, setRejectTarget] = useState<ProductDocItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<{ name: string; base64: string } | null>(null);
  const [importPreview, setImportPreview] = useState<Awaited<ReturnType<typeof api.uploadImportProductDocs>> | null>(
    null,
  );
  const [autoPublish, setAutoPublish] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listProductDocs({ keyword, status: statusFilter });
      setRows(res.items);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载产品资料失败");
    } finally {
      setLoading(false);
    }
  }, [keyword, statusFilter, message]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void api
      .listProducts({ pageSize: 200 })
      .then((r) => setProducts(r.items))
      .catch(() => undefined);
  }, []);

  const openCreate = () => {
    setEditing(null);
    setUploadFile(null);
    form.resetFields();
    form.setFieldsValue({ version: "v1.0" });
    setFormOpen(true);
  };

  const openEdit = (row: ProductDocItem) => {
    setEditing(row);
    setUploadFile(null);
    form.setFieldsValue({
      productName: row.productName,
      youzanProductId: row.youzanProductId ?? undefined,
      productCategory: row.productCategory,
      version: row.version,
      specification: row.specification,
      ingredients: row.ingredients,
      instructions: row.instructions,
      precautions: row.precautions,
      contraindications: row.contraindications,
      sourceText: row.sourceText,
    });
    setFormOpen(true);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      message.error("单个文件不能超过 10 MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      setUploadFile({ name: file.name, base64 });
      message.success(`已附带原始资料：${file.name}`);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const submitForm = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      const payload = {
        ...values,
        youzanProductId: values.youzanProductId ?? null,
        sourceFileName: uploadFile?.name,
        sourceFileBase64: uploadFile?.base64,
      };
      if (editing) {
        await api.updateProductDoc(editing.productNo, payload);
        message.success("已更新（已发布资料修改后需重新审核）");
      } else {
        await api.createProductDoc(payload);
        message.success("已提交产品资料，待管理员审核通过后进入检索");
      }
      setFormOpen(false);
      void load();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const doReview = async (row: ProductDocItem, action: "approve" | "reject" | "disable", reason?: string) => {
    try {
      await api.reviewProductDoc(row.productNo, action, reason);
      message.success(
        action === "approve" ? "已审核通过并建立检索索引" : action === "disable" ? "已停用并移出索引" : "已驳回",
      );
      setRejectTarget(null);
      setRejectReason("");
      void load();
      if (detail?.productNo === row.productNo) setDetail(null);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "审核操作失败");
    }
  };

  const handleBatchFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = typeof reader.result === "string" ? reader.result : "";
      setImportFile({ name: file.name, base64 });
      setPreviewing(true);
      try {
        const res = await api.uploadImportProductDocs({ fileName: file.name, fileBase64: base64, dryRun: true });
        setImportPreview(res);
      } catch (err) {
        setImportPreview(null);
        message.error(err instanceof Error ? err.message : "解析文件失败");
      } finally {
        setPreviewing(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const commitBatchUpload = async () => {
    if (!importFile) {
      message.warning("请先选择 Excel 或 CSV 文件");
      return;
    }
    setImporting(true);
    try {
      const r = await api.uploadImportProductDocs({
        fileName: importFile.name,
        fileBase64: importFile.base64,
        dryRun: false,
        autoPublish: isManager && autoPublish,
      });
      message.success(
        `导入完成：新增 ${r.inserted} 条${isManager && autoPublish ? "（已发布并建索引）" : "（待审核）"}，跳过 ${r.skipped} 条`,
      );
      setImportOpen(false);
      setImportFile(null);
      setImportPreview(null);
      void load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "批量导入失败");
    } finally {
      setImporting(false);
    }
  };

  const columns: ColumnsType<ProductDocItem> = [
    {
      title: "产品编号",
      dataIndex: "productNo",
      width: 150,
      render: (v: string) => <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>,
    },
    {
      title: "产品名称",
      key: "name",
      render: (_, row) => (
        <div>
          <Typography.Text strong>{row.productName}</Typography.Text>
          <div style={{ fontSize: 12, color: "#8b95a5" }}>
            {row.specification || "—"}
            {row.youzanProductId ? ` · 关联商品 ${row.youzanProductId}` : ""}
          </div>
        </div>
      ),
    },
    { title: "分类", dataIndex: "productCategory", width: 110, render: (v: string) => (v ? <Tag>{v}</Tag> : "—") },
    { title: "版本", dataIndex: "version", width: 76 },
    {
      title: "状态",
      dataIndex: "reviewStatus",
      width: 90,
      render: (s: DocReviewStatus) => <Tag color={STATUS_COLOR[s]}>{DOC_REVIEW_STATUS_LABEL[s]}</Tag>,
    },
    { title: "更新时间", dataIndex: "updatedAt", width: 140, render: (v: string) => v.slice(0, 16) },
    {
      title: "操作",
      key: "op",
      width: isManager ? 230 : 120,
      render: (_, row) => (
        <Space size={6} wrap>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setDetail(row)}>
            查看
          </Button>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openEdit(row)}>
            编辑
          </Button>
          {isManager && row.reviewStatus === "pending" && (
            <>
              <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void doReview(row, "approve")}>
                通过
              </Button>
              <Button
                size="small"
                type="link"
                danger
                style={{ padding: 0 }}
                onClick={() => {
                  setRejectTarget(row);
                  setRejectReason("");
                }}
              >
                驳回
              </Button>
            </>
          )}
          {isManager && row.reviewStatus === "published" && (
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void doReview(row, "disable")}>
              停用
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Card
        size="small"
        title={`产品资料列表（${rows.length}）`}
        extra={
          <Space size={8} wrap>
            <Button
              size="small"
              icon={<UploadOutlined />}
              onClick={() => {
                setImportFile(null);
                setImportPreview(null);
                setImportOpen(true);
              }}
            >
              批量导入 (Excel/CSV)
            </Button>
            <Button size="small" type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              新增产品资料
            </Button>
          </Space>
        }
      >
        <Space wrap size={8} style={{ marginBottom: 12 }}>
          <Input.Search
            allowClear
            placeholder="搜索产品编号、名称、成分或商品ID"
            style={{ width: 280 }}
            onSearch={setKeyword}
          />
          <Select
            value={statusFilter}
            style={{ width: 120 }}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: "全部状态" },
              ...DOC_REVIEW_STATUSES.map((s) => ({ value: s, label: DOC_REVIEW_STATUS_LABEL[s] })),
            ]}
          />
        </Space>

        <Table
          rowKey="productNo"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          locale={{ emptyText: <Empty description="暂无产品资料" /> }}
        />
      </Card>

      <Drawer
        title={detail ? `${detail.productName}（${detail.productNo}）` : "产品资料详情"}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        width={580}
      >
        {detail && (
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="产品编号">
              <code>{detail.productNo}</code>
            </Descriptions.Item>
            <Descriptions.Item label="关联有赞商品">{detail.youzanProductId || "—"}</Descriptions.Item>
            <Descriptions.Item label="分类 / 版本">
              {detail.productCategory || "—"} · {detail.version}
            </Descriptions.Item>
            <Descriptions.Item label="审核状态">
              <Tag color={STATUS_COLOR[detail.reviewStatus]}>{DOC_REVIEW_STATUS_LABEL[detail.reviewStatus]}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="规格">{detail.specification || "—"}</Descriptions.Item>
            <Descriptions.Item label="成分信息">{detail.ingredients || "—"}</Descriptions.Item>
            <Descriptions.Item label="使用说明">{detail.instructions || "—"}</Descriptions.Item>
            <Descriptions.Item label="注意事项">{detail.precautions || "—"}</Descriptions.Item>
            <Descriptions.Item label="禁忌">
              <span style={{ color: detail.contraindications ? "#cf1322" : "#8b95a5" }}>
                {detail.contraindications || "—"}
              </span>
            </Descriptions.Item>
            <Descriptions.Item label="原始附件">{detail.sourceFile || "—"}</Descriptions.Item>
            {detail.sourceText && (
              <Descriptions.Item label="原始资料全文">
                <div className="csw-prose" style={{ maxHeight: 260, overflowY: "auto", fontSize: 13 }}>
                  {detail.sourceText}
                </div>
              </Descriptions.Item>
            )}
          </Descriptions>
        )}
      </Drawer>

      <Drawer
        title={editing ? `编辑 ${editing.productNo}` : "新增产品资料"}
        open={formOpen}
        onClose={() => setFormOpen(false)}
        width={600}
        extra={
          <Space>
            <Button onClick={() => setFormOpen(false)}>取消</Button>
            <Button type="primary" loading={saving} onClick={() => void submitForm()}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical">
          <Form.Item name="productName" label="产品名称" rules={[{ required: true, message: "请填写产品名称" }]}>
            <Input />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="youzanProductId" label="关联有赞商品（选填）">
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder="选择商品"
                  options={products.map((p) => ({
                    value: p.youzanProductId,
                    label: `${p.productName}（${p.youzanProductId}）`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="productCategory" label="产品分类">
                <Input placeholder="如：钙铁锌营养" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="version" label="资料版本">
                <Input placeholder="v1.0" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="specification" label="规格">
            <Input />
          </Form.Item>
          <Form.Item name="ingredients" label="成分信息">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="instructions" label="使用说明">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="precautions" label="注意事项">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="contraindications" label="禁忌（仅记录资料明确记载的内容）">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item label="上传原始资料文件（保留原件至 data/uploads/product/）">
            <Space>
              <label style={{ cursor: "pointer" }}>
                <input type="file" accept=".txt,.md,.docx,.pdf" style={{ display: "none" }} onChange={handleFileSelect} />
                <span className="ant-btn ant-btn-default ant-btn-sm">
                  <UploadOutlined /> 选择 TXT/MD/DOCX/PDF
                </span>
              </label>
              {uploadFile && <Tag color="blue">{uploadFile.name}</Tag>}
            </Space>
          </Form.Item>
          <Form.Item name="sourceText" label="原始资料文本（可选，上传文本类文件时自动提取）">
            <Input.TextArea rows={4} />
          </Form.Item>
        </Form>
      </Drawer>

      <Modal
        title="驳回产品资料"
        open={Boolean(rejectTarget)}
        onCancel={() => setRejectTarget(null)}
        onOk={() => rejectTarget && void doReview(rejectTarget, "reject", rejectReason)}
        okText="确认驳回"
      >
        <Input.TextArea
          rows={3}
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
          placeholder="请填写驳回原因（必填）"
        />
      </Modal>

      <Modal
        title="产品知识库批量导入（Excel / CSV）"
        width={760}
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        onOk={() => void commitBatchUpload()}
        confirmLoading={importing}
        okText="确认批量导入"
        okButtonProps={{ disabled: !importPreview || importPreview.inserted === 0 }}
      >
        <Space direction="vertical" size={14} style={{ width: "100%" }}>
          <Space wrap align="center">
            <label style={{ cursor: "pointer" }}>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                style={{ display: "none" }}
                onChange={handleBatchFileSelect}
              />
              <span className="ant-btn ant-btn-primary">
                <UploadOutlined /> 选择 Excel / CSV 文件
              </span>
            </label>
            <Button icon={<DownloadOutlined />} href={api.productDocTemplateUrl()}>
              下载 Excel 导入模板（含下拉选项）
            </Button>
            {importFile && <Tag color="processing">{importFile.name}</Tag>}
          </Space>

          {isManager && (
            <Checkbox checked={autoPublish} onChange={(e) => setAutoPublish(e.target.checked)}>
              导入后直接审核通过并建立检索索引（勾选后智能问答立即可查）
            </Checkbox>
          )}

          {importPreview && (
            <>
              <Alert
                type={importPreview.errors.length > 0 ? "warning" : "success"}
                showIcon
                message={`工作表「${importPreview.sheetName}」共 ${importPreview.totalRows} 行：将新增 ${importPreview.inserted} 条 · 跳过 ${importPreview.skipped} 条`}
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
                    title: "状态",
                    dataIndex: "action",
                    width: 72,
                    render: (v: "insert" | "skip") =>
                      v === "insert" ? <Tag color="success">新增</Tag> : <Tag>跳过</Tag>,
                  },
                  { title: "产品名称", dataIndex: "productName", ellipsis: true },
                  { title: "分类", dataIndex: "productCategory", width: 100 },
                  { title: "规格", dataIndex: "specification", width: 110, ellipsis: true },
                  { title: "说明预览", dataIndex: "instructionsPreview", ellipsis: true },
                ]}
              />
            </>
          )}
        </Space>
      </Modal>
    </Space>
  );
}
