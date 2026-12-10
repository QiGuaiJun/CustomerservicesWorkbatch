import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Popconfirm,
  Radio,
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CheckCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  LinkOutlined,
  PlusOutlined,
  RobotOutlined,
  SendOutlined,
  ShoppingOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { useSearchParams } from "react-router-dom";
import {
  PRODUCT_STATUS_LABEL,
  PRODUCT_STATUSES,
  RECOMMEND_RESULT_LABEL,
  RECOMMEND_RESULTS,
  SEND_CHANNEL_LABEL,
  SEND_CHANNELS,
  SENT_STATUS_LABEL,
  SENT_STATUSES,
  type ProductItem,
  type ProductStatus,
  type QaItem,
  type RecommendationItem,
  type RecommendResult,
  type SendChannel,
} from "@csw/shared";
import { api } from "@/features/api/client";
import { useAuth } from "@/features/auth/AuthContext";

interface StagedItem {
  product: ProductItem;
  script: string;
  scriptMode: "template" | "ai";
  scriptProvider: string | null;
  degradedReason: string | null;
  record: RecommendationItem | null;
}

interface ProductFormValues {
  youzanProductId: string;
  productName: string;
  productCategory?: string;
  spec?: string;
  price?: number;
  productStatus: ProductStatus;
  productUrl?: string;
  highlights?: string;
}

const RESULT_COLOR: Record<RecommendResult, string> = {
  no_feedback: "default",
  interested: "processing",
  purchased: "success",
  other: "warning",
};

export default function ProductsPage() {
  const { message } = App.useApp();
  const { agent } = useAuth();
  const isManager = agent?.role === "manager";
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState<string>(searchParams.get("tab") ?? "workbench");
  const [consultationNo, setConsultationNo] = useState<string>(searchParams.get("consultationNo") ?? "");
  const [customerQuestion, setCustomerQuestion] = useState<string>(searchParams.get("q") ?? "");

  // 商品列表
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [productTotal, setProductTotal] = useState(0);
  const [categories, setCategories] = useState<string[]>([]);
  const [productPage, setProductPage] = useState(1);
  const [productKeyword, setProductKeyword] = useState("");
  const [productCategory, setProductCategory] = useState("all");
  const [productStatus, setProductStatus] = useState("all");
  const [productLoading, setProductLoading] = useState(false);

  // 推荐清单（暂存）
  const [staged, setStaged] = useState<StagedItem[]>([]);
  const [activeProductId, setActiveProductId] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [savingRecord, setSavingRecord] = useState(false);

  // 商品详情抽屉
  const [detailProduct, setDetailProduct] = useState<ProductItem | null>(null);
  const [detailQas, setDetailQas] = useState<QaItem[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  // 商品新增/编辑弹窗（管理员）
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [productSaving, setProductSaving] = useState(false);
  const [productForm] = Form.useForm<ProductFormValues>();

  // CSV 导入弹窗（管理员）
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [importStrategy, setImportStrategy] = useState<"upsert" | "insert_only">("upsert");
  const [importing, setImporting] = useState(false);
  const [importReport, setImportReport] = useState<{
    total: number;
    inserted: number;
    updated: number;
    skipped: number;
    errors: Array<{ row: number; message: string }>;
  } | null>(null);

  // 标记已发送弹窗
  const [sendTarget, setSendTarget] = useState<RecommendationItem | null>(null);
  const [sendChannel, setSendChannel] = useState<SendChannel>("wecom");
  const [sendingMark, setSendingMark] = useState(false);

  // 推荐记录列表
  const [recs, setRecs] = useState<RecommendationItem[]>([]);
  const [recTotal, setRecTotal] = useState(0);
  const [recPage, setRecPage] = useState(1);
  const [recKeyword, setRecKeyword] = useState("");
  const [recSentFilter, setRecSentFilter] = useState("all");
  const [recResultFilter, setRecResultFilter] = useState("all");
  const [recLoading, setRecLoading] = useState(false);
  const [recDetail, setRecDetail] = useState<RecommendationItem | null>(null);

  const loadProducts = useCallback(async () => {
    setProductLoading(true);
    try {
      const res = await api.listProducts({
        keyword: productKeyword,
        category: productCategory,
        status: productStatus,
        page: productPage,
        pageSize: 10,
      });
      setProducts(res.items);
      setProductTotal(res.total);
      setCategories(res.categories);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载商品列表失败");
    } finally {
      setProductLoading(false);
    }
  }, [productKeyword, productCategory, productStatus, productPage, message]);

  const loadRecommendations = useCallback(async () => {
    setRecLoading(true);
    try {
      const res = await api.listRecommendations({
        keyword: recKeyword,
        sentStatus: recSentFilter,
        recommendResult: recResultFilter,
        page: recPage,
        pageSize: 15,
      });
      setRecs(res.items);
      setRecTotal(res.total);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载推荐记录失败");
    } finally {
      setRecLoading(false);
    }
  }, [recKeyword, recSentFilter, recResultFilter, recPage, message]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    if (activeTab === "records") void loadRecommendations();
  }, [activeTab, loadRecommendations]);

  const addToStaged = useCallback(
    async (product: ProductItem) => {
      if (product.productStatus === "off_sale") {
        message.warning("该商品已下架，请确认是否仍需推荐");
      }
      setActiveProductId(product.youzanProductId);
      setStaged((prev) => {
        if (prev.some((s) => s.product.youzanProductId === product.youzanProductId)) return prev;
        return [
          ...prev,
          {
            product,
            script: "",
            scriptMode: "template",
            scriptProvider: null,
            degradedReason: null,
            record: null,
          },
        ];
      });

      try {
        const res = await api.generateRecommendScript({
          youzanProductId: product.youzanProductId,
          customerQuestion: customerQuestion || undefined,
          useAi: false,
        });
        setStaged((prev) =>
          prev.map((s) =>
            s.product.youzanProductId === product.youzanProductId && !s.script
              ? {
                  ...s,
                  script: res.script,
                  scriptMode: res.mode,
                  scriptProvider: res.provider,
                  degradedReason: res.degradedReason,
                }
              : s,
          ),
        );
      } catch {
        // 模板拉取失败时保留空话术供手写
      }
    },
    [customerQuestion, message],
  );

  // 支持从问答页带 productId 直接加入推荐清单
  useEffect(() => {
    const preProductId = searchParams.get("productId");
    if (!preProductId) return;
    void api
      .getProduct(preProductId)
      .then(({ item }) => addToStaged(item))
      .catch(() => undefined);
    // 消费掉一次性 productId 参数
    const next = new URLSearchParams(searchParams);
    next.delete("productId");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, addToStaged]);

  const activeStaged = staged.find((s) => s.product.youzanProductId === activeProductId) ?? staged[0] ?? null;

  const moveStaged = (index: number, delta: -1 | 1) => {
    setStaged((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeStaged = (productId: string) => {
    setStaged((prev) => prev.filter((s) => s.product.youzanProductId !== productId));
    if (activeProductId === productId) setActiveProductId(null);
  };

  const updateStagedScript = (productId: string, script: string) => {
    setStaged((prev) => prev.map((s) => (s.product.youzanProductId === productId ? { ...s, script } : s)));
  };

  const handleGenerateAiScript = async (item: StagedItem) => {
    setAiLoading(true);
    try {
      const res = await api.generateRecommendScript({
        youzanProductId: item.product.youzanProductId,
        customerQuestion: customerQuestion || undefined,
        useAi: true,
      });
      setStaged((prev) =>
        prev.map((s) =>
          s.product.youzanProductId === item.product.youzanProductId
            ? {
                ...s,
                script: res.script,
                scriptMode: res.mode,
                scriptProvider: res.provider,
                degradedReason: res.degradedReason,
              }
            : s,
        ),
      );
      if (res.degradedReason) {
        message.warning(`已降级为标准模板：${res.degradedReason}`);
      } else {
        message.success(`AI 话术已生成（${res.provider ?? "默认模型"}），请核对后使用`);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "生成话术失败");
    } finally {
      setAiLoading(false);
    }
  };

  const ensureRecordSaved = async (item: StagedItem): Promise<RecommendationItem> => {
    if (item.record) {
      if (item.record.recommendScript !== item.script) {
        const { item: updated } = await api.updateRecommendation(item.record.no, { recommendScript: item.script });
        setStaged((prev) =>
          prev.map((s) => (s.product.youzanProductId === item.product.youzanProductId ? { ...s, record: updated } : s)),
        );
        return updated;
      }
      return item.record;
    }
    const { item: created } = await api.createRecommendation({
      youzanProductId: item.product.youzanProductId,
      consultationNo: consultationNo.trim() || null,
      recommendScript: item.script,
    });
    setStaged((prev) =>
      prev.map((s) => (s.product.youzanProductId === item.product.youzanProductId ? { ...s, record: created } : s)),
    );
    return created;
  };

  const handleSaveRecord = async (item: StagedItem) => {
    setSavingRecord(true);
    try {
      const rec = await ensureRecordSaved(item);
      message.success(`已保存推荐记录 ${rec.no}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存推荐记录失败");
    } finally {
      setSavingRecord(false);
    }
  };

  const handleCopyAction = async (item: StagedItem, target: "script" | "link") => {
    const text = target === "script" ? item.script.trim() : item.product.productUrl.trim();
    if (!text) {
      message.warning(target === "script" ? "话术内容为空，无法复制" : "该商品未配置有赞链接，无法复制");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      message.warning("浏览器阻止了剪贴板访问，请手动复制");
    }

    try {
      const rec = await ensureRecordSaved(item);
      const { item: updated } = await api.recordRecommendationCopy(rec.no, target);
      setStaged((prev) =>
        prev.map((s) => (s.product.youzanProductId === item.product.youzanProductId ? { ...s, record: updated } : s)),
      );
      message.success(
        target === "script"
          ? `话术已复制并打点（${updated.no}，不会自动标为已发送）`
          : `商品链接已复制并打点（${updated.no}，原始链接未拼接）`,
      );
    } catch (err) {
      message.error(err instanceof Error ? err.message : "复制打点记录失败");
    }
  };

  const openMarkSent = async (item: StagedItem) => {
    try {
      const rec = await ensureRecordSaved(item);
      setSendChannel(rec.sendChannel ?? "wecom");
      setSendTarget(rec);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "创建推荐记录失败");
    }
  };

  const confirmMarkSent = async () => {
    if (!sendTarget) return;
    setSendingMark(true);
    try {
      const { item: updated } = await api.updateRecommendation(sendTarget.no, {
        sentStatus: "sent",
        sendChannel,
      });
      setStaged((prev) => prev.map((s) => (s.record?.no === updated.no ? { ...s, record: updated } : s)));
      setRecs((prev) => prev.map((r) => (r.no === updated.no ? updated : r)));
      if (recDetail?.no === updated.no) setRecDetail(updated);
      message.success(`已标记 ${updated.no} 为「已发送（${SEND_CHANNEL_LABEL[sendChannel]}）」`);
      setSendTarget(null);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "标记发送失败");
    } finally {
      setSendingMark(false);
    }
  };

  const handleUpdateResult = async (rec: RecommendationItem, recommendResult: RecommendResult) => {
    try {
      const { item: updated } = await api.updateRecommendation(rec.no, { recommendResult });
      setStaged((prev) => prev.map((s) => (s.record?.no === updated.no ? { ...s, record: updated } : s)));
      setRecs((prev) => prev.map((r) => (r.no === updated.no ? updated : r)));
      if (recDetail?.no === updated.no) setRecDetail(updated);
      message.success(`推荐结果已更新为「${RECOMMEND_RESULT_LABEL[recommendResult]}」`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "更新推荐结果失败");
    }
  };

  const openProductDetail = async (product: ProductItem) => {
    setDetailProduct(product);
    setDetailQas([]);
    setDetailLoading(true);
    try {
      const res = await api.getProduct(product.youzanProductId);
      setDetailProduct(res.item);
      setDetailQas(res.relatedQas);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载商品详情失败");
    } finally {
      setDetailLoading(false);
    }
  };

  const openProductForm = (product: ProductItem | null) => {
    setEditingProduct(product);
    if (product) {
      productForm.setFieldsValue({
        youzanProductId: product.youzanProductId,
        productName: product.productName,
        productCategory: product.productCategory,
        spec: product.spec,
        price: product.price,
        productStatus: product.productStatus,
        productUrl: product.productUrl,
        highlights: product.highlights ?? "",
      });
    } else {
      productForm.resetFields();
      productForm.setFieldsValue({ productStatus: "on_sale", price: 0 });
    }
    setProductModalOpen(true);
  };

  const submitProductForm = async () => {
    try {
      const values = await productForm.validateFields();
      setProductSaving(true);
      if (editingProduct) {
        await api.updateProduct(editingProduct.youzanProductId, {
          productName: values.productName,
          productCategory: values.productCategory,
          spec: values.spec,
          price: values.price,
          productStatus: values.productStatus,
          productUrl: values.productUrl,
          highlights: values.highlights || null,
        });
        message.success("商品信息已更新");
      } else {
        await api.createProduct({
          youzanProductId: values.youzanProductId,
          productName: values.productName,
          productCategory: values.productCategory,
          spec: values.spec,
          price: values.price,
          productStatus: values.productStatus,
          productUrl: values.productUrl,
          highlights: values.highlights || null,
        });
        message.success("商品已保存");
      }
      setProductModalOpen(false);
      void loadProducts();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(err instanceof Error ? err.message : "保存商品失败");
    } finally {
      setProductSaving(false);
    }
  };

  const toggleProductStatus = async (product: ProductItem) => {
    const next: ProductStatus = product.productStatus === "on_sale" ? "off_sale" : "on_sale";
    try {
      await api.updateProduct(product.youzanProductId, { productStatus: next });
      message.success(`已设为「${PRODUCT_STATUS_LABEL[next]}」`);
      void loadProducts();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "更新状态失败");
    }
  };

  const handleCsvFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(typeof reader.result === "string" ? reader.result : "");
    };
    reader.readAsText(file, "utf-8");
    e.target.value = "";
  };

  const submitCsvImport = async () => {
    if (!csvText.trim()) {
      message.warning("请先选择 CSV 文件或粘贴内容");
      return;
    }
    setImporting(true);
    try {
      const report = await api.importProductsCsv(csvText, importStrategy);
      setImportReport(report);
      message.success(`导入完成：新增 ${report.inserted} 条，更新 ${report.updated} 条，跳过 ${report.skipped} 条`);
      void loadProducts();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "导入失败");
    } finally {
      setImporting(false);
    }
  };

  const productColumns: ColumnsType<ProductItem> = [
    {
      title: "商品信息",
      key: "name",
      render: (_, row) => (
        <div>
          <div style={{ fontWeight: 500, color: "#1f2329" }}>{row.productName}</div>
          <div style={{ fontSize: 12, color: "#8b95a5" }}>
            <span style={{ fontFamily: "monospace" }}>{row.youzanProductId}</span>
            {row.spec ? ` · ${row.spec}` : ""}
          </div>
        </div>
      ),
    },
    {
      title: "分类",
      dataIndex: "productCategory",
      width: 110,
      render: (v: string) => (v ? <Tag>{v}</Tag> : <span style={{ color: "#8b95a5" }}>—</span>),
    },
    {
      title: "价格",
      dataIndex: "price",
      width: 86,
      render: (v: number) => <span style={{ fontWeight: 500 }}>¥{v.toFixed(2).replace(/\.00$/, "")}</span>,
    },
    {
      title: "状态",
      dataIndex: "productStatus",
      width: 78,
      render: (s: ProductStatus) => (
        <Tag color={s === "on_sale" ? "success" : "default"}>{PRODUCT_STATUS_LABEL[s]}</Tag>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: isManager ? 210 : 130,
      render: (_, row) => {
        const inList = staged.some((s) => s.product.youzanProductId === row.youzanProductId);
        return (
          <Space size={6} wrap>
            <Button
              size="small"
              type={inList ? "default" : "primary"}
              ghost={!inList}
              onClick={() => void addToStaged(row)}
            >
              {inList ? "已入清单" : "加入清单"}
            </Button>
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void openProductDetail(row)}>
              详情
            </Button>
            {isManager && (
              <>
                <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openProductForm(row)}>
                  编辑
                </Button>
                <Popconfirm
                  title={row.productStatus === "on_sale" ? "确认下架该商品？" : "确认重新上架？"}
                  onConfirm={() => void toggleProductStatus(row)}
                >
                  <Button size="small" type="link" style={{ padding: 0 }}>
                    {row.productStatus === "on_sale" ? "下架" : "上架"}
                  </Button>
                </Popconfirm>
              </>
            )}
          </Space>
        );
      },
    },
  ];

  const recColumns: ColumnsType<RecommendationItem> = [
    {
      title: "推荐编号",
      dataIndex: "no",
      width: 155,
      render: (no: string) => <span style={{ fontFamily: "monospace", fontSize: 12 }}>{no}</span>,
    },
    {
      title: "关联咨询",
      dataIndex: "consultationNo",
      width: 150,
      render: (v: string | null) =>
        v ? <Tag style={{ fontFamily: "monospace", fontSize: 11 }}>{v}</Tag> : <span style={{ color: "#8b95a5" }}>—</span>,
    },
    {
      title: "商品快照",
      key: "snapshot",
      render: (_, row) => (
        <div>
          <div style={{ fontWeight: 500 }}>{row.productNameSnapshot}</div>
          <div style={{ fontSize: 12, color: "#8b95a5" }}>
            {row.productSpecSnapshot || "无规格"} · ¥{row.priceSnapshot}
          </div>
        </div>
      ),
    },
    {
      title: "复制打点",
      key: "copy",
      width: 125,
      render: (_, row) => (
        <span style={{ fontSize: 12, color: "#5f6b7a" }}>
          话术 {row.copiedScriptCount} · 链接 {row.copiedLinkCount}
        </span>
      ),
    },
    {
      title: "发送状态",
      key: "sent",
      width: 150,
      render: (_, row) =>
        row.sentStatus === "sent" ? (
          <Tag color="success">
            已发送{row.sendChannel ? ` · ${SEND_CHANNEL_LABEL[row.sendChannel]}` : ""}
          </Tag>
        ) : (
          <Space size={6}>
            <Tag>未发送</Tag>
            <Button
              size="small"
              type="link"
              style={{ padding: 0 }}
              onClick={() => {
                setSendChannel(row.sendChannel ?? "wecom");
                setSendTarget(row);
              }}
            >
              标记已发送
            </Button>
          </Space>
        ),
    },
    {
      title: "推荐结果（独立回填）",
      key: "result",
      width: 140,
      render: (_, row) => (
        <Select
          size="small"
          value={row.recommendResult}
          style={{ width: 112 }}
          onChange={(val: RecommendResult) => void handleUpdateResult(row, val)}
          options={RECOMMEND_RESULTS.map((r) => ({ value: r, label: RECOMMEND_RESULT_LABEL[r] }))}
        />
      ),
    },
    {
      title: "客服 / 时间",
      key: "meta",
      width: 155,
      render: (_, row) => (
        <div style={{ fontSize: 12, color: "#5f6b7a" }}>
          <div>{row.agentName ?? row.agentId}</div>
          <div style={{ color: "#8b95a5" }}>{row.recommendTime.slice(0, 16)}</div>
        </div>
      ),
    },
    {
      title: "操作",
      key: "op",
      width: 72,
      render: (_, row) => (
        <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setRecDetail(row)}>
          详情
        </Button>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Alert
        type="info"
        showIcon
        message={
          <Space wrap size={12}>
            <span>当前推荐上下文：</span>
            <Input
              size="small"
              style={{ width: 200 }}
              prefix={<span style={{ color: "#8b95a5", fontSize: 12 }}>咨询号</span>}
              placeholder="选填，如 ZX20261209-0001"
              value={consultationNo}
              onChange={(e) => setConsultationNo(e.target.value)}
              allowClear
            />
            <Input
              size="small"
              style={{ width: 280 }}
              prefix={<span style={{ color: "#8b95a5", fontSize: 12 }}>客户问题</span>}
              placeholder="选填，用于生成更贴合场景的推荐话术"
              value={customerQuestion}
              onChange={(e) => setCustomerQuestion(e.target.value)}
              allowClear
            />
          </Space>
        }
      />

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: "workbench",
            label: (
              <span>
                <ShoppingOutlined /> 商品搜索与推荐清单{" "}
                {staged.length > 0 && <Badge count={staged.length} size="small" style={{ marginLeft: 4 }} />}
              </span>
            ),
            children: (
              <Row gutter={16} align="top">
                <Col span={14}>
                  <Card
                    size="small"
                    title="商品库（有赞商品 T05）"
                    extra={
                      isManager ? (
                        <Space size={8}>
                          <Button size="small" icon={<UploadOutlined />} onClick={() => { setImportReport(null); setImportOpen(true); }}>
                            CSV 导入
                          </Button>
                          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openProductForm(null)}>
                            新增商品
                          </Button>
                        </Space>
                      ) : (
                        <span style={{ fontSize: 12, color: "#8b95a5" }}>商品信息由管理员维护</span>
                      )
                    }
                  >
                    <Space wrap size={8} style={{ marginBottom: 12 }}>
                      <Input.Search
                        allowClear
                        placeholder="搜索商品名称、ID、规格"
                        style={{ width: 240 }}
                        onSearch={(val) => {
                          setProductKeyword(val);
                          setProductPage(1);
                        }}
                      />
                      <Select
                        value={productCategory}
                        style={{ width: 130 }}
                        onChange={(v) => {
                          setProductCategory(v);
                          setProductPage(1);
                        }}
                        options={[
                          { value: "all", label: "全部分类" },
                          ...categories.map((c) => ({ value: c, label: c })),
                        ]}
                      />
                      <Select
                        value={productStatus}
                        style={{ width: 110 }}
                        onChange={(v) => {
                          setProductStatus(v);
                          setProductPage(1);
                        }}
                        options={[
                          { value: "all", label: "全部状态" },
                          ...PRODUCT_STATUSES.map((s) => ({ value: s, label: PRODUCT_STATUS_LABEL[s] })),
                        ]}
                      />
                    </Space>

                    <Table
                      rowKey="youzanProductId"
                      size="small"
                      loading={productLoading}
                      columns={productColumns}
                      dataSource={products}
                      pagination={{
                        current: productPage,
                        pageSize: 10,
                        total: productTotal,
                        showTotal: (t) => `共 ${t} 件商品`,
                        onChange: (p) => setProductPage(p),
                      }}
                    />
                  </Card>
                </Col>

                <Col span={10}>
                  <Card
                    size="small"
                    title={`推荐清单（${staged.length}）`}
                    extra={
                      staged.length > 0 && (
                        <Button size="small" type="link" danger onClick={() => { setStaged([]); setActiveProductId(null); }}>
                          清空
                        </Button>
                      )
                    }
                    style={{ marginBottom: 16 }}
                  >
                    {staged.length === 0 ? (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description="从左侧选择商品加入推荐清单，支持排序、编辑话术与独立打点"
                      />
                    ) : (
                      <List
                        size="small"
                        dataSource={staged}
                        renderItem={(item, idx) => {
                          const selected = activeStaged?.product.youzanProductId === item.product.youzanProductId;
                          return (
                            <List.Item
                              style={{
                                cursor: "pointer",
                                padding: "8px 10px",
                                borderRadius: 6,
                                background: selected ? "#f0f7ff" : "transparent",
                                border: selected ? "1px solid #91caff" : "1px solid transparent",
                                marginBottom: 4,
                              }}
                              onClick={() => setActiveProductId(item.product.youzanProductId)}
                              actions={[
                                <Tooltip title="上移" key="up">
                                  <Button
                                    size="small"
                                    type="text"
                                    disabled={idx === 0}
                                    icon={<ArrowUpOutlined />}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      moveStaged(idx, -1);
                                    }}
                                  />
                                </Tooltip>,
                                <Tooltip title="下移" key="down">
                                  <Button
                                    size="small"
                                    type="text"
                                    disabled={idx === staged.length - 1}
                                    icon={<ArrowDownOutlined />}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      moveStaged(idx, 1);
                                    }}
                                  />
                                </Tooltip>,
                                <Button
                                  key="del"
                                  size="small"
                                  type="text"
                                  danger
                                  icon={<DeleteOutlined />}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeStaged(item.product.youzanProductId);
                                  }}
                                />,
                              ]}
                            >
                              <List.Item.Meta
                                title={
                                  <Space size={6}>
                                    <span>{idx + 1}. {item.product.productName}</span>
                                    {item.record && <Tag color="blue" style={{ fontSize: 11 }}>{item.record.no}</Tag>}
                                  </Space>
                                }
                                description={
                                  <span style={{ fontSize: 12 }}>
                                    ¥{item.product.price} · {item.product.spec || "默认规格"}
                                    {item.record?.sentStatus === "sent" && (
                                      <Tag color="success" style={{ marginLeft: 6, fontSize: 11 }}>
                                        已发送
                                      </Tag>
                                    )}
                                  </span>
                                }
                              />
                            </List.Item>
                          );
                        }}
                      />
                    )}
                  </Card>

                  {activeStaged && (
                    <Card
                      size="small"
                      title={`推荐操作台：${activeStaged.product.productName}`}
                      extra={
                        <Tag color={activeStaged.scriptMode === "ai" ? "blue" : "default"}>
                          {activeStaged.scriptMode === "ai" ? `AI 生成 (${activeStaged.scriptProvider ?? ""})` : "本地模板 · 0 Token"}
                        </Tag>
                      }
                    >
                      <Space direction="vertical" size={12} style={{ width: "100%" }}>
                        {activeStaged.degradedReason && (
                          <Alert type="warning" showIcon message={activeStaged.degradedReason} />
                        )}

                        <div style={{ fontSize: 12, color: "#5f6b7a" }}>
                          商品链接（原始链接，不自行拼接）：{" "}
                          {activeStaged.product.productUrl ? (
                            <Typography.Link href={activeStaged.product.productUrl} target="_blank" rel="noreferrer">
                              {activeStaged.product.productUrl}
                            </Typography.Link>
                          ) : (
                            <span style={{ color: "#d46b08" }}>未配置链接</span>
                          )}
                        </div>

                        <div>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                            <Typography.Text strong style={{ fontSize: 13 }}>
                              推荐话术（可手改）
                            </Typography.Text>
                            <Button
                              size="small"
                              icon={<RobotOutlined />}
                              loading={aiLoading}
                              onClick={() => void handleGenerateAiScript(activeStaged)}
                            >
                              AI 润色话术（按需调用）
                            </Button>
                          </div>
                          <Input.TextArea
                            rows={6}
                            value={activeStaged.script}
                            onChange={(e) => updateStagedScript(activeStaged.product.youzanProductId, e.target.value)}
                            placeholder="编辑推荐话术..."
                          />
                        </div>

                        <Space wrap size={8}>
                          <Button
                            type="primary"
                            icon={<CopyOutlined />}
                            onClick={() => void handleCopyAction(activeStaged, "script")}
                          >
                            复制话术{activeStaged.record ? ` (${activeStaged.record.copiedScriptCount})` : ""}
                          </Button>
                          <Button
                            icon={<LinkOutlined />}
                            disabled={!activeStaged.product.productUrl}
                            onClick={() => void handleCopyAction(activeStaged, "link")}
                          >
                            复制链接{activeStaged.record ? ` (${activeStaged.record.copiedLinkCount})` : ""}
                          </Button>
                          <Button
                            icon={<SendOutlined />}
                            onClick={() => void openMarkSent(activeStaged)}
                          >
                            {activeStaged.record?.sentStatus === "sent" ? "更新发送渠道" : "标记已发送"}
                          </Button>
                          <Button
                            loading={savingRecord}
                            icon={<CheckCircleOutlined />}
                            onClick={() => void handleSaveRecord(activeStaged)}
                          >
                            {activeStaged.record ? "保存修改" : "保存推荐记录"}
                          </Button>
                        </Space>

                        {activeStaged.record && (
                          <div style={{ padding: "8px 10px", background: "#fafafa", borderRadius: 6, fontSize: 12 }}>
                            <Space wrap size={12}>
                              <span>
                                编号：<code>{activeStaged.record.no}</code>
                              </span>
                              <span>
                                发送状态：
                                <Tag color={activeStaged.record.sentStatus === "sent" ? "success" : "default"}>
                                  {SENT_STATUS_LABEL[activeStaged.record.sentStatus]}
                                  {activeStaged.record.sendChannel
                                    ? ` · ${SEND_CHANNEL_LABEL[activeStaged.record.sendChannel]}`
                                    : ""}
                                </Tag>
                              </span>
                              <span>
                                推荐结果：
                                <Select
                                  size="small"
                                  style={{ width: 100 }}
                                  value={activeStaged.record.recommendResult}
                                  onChange={(val: RecommendResult) => void handleUpdateResult(activeStaged.record!, val)}
                                  options={RECOMMEND_RESULTS.map((r) => ({
                                    value: r,
                                    label: RECOMMEND_RESULT_LABEL[r],
                                  }))}
                                />
                              </span>
                            </Space>
                          </div>
                        )}

                        <div style={{ fontSize: 12, color: "#8b95a5" }}>
                          说明：「已复制」「已发送」「推荐结果」三态独立记录，复制话术/链接不会自动标为已发送，已发送也不会自动推断为已购买。
                        </div>
                      </Space>
                    </Card>
                  )}
                </Col>
              </Row>
            ),
          },
          {
            key: "records",
            label: `推荐记录（${recTotal}）`,
            children: (
              <Card size="small">
                <Space wrap size={8} style={{ marginBottom: 12 }}>
                  <Input.Search
                    allowClear
                    placeholder="搜索推荐编号、咨询号、商品ID/名称"
                    style={{ width: 260 }}
                    onSearch={(val) => {
                      setRecKeyword(val);
                      setRecPage(1);
                    }}
                  />
                  <Select
                    value={recSentFilter}
                    style={{ width: 120 }}
                    onChange={(v) => {
                      setRecSentFilter(v);
                      setRecPage(1);
                    }}
                    options={[
                      { value: "all", label: "全部发送态" },
                      ...SENT_STATUSES.map((s) => ({ value: s, label: SENT_STATUS_LABEL[s] })),
                    ]}
                  />
                  <Select
                    value={recResultFilter}
                    style={{ width: 120 }}
                    onChange={(v) => {
                      setRecResultFilter(v);
                      setRecPage(1);
                    }}
                    options={[
                      { value: "all", label: "全部结果" },
                      ...RECOMMEND_RESULTS.map((r) => ({ value: r, label: RECOMMEND_RESULT_LABEL[r] })),
                    ]}
                  />
                  <Button onClick={() => void loadRecommendations()}>刷新</Button>
                </Space>

                <Table
                  rowKey="no"
                  size="small"
                  loading={recLoading}
                  columns={recColumns}
                  dataSource={recs}
                  scroll={{ x: 1050 }}
                  pagination={{
                    current: recPage,
                    pageSize: 15,
                    total: recTotal,
                    showTotal: (t) => `共 ${t} 条推荐记录`,
                    onChange: (p) => setRecPage(p),
                  }}
                />
              </Card>
            ),
          },
        ]}
      />

      {/* 商品详情抽屉 */}
      <Drawer
        title={detailProduct ? `商品详情：${detailProduct.productName}` : "商品详情"}
        open={Boolean(detailProduct)}
        onClose={() => setDetailProduct(null)}
        width={520}
        extra={
          detailProduct && (
            <Button
              type="primary"
              size="small"
              onClick={() => {
                void addToStaged(detailProduct);
                setDetailProduct(null);
              }}
            >
              加入推荐清单
            </Button>
          )
        }
      >
        {detailProduct && (
          <Space direction="vertical" size={16} style={{ width: "100%" }}>
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="有赞商品ID">
                <code>{detailProduct.youzanProductId}</code>
              </Descriptions.Item>
              <Descriptions.Item label="分类">{detailProduct.productCategory || "—"}</Descriptions.Item>
              <Descriptions.Item label="规格">{detailProduct.spec || "—"}</Descriptions.Item>
              <Descriptions.Item label="价格">¥{detailProduct.price}</Descriptions.Item>
              <Descriptions.Item label="上下架状态">
                <Tag color={detailProduct.productStatus === "on_sale" ? "success" : "default"}>
                  {PRODUCT_STATUS_LABEL[detailProduct.productStatus]}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="商品链接">
                {detailProduct.productUrl ? (
                  <Space direction="vertical" size={4}>
                    <Typography.Link href={detailProduct.productUrl} target="_blank" rel="noreferrer">
                      {detailProduct.productUrl}
                    </Typography.Link>
                  </Space>
                ) : (
                  "—"
                )}
              </Descriptions.Item>
              <Descriptions.Item label="卖点说明">{detailProduct.highlights || "—"}</Descriptions.Item>
              <Descriptions.Item label="更新时间">{detailProduct.updatedAt}</Descriptions.Item>
            </Descriptions>

            <div>
              <Typography.Text strong style={{ fontSize: 13 }}>
                关联已发布 QA（{detailQas.length}）
              </Typography.Text>
              <div style={{ marginTop: 8 }}>
                {detailLoading ? (
                  <span style={{ color: "#8b95a5", fontSize: 12 }}>加载中...</span>
                ) : detailQas.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无关联 QA（可在 QA 管理页绑定本商品）" />
                ) : (
                  <Space direction="vertical" size={8} style={{ width: "100%" }}>
                    {detailQas.map((qa) => (
                      <Card key={qa.id} size="small">
                        <div style={{ fontWeight: 500, marginBottom: 4 }}>
                          {qa.question} <Tag style={{ marginLeft: 6 }}>{qa.id}</Tag>
                        </div>
                        <div style={{ fontSize: 12, color: "#5f6b7a" }}>{qa.answer}</div>
                      </Card>
                    ))}
                  </Space>
                )}
              </div>
            </div>
          </Space>
        )}
      </Drawer>

      {/* 新增/编辑商品弹窗 */}
      <Modal
        title={editingProduct ? `编辑商品 ${editingProduct.youzanProductId}` : "新增商品"}
        open={productModalOpen}
        onCancel={() => setProductModalOpen(false)}
        onOk={() => void submitProductForm()}
        confirmLoading={productSaving}
        okText="保存"
        destroyOnClose
      >
        <Form form={productForm} layout="vertical" preserve={false}>
          <Form.Item
            name="youzanProductId"
            label="有赞商品ID"
            rules={[{ required: true, message: "请输入有赞商品ID" }]}
          >
            <Input disabled={Boolean(editingProduct)} placeholder="例如：YZ-10006" />
          </Form.Item>
          <Form.Item name="productName" label="商品名称" rules={[{ required: true, message: "请输入商品名称" }]}>
            <Input placeholder="完整商品名称" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="productCategory" label="商品分类">
                <Input placeholder="如：钙铁锌营养" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="spec" label="规格">
                <Input placeholder="如：60片/瓶" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="price" label="价格（元）">
                <InputNumber min={0} precision={2} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="productStatus" label="上下架状态" rules={[{ required: true }]}>
                <Select options={PRODUCT_STATUSES.map((s) => ({ value: s, label: PRODUCT_STATUS_LABEL[s] }))} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            name="productUrl"
            label="商品链接（原样填有赞链接，禁止拼接）"
            extra="必须为 http:// 或 https:// 完整链接，可留空"
          >
            <Input placeholder="https://..." />
          </Form.Item>
          <Form.Item name="highlights" label="卖点与服用要点（用于本地模板话术）">
            <Input.TextArea rows={2} placeholder="简要说明商品特点，不含违规功效承诺" maxLength={500} showCount />
          </Form.Item>
        </Form>
      </Modal>

      {/* CSV 批量导入弹窗 */}
      <Modal
        title="商品 CSV 批量导入（T05）"
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        onOk={() => void submitCsvImport()}
        confirmLoading={importing}
        okText="开始导入"
        width={620}
      >
        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <Space>
              <Button size="small" icon={<DownloadOutlined />} href={api.productTemplateUrl()}>
                下载 T05 模板 CSV
              </Button>
              <label style={{ cursor: "pointer" }}>
                <input type="file" accept=".csv,text/csv" style={{ display: "none" }} onChange={handleCsvFileChange} />
                <span className="ant-btn ant-btn-default ant-btn-sm">
                  <UploadOutlined /> 选择本地 CSV 文件
                </span>
              </label>
            </Space>
            <Radio.Group
              size="small"
              value={importStrategy}
              onChange={(e) => setImportStrategy(e.target.value)}
              options={[
                { value: "upsert", label: "按商品ID去重更新" },
                { value: "insert_only", label: "仅新增（跳过已有）" },
              ]}
            />
          </div>

          <Input.TextArea
            rows={8}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="也可直接粘贴 CSV 文本（首行为中文表头：有赞商品ID,商品名称,商品分类,规格,价格,上下架状态,商品链接,卖点说明）"
          />

          {importReport && (
            <Alert
              type={importReport.errors.length > 0 ? "warning" : "success"}
              showIcon
              message={`共 ${importReport.total} 行：新增 ${importReport.inserted}、更新 ${importReport.updated}、跳过 ${importReport.skipped}、错误 ${importReport.errors.length}`}
              description={
                importReport.errors.length > 0 && (
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12 }}>
                    {importReport.errors.slice(0, 8).map((e, i) => (
                      <li key={i}>
                        第 {e.row} 行：{e.message}
                      </li>
                    ))}
                  </ul>
                )
              }
            />
          )}
        </Space>
      </Modal>

      {/* 标记已发送弹窗 */}
      <Modal
        title={sendTarget ? `标记已发送：${sendTarget.no}` : "标记已发送"}
        open={Boolean(sendTarget)}
        onCancel={() => setSendTarget(null)}
        onOk={() => void confirmMarkSent()}
        confirmLoading={sendingMark}
        okText="确认已发送"
      >
        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          <div style={{ fontSize: 13 }}>请选择实际发送给客户的渠道（必填）：</div>
          <Radio.Group
            value={sendChannel}
            onChange={(e) => setSendChannel(e.target.value)}
            options={SEND_CHANNELS.map((c) => ({ value: c, label: SEND_CHANNEL_LABEL[c] }))}
          />
          <div style={{ fontSize: 12, color: "#8b95a5" }}>
            标记已发送不会改变「推荐结果」，客户反馈或下单后请单独回填结果。
          </div>
        </Space>
      </Modal>

      {/* 推荐记录详情抽屉 */}
      <Drawer
        title={recDetail ? `推荐记录 ${recDetail.no}` : "推荐记录详情"}
        open={Boolean(recDetail)}
        onClose={() => setRecDetail(null)}
        width={480}
      >
        {recDetail && (
          <Space direction="vertical" size={16} style={{ width: "100%" }}>
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="推荐编号">
                <code>{recDetail.no}</code>
              </Descriptions.Item>
              <Descriptions.Item label="关联咨询">{recDetail.consultationNo || "—"}</Descriptions.Item>
              <Descriptions.Item label="商品快照">
                {recDetail.productNameSnapshot}（{recDetail.productSpecSnapshot || "无规格"} · ¥{recDetail.priceSnapshot}）
              </Descriptions.Item>
              <Descriptions.Item label="商品链接">
                {recDetail.productUrl ? (
                  <Typography.Link href={recDetail.productUrl} target="_blank" rel="noreferrer">
                    {recDetail.productUrl}
                  </Typography.Link>
                ) : (
                  "—"
                )}
              </Descriptions.Item>
              <Descriptions.Item label="复制打点">
                话术 {recDetail.copiedScriptCount} 次 / 链接 {recDetail.copiedLinkCount} 次
              </Descriptions.Item>
              <Descriptions.Item label="发送状态">
                <Tag color={recDetail.sentStatus === "sent" ? "success" : "default"}>
                  {SENT_STATUS_LABEL[recDetail.sentStatus]}
                  {recDetail.sendChannel ? ` · ${SEND_CHANNEL_LABEL[recDetail.sendChannel]}` : ""}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="推荐结果">
                <Tag color={RESULT_COLOR[recDetail.recommendResult]}>
                  {RECOMMEND_RESULT_LABEL[recDetail.recommendResult]}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="推荐客服 / 时间">
                {recDetail.agentName ?? recDetail.agentId} · {recDetail.recommendTime}
              </Descriptions.Item>
            </Descriptions>

            <div>
              <Typography.Text strong style={{ fontSize: 13 }}>
                <EditOutlined /> 推荐话术
              </Typography.Text>
              <div
                style={{
                  marginTop: 6,
                  padding: 10,
                  background: "#fafafa",
                  borderRadius: 6,
                  whiteSpace: "pre-wrap",
                  fontSize: 13,
                }}
              >
                {recDetail.recommendScript || "（无话术内容）"}
              </div>
            </div>
          </Space>
        )}
      </Drawer>
    </Space>
  );
}
