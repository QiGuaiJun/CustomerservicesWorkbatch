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
  DatabaseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  LinkOutlined,
  PlusOutlined,
  PushpinFilled,
  PushpinOutlined,
  RobotOutlined,
  SendOutlined,
  ShoppingOutlined,
  SyncOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { useSearchParams } from "react-router-dom";
import {
  PRODUCT_MATCH_STATUS_LABEL,
  PRODUCT_MATCH_STATUSES,
  PRODUCT_STATUS_LABEL,
  PRODUCT_STATUSES,
  RECOMMEND_MODE_LABEL,
  RECOMMEND_MODES,
  RECOMMEND_RESULT_LABEL,
  RECOMMEND_RESULTS,
  SALES_CHANNELS,
  SEND_CHANNEL_LABEL,
  SEND_CHANNELS,
  SENT_STATUS_LABEL,
  SENT_STATUSES,
  type ProductItem,
  type ProductMatchStatus,
  type ProductStatus,
  type QaItem,
  type RecommendationItem,
  type RecommendMode,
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
  salesChannel: string;
  skuCode?: string;
  categoryL1?: string;
  categoryL2?: string;
  productLine?: string;
  spec?: string;
  unitSpec?: string;
  packQty?: string;
  usageMethod?: string;
  supplyDays?: string;
  price?: number;
  stock?: number;
  productStatus: ProductStatus;
  saleState?: string;
  recommendMode: RecommendMode;
  isPinned?: boolean;
  matchStatus?: ProductMatchStatus;
  productUrl?: string;
  highlights?: string;
}

const RESULT_COLOR: Record<RecommendResult, string> = {
  no_feedback: "default",
  interested: "processing",
  purchased: "success",
  other: "warning",
};

const CHANNEL_COLOR: Record<string, string> = {
  云购商城: "green",
  双平台售卖: "cyan",
  "森宇会员（线下门店）": "purple",
};

const SALE_STATE_COLOR: Record<string, string> = {
  销售中: "success",
  部分售罄: "processing",
  门店在售: "purple",
  已售罄: "warning",
  "仓库中（下架）": "default",
};

export default function ProductsPage() {
  const { message } = App.useApp();
  const { agent } = useAuth();
  const isManager = agent?.role === "manager";
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = searchParams.get("tab") === "workbench" ? "pool" : (searchParams.get("tab") ?? "pool");
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [consultationNo, setConsultationNo] = useState<string>(searchParams.get("consultationNo") ?? "");
  const [customerQuestion, setCustomerQuestion] = useState<string>(searchParams.get("q") ?? "");

  // 统计与筛选选项
  const [stats, setStats] = useState({
    totalArchive: 0,
    inPool: 0,
    onSale: 0,
    offSale: 0,
    offlineStore: 0,
    needsReview: 0,
  });
  const [categoriesL1, setCategoriesL1] = useState<string[]>([]);
  const [categoriesL2, setCategoriesL2] = useState<string[]>([]);
  const [channels, setChannels] = useState<string[]>([]);
  const [saleStates, setSaleStates] = useState<string[]>([]);

  // 视图 1：客服推荐池
  const [poolItems, setPoolItems] = useState<ProductItem[]>([]);
  const [poolTotal, setPoolTotal] = useState(0);
  const [poolPage, setPoolPage] = useState(1);
  const [poolKeyword, setPoolKeyword] = useState("");
  const [poolCategoryL2, setPoolCategoryL2] = useState("all");
  const [poolLoading, setPoolLoading] = useState(false);

  // 视图 2：全量商品档案（多渠道 + 含下架）
  const [archiveItems, setArchiveItems] = useState<ProductItem[]>([]);
  const [archiveTotal, setArchiveTotal] = useState(0);
  const [archivePage, setArchivePage] = useState(1);
  const [archiveKeyword, setArchiveKeyword] = useState("");
  const [archiveChannel, setArchiveChannel] = useState("all");
  const [archiveSaleState, setArchiveSaleState] = useState("all");
  const [archiveCatL1, setArchiveCatL1] = useState("all");
  const [archiveCatL2, setArchiveCatL2] = useState("all");
  const [archiveMatchStatus, setArchiveMatchStatus] = useState("all");
  const [archiveLoading, setArchiveLoading] = useState(false);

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

  // 有赞商品表按 ID 增量同步弹窗（管理员）
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncFileName, setSyncFileName] = useState("");
  const [syncFileBase64, setSyncFileBase64] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [syncReport, setSyncReport] = useState<{
    total: number;
    inserted: number;
    updated: number;
    newlyOnSale: number;
    newlyOffSale: number;
    needsReviewCount: number;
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

  const loadPool = useCallback(async () => {
    setPoolLoading(true);
    try {
      const res = await api.listProducts({
        view: "pool",
        keyword: poolKeyword,
        categoryL2: poolCategoryL2,
        page: poolPage,
        pageSize: 12,
      });
      setPoolItems(res.items);
      setPoolTotal(res.total);
      setStats(res.stats);
      setCategoriesL1(res.categoriesL1);
      setCategoriesL2(res.categoriesL2);
      setChannels(res.channels);
      setSaleStates(res.saleStates);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载推荐池失败");
    } finally {
      setPoolLoading(false);
    }
  }, [poolKeyword, poolCategoryL2, poolPage, message]);

  const loadArchive = useCallback(async () => {
    setArchiveLoading(true);
    try {
      const res = await api.listProducts({
        view: "archive",
        keyword: archiveKeyword,
        salesChannel: archiveChannel,
        saleState: archiveSaleState,
        categoryL1: archiveCatL1,
        categoryL2: archiveCatL2,
        matchStatus: archiveMatchStatus,
        page: archivePage,
        pageSize: 15,
      });
      setArchiveItems(res.items);
      setArchiveTotal(res.total);
      setStats(res.stats);
      setCategoriesL1(res.categoriesL1);
      setCategoriesL2(res.categoriesL2);
      setChannels(res.channels);
      setSaleStates(res.saleStates);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载全量商品档案失败");
    } finally {
      setArchiveLoading(false);
    }
  }, [archiveKeyword, archiveChannel, archiveSaleState, archiveCatL1, archiveCatL2, archiveMatchStatus, archivePage, message]);

  const reloadCurrentViews = useCallback(() => {
    void loadPool();
    if (activeTab === "archive") void loadArchive();
  }, [activeTab, loadPool, loadArchive]);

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
    void loadPool();
  }, [loadPool]);

  useEffect(() => {
    if (activeTab === "archive") void loadArchive();
    if (activeTab === "records") void loadRecommendations();
  }, [activeTab, loadArchive, loadRecommendations]);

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
        salesChannel: product.salesChannel,
        skuCode: product.skuCode,
        categoryL1: product.categoryL1,
        categoryL2: product.categoryL2,
        productLine: product.productLine,
        spec: product.spec,
        unitSpec: product.unitSpec,
        packQty: product.packQty,
        usageMethod: product.usageMethod,
        supplyDays: product.supplyDays,
        price: product.price,
        stock: product.stock,
        productStatus: product.productStatus,
        saleState: product.saleState,
        recommendMode: product.recommendMode,
        isPinned: product.isPinned,
        matchStatus: product.matchStatus,
        productUrl: product.productUrl,
        highlights: product.highlights ?? "",
      });
    } else {
      productForm.resetFields();
      productForm.setFieldsValue({
        salesChannel: "云购商城",
        productStatus: "on_sale",
        saleState: "销售中",
        recommendMode: "auto",
        isPinned: false,
        matchStatus: "manual",
        price: 0,
        stock: 0,
      });
    }
    setProductModalOpen(true);
  };

  const submitProductForm = async () => {
    try {
      const values = await productForm.validateFields();
      setProductSaving(true);
      const payload = {
        productName: values.productName,
        salesChannel: values.salesChannel,
        skuCode: values.skuCode ?? "",
        categoryL1: values.categoryL1 ?? "",
        categoryL2: values.categoryL2 ?? "",
        productLine: values.productLine ?? "",
        productCategory: values.categoryL2 || values.categoryL1 || "",
        spec: values.spec ?? "",
        unitSpec: values.unitSpec ?? "",
        packQty: values.packQty ?? "",
        usageMethod: values.usageMethod ?? "",
        supplyDays: values.supplyDays ?? "",
        price: values.price ?? 0,
        stock: values.stock ?? 0,
        productStatus: values.productStatus,
        saleState: values.saleState,
        recommendMode: values.recommendMode,
        isPinned: Boolean(values.isPinned),
        matchStatus: "manual" as ProductMatchStatus,
        productUrl: values.productUrl ?? "",
        highlights: values.highlights || null,
      };
      if (editingProduct) {
        await api.updateProduct(editingProduct.youzanProductId, payload);
        message.success("商品档案已更新并标记为人工已核验");
      } else {
        await api.createProduct({
          youzanProductId: values.youzanProductId,
          ...payload,
        });
        message.success("商品已新增到全量档案");
      }
      setProductModalOpen(false);
      reloadCurrentViews();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(err instanceof Error ? err.message : "保存商品失败");
    } finally {
      setProductSaving(false);
    }
  };

  const quickUpdatePoolMode = async (product: ProductItem, recommendMode: RecommendMode) => {
    try {
      await api.updateProduct(product.youzanProductId, { recommendMode });
      message.success(`已调整「${product.productName.slice(0, 18)}」为：${RECOMMEND_MODE_LABEL[recommendMode]}`);
      reloadCurrentViews();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "更新推荐池状态失败");
    }
  };

  const togglePinProduct = async (product: ProductItem) => {
    try {
      await api.updateProduct(product.youzanProductId, { isPinned: !product.isPinned });
      message.success(product.isPinned ? "已取消推荐池置顶" : "已置顶到推荐池首位");
      reloadCurrentViews();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "更新置顶状态失败");
    }
  };

  const confirmMatchStatus = async (product: ProductItem) => {
    try {
      await api.updateProduct(product.youzanProductId, { matchStatus: "manual" });
      message.success("已确认归类");
      reloadCurrentViews();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "确认归类失败");
    }
  };

  const handleYouzanFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSyncFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      setSyncFileBase64(res.includes(",") ? res.split(",").pop() ?? "" : res);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const submitYouzanSync = async () => {
    if (!syncFileBase64 || !syncFileName) {
      message.warning("请先选择有赞后台导出的商品列表 Excel/CSV 文件");
      return;
    }
    setSyncing(true);
    try {
      const report = await api.syncYouzanProducts({ fileName: syncFileName, fileBase64: syncFileBase64 });
      setSyncReport(report);
      message.success(
        `同步完成：更新 ${report.updated} 条，新增 ${report.inserted} 条（新上架 ${report.newlyOnSale} / 新下架 ${report.newlyOffSale}）`,
      );
      reloadCurrentViews();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "有赞增量同步失败");
    } finally {
      setSyncing(false);
    }
  };

  const poolColumns: ColumnsType<ProductItem> = [
    {
      title: "可推荐商品",
      key: "name",
      render: (_, row) => (
        <div>
          <div style={{ fontWeight: 500, color: "#1f2329" }}>
            {row.isPinned && (
              <Tag color="gold" style={{ marginRight: 6 }}>
                置顶
              </Tag>
            )}
            {row.productName}
          </div>
          <div style={{ fontSize: 12, color: "#8b95a5", marginTop: 2 }}>
            <span style={{ fontFamily: "monospace" }}>ID: {row.youzanProductId}</span>
            {row.spec ? ` · ${row.spec}` : ""}
            {row.supplyDays ? ` · 约${row.supplyDays}天量` : ""}
            {row.salesChannel !== "云购商城" && (
              <Tag color={CHANNEL_COLOR[row.salesChannel] ?? "default"} style={{ marginLeft: 6 }}>
                {row.salesChannel}
              </Tag>
            )}
          </div>
        </div>
      ),
    },
    {
      title: "品类",
      key: "cat",
      width: 100,
      render: (_, row) => (
        <Tag>{row.categoryL2 || row.productCategory || "未分类"}</Tag>
      ),
    },
    {
      title: "售价 / 库存",
      key: "price",
      width: 105,
      render: (_, row) => (
        <div>
          <div style={{ fontWeight: 600, color: "#0c3a2d" }}>
            {row.price > 0 ? `¥${row.price.toFixed(2).replace(/\.00$/, "")}` : "门店价"}
          </div>
          <div style={{ fontSize: 12, color: "#8b95a5" }}>库存 {row.stock}</div>
        </div>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: isManager ? 205 : 130,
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
              {inList ? "已入清单" : "加入推荐"}
            </Button>
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void openProductDetail(row)}>
              详情
            </Button>
            {isManager && (
              <>
                <Tooltip title={row.isPinned ? "取消置顶" : "置顶推荐"}>
                  <Button
                    size="small"
                    type="text"
                    icon={row.isPinned ? <PushpinFilled style={{ color: "#d48806" }} /> : <PushpinOutlined />}
                    onClick={() => void togglePinProduct(row)}
                  />
                </Tooltip>
                <Popconfirm
                  title="确认从独立推荐池移出？（不影响全量商品档案）"
                  onConfirm={() => void quickUpdatePoolMode(row, "force_out")}
                >
                  <Button size="small" type="link" danger style={{ padding: 0 }}>
                    移出池
                  </Button>
                </Popconfirm>
              </>
            )}
          </Space>
        );
      },
    },
  ];

  const archiveColumns: ColumnsType<ProductItem> = [
    {
      title: "商品ID / 名称",
      key: "name",
      width: 340,
      render: (_, row) => (
        <div>
          <div style={{ fontWeight: 500, color: "#1f2329" }}>{row.productName}</div>
          <div style={{ fontSize: 12, color: "#8b95a5", marginTop: 2 }}>
            <span style={{ fontFamily: "monospace" }}>{row.youzanProductId}</span>
            {row.skuCode ? ` · 编码 ${row.skuCode}` : ""}
            {row.spec ? ` · ${row.spec}` : ""}
          </div>
        </div>
      ),
    },
    {
      title: "售卖渠道",
      dataIndex: "salesChannel",
      width: 135,
      render: (v: string) => <Tag color={CHANNEL_COLOR[v] ?? "default"}>{v}</Tag>,
    },
    {
      title: "一 / 二级分类",
      key: "cats",
      width: 170,
      render: (_, row) => (
        <Space size={4} wrap>
          {row.categoryL1 && <Tag>{row.categoryL1}</Tag>}
          {row.categoryL2 && row.categoryL2 !== row.categoryL1 && <Tag color="blue">{row.categoryL2}</Tag>}
          {row.matchStatus === "auto_inferred" && <Tag color="warning">待复核</Tag>}
        </Space>
      ),
    },
    {
      title: "在售状态",
      key: "saleState",
      width: 125,
      render: (_, row) => (
        <Tag color={SALE_STATE_COLOR[row.saleState] ?? "default"}>{row.saleState}</Tag>
      ),
    },
    {
      title: "售价 / 库存",
      key: "price",
      width: 105,
      render: (_, row) => (
        <div>
          <div style={{ fontWeight: 500 }}>{row.price > 0 ? `¥${row.price.toFixed(2).replace(/\.00$/, "")}` : "—"}</div>
          <div style={{ fontSize: 12, color: "#8b95a5" }}>库存 {row.stock}</div>
        </div>
      ),
    },
    {
      title: "服用属性",
      key: "usage",
      width: 145,
      render: (_, row) => (
        <div style={{ fontSize: 12, color: "#5f6b7a" }}>
          <div>{row.usageMethod || "—"}</div>
          {row.supplyDays && <div style={{ color: "#8b95a5" }}>理论 {row.supplyDays} 天</div>}
        </div>
      ),
    },
    {
      title: "推荐池",
      key: "pool",
      width: 115,
      render: (_, row) => (
        <div>
          <Tag color={row.inRecommendPool ? "success" : "default"}>
            {row.inRecommendPool ? "已在推荐池" : "未入池"}
          </Tag>
          {row.recommendMode !== "auto" && (
            <div style={{ fontSize: 12, color: "#8b95a5" }}>{RECOMMEND_MODE_LABEL[row.recommendMode]}</div>
          )}
        </div>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: isManager ? 220 : 120,
      fixed: "right",
      render: (_, row) => (
        <Space size={6} wrap>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void openProductDetail(row)}>
            详情
          </Button>
          {isManager && (
            <>
              <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openProductForm(row)}>
                编辑
              </Button>
              {row.inRecommendPool ? (
                <Button
                  size="small"
                  type="link"
                  danger
                  style={{ padding: 0 }}
                  onClick={() => void quickUpdatePoolMode(row, "force_out")}
                >
                  移出池
                </Button>
              ) : (
                row.productStatus === "on_sale" && (
                  <Button
                    size="small"
                    type="link"
                    style={{ padding: 0 }}
                    onClick={() => void quickUpdatePoolMode(row, "force_in")}
                  >
                    加入池
                  </Button>
                )
              )}
              {row.matchStatus === "auto_inferred" && (
                <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void confirmMatchStatus(row)}>
                  确认归类
                </Button>
              )}
            </>
          )}
        </Space>
      ),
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
        v ? <Tag style={{ fontFamily: "var(--font-code-md)", fontSize: 12 }}>{v}</Tag> : <span style={{ color: "var(--color-stone)" }}>—</span>,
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
            key: "pool",
            label: (
              <span>
                <ShoppingOutlined /> 客服推荐池（{stats.inPool}）{" "}
                {staged.length > 0 && <Badge count={staged.length} size="small" style={{ marginLeft: 4 }} />}
              </span>
            ),
            children: (
              <Row gutter={16} align="top">
                <Col span={14}>
                  <Card
                    size="small"
                    title="独立推荐池（规则初筛在售常规品 · 支持人工置顶与微调）"
                    extra={
                      <Button size="small" type="link" onClick={() => setActiveTab("archive")}>
                        查看全量档案（{stats.totalArchive}）
                      </Button>
                    }
                  >
                    <Space wrap size={8} style={{ marginBottom: 12 }}>
                      <Input.Search
                        allowClear
                        placeholder="搜索推荐商品名称、有赞ID、规格"
                        style={{ width: 250 }}
                        onSearch={(val) => {
                          setPoolKeyword(val);
                          setPoolPage(1);
                        }}
                      />
                      <Select
                        value={poolCategoryL2}
                        style={{ width: 140 }}
                        onChange={(v) => {
                          setPoolCategoryL2(v);
                          setPoolPage(1);
                        }}
                        options={[
                          { value: "all", label: "全部品类" },
                          ...categoriesL2.map((c) => ({ value: c, label: c })),
                        ]}
                      />
                    </Space>

                    <Table
                      rowKey="youzanProductId"
                      size="small"
                      loading={poolLoading}
                      columns={poolColumns}
                      dataSource={poolItems}
                      pagination={{
                        current: poolPage,
                        pageSize: 12,
                        total: poolTotal,
                        showTotal: (t) => `推荐池共 ${t} 件可推商品`,
                        onChange: (p) => setPoolPage(p),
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
                                    {item.record && <Tag color="blue" style={{ fontSize: 12 }}>{item.record.no}</Tag>}
                                  </Space>
                                }
                                description={
                                  <span style={{ fontSize: 12 }}>
                                    ¥{item.product.price} · {item.product.spec || "默认规格"}
                                    {item.record?.sentStatus === "sent" && (
                                      <Tag color="success" style={{ marginLeft: 6, fontSize: 12 }}>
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
            key: "archive",
            label: (
              <span>
                <DatabaseOutlined /> 全量商品档案（{stats.totalArchive}）
              </span>
            ),
            children: (
              <Card
                size="small"
                title={
                  <Space wrap size={8}>
                    <span>多渠道全量商品档案（含已下架与线下门店）</span>
                    <Tag color="green">推荐池 {stats.inPool}</Tag>
                    <Tag color="purple">线下门店 {stats.offlineStore}</Tag>
                    <Tag>下架/售罄 {stats.offSale}</Tag>
                    {stats.needsReview > 0 && (
                      <Tag
                        color="warning"
                        style={{ cursor: "pointer" }}
                        onClick={() => {
                          setArchiveMatchStatus("auto_inferred");
                          setArchivePage(1);
                        }}
                      >
                        待复核归类 {stats.needsReview}
                      </Tag>
                    )}
                  </Space>
                }
                extra={
                  <Space size={8} wrap>
                    <Button size="small" icon={<DownloadOutlined />} href={api.productExportUrl()}>
                      导出融合档案（含ID）
                    </Button>
                    {isManager && (
                      <>
                        <Button
                          size="small"
                          icon={<SyncOutlined />}
                          onClick={() => {
                            setSyncReport(null);
                            setSyncFileName("");
                            setSyncFileBase64("");
                            setSyncOpen(true);
                          }}
                        >
                          同步有赞商品表
                        </Button>
                        <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openProductForm(null)}>
                          新增商品
                        </Button>
                      </>
                    )}
                  </Space>
                }
              >
                <Space wrap size={8} style={{ marginBottom: 12 }}>
                  <Input.Search
                    allowClear
                    placeholder="搜索商品ID、ERP编码、名称、规格"
                    style={{ width: 250 }}
                    onSearch={(val) => {
                      setArchiveKeyword(val);
                      setArchivePage(1);
                    }}
                  />
                  <Select
                    value={archiveChannel}
                    style={{ width: 155 }}
                    onChange={(v) => {
                      setArchiveChannel(v);
                      setArchivePage(1);
                    }}
                    options={[
                      { value: "all", label: "全部售卖渠道" },
                      ...(channels.length > 0 ? channels : [...SALES_CHANNELS]).map((c) => ({ value: c, label: c })),
                    ]}
                  />
                  <Select
                    value={archiveSaleState}
                    style={{ width: 135 }}
                    onChange={(v) => {
                      setArchiveSaleState(v);
                      setArchivePage(1);
                    }}
                    options={[
                      { value: "all", label: "全部在售状态" },
                      ...saleStates.map((s) => ({ value: s, label: s })),
                    ]}
                  />
                  <Select
                    value={archiveCatL1}
                    style={{ width: 135 }}
                    showSearch
                    onChange={(v) => {
                      setArchiveCatL1(v);
                      setArchivePage(1);
                    }}
                    options={[
                      { value: "all", label: "全部一级分类" },
                      ...categoriesL1.map((c) => ({ value: c, label: c })),
                    ]}
                  />
                  <Select
                    value={archiveCatL2}
                    style={{ width: 130 }}
                    showSearch
                    onChange={(v) => {
                      setArchiveCatL2(v);
                      setArchivePage(1);
                    }}
                    options={[
                      { value: "all", label: "全部二级品类" },
                      ...categoriesL2.map((c) => ({ value: c, label: c })),
                    ]}
                  />
                  <Select
                    value={archiveMatchStatus}
                    style={{ width: 145 }}
                    onChange={(v) => {
                      setArchiveMatchStatus(v);
                      setArchivePage(1);
                    }}
                    options={[
                      { value: "all", label: "全部归类状态" },
                      ...PRODUCT_MATCH_STATUSES.map((m) => ({ value: m, label: PRODUCT_MATCH_STATUS_LABEL[m] })),
                    ]}
                  />
                </Space>

                <Table
                  rowKey="youzanProductId"
                  size="small"
                  loading={archiveLoading}
                  columns={archiveColumns}
                  dataSource={archiveItems}
                  scroll={{ x: 1320 }}
                  pagination={{
                    current: archivePage,
                    pageSize: 15,
                    total: archiveTotal,
                    showTotal: (t) => `共 ${t} 条商品档案`,
                    onChange: (p) => setArchivePage(p),
                  }}
                />
              </Card>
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
              <Descriptions.Item label="商品唯一ID">
                <code>{detailProduct.youzanProductId}</code>
                {detailProduct.skuCode ? <span style={{ marginLeft: 8, color: "#8b95a5" }}>ERP编码: {detailProduct.skuCode}</span> : null}
              </Descriptions.Item>
              <Descriptions.Item label="售卖渠道">
                <Tag color={CHANNEL_COLOR[detailProduct.salesChannel] ?? "default"}>{detailProduct.salesChannel}</Tag>
                <Tag>{detailProduct.itemType}</Tag>
                {detailProduct.isBundle && <Tag color="orange">套组</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="一 / 二级分类">
                {detailProduct.categoryL1 || "—"} / {detailProduct.categoryL2 || "—"}
                {detailProduct.productLine ? `（产品类别：${detailProduct.productLine}）` : ""}
              </Descriptions.Item>
              <Descriptions.Item label="规格与服用">
                <div>{detailProduct.spec || "—"} {detailProduct.unitSpec ? `（单份 ${detailProduct.unitSpec} × ${detailProduct.packQty || "?"}${detailProduct.unit}）` : ""}</div>
                {(detailProduct.usageMethod || detailProduct.supplyDays) && (
                  <div style={{ fontSize: 12, color: "#5f6b7a", marginTop: 2 }}>
                    用法：{detailProduct.usageMethod || "—"} {detailProduct.supplyDays ? `· 理论服用 ${detailProduct.supplyDays} 天` : ""}
                  </div>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="售价 / 库存">
                {detailProduct.price > 0 ? `¥${detailProduct.price}` : "—"} · 库存 {detailProduct.stock}
              </Descriptions.Item>
              <Descriptions.Item label="在售与推荐池">
                <Space size={6} wrap>
                  <Tag color={SALE_STATE_COLOR[detailProduct.saleState] ?? "default"}>{detailProduct.saleState}</Tag>
                  <Tag color={detailProduct.inRecommendPool ? "success" : "default"}>
                    {detailProduct.inRecommendPool ? "独立推荐池：已入池" : "独立推荐池：未入池"}
                  </Tag>
                  <Tag>{RECOMMEND_MODE_LABEL[detailProduct.recommendMode]}</Tag>
                  <Tag>{PRODUCT_MATCH_STATUS_LABEL[detailProduct.matchStatus]}</Tag>
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="商品链接">
                {detailProduct.productUrl ? (
                  <Typography.Link href={detailProduct.productUrl} target="_blank" rel="noreferrer">
                    {detailProduct.productUrl}
                  </Typography.Link>
                ) : (
                  "—（无在线下单链接）"
                )}
              </Descriptions.Item>
              <Descriptions.Item label="卖点说明">{detailProduct.highlights || "—"}</Descriptions.Item>
              <Descriptions.Item label="同步 / 更新时间">
                {detailProduct.updatedAt}
                {detailProduct.sourceUpdatedAt ? `（有赞更新：${detailProduct.sourceUpdatedAt}）` : ""}
              </Descriptions.Item>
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
        title={editingProduct ? `编辑商品档案 ${editingProduct.youzanProductId}` : "新增商品档案"}
        open={productModalOpen}
        onCancel={() => setProductModalOpen(false)}
        onOk={() => void submitProductForm()}
        confirmLoading={productSaving}
        okText="保存并标为已核验"
        width={640}
        destroyOnClose
      >
        <Form form={productForm} layout="vertical" preserve={false}>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item
                name="youzanProductId"
                label="商品唯一ID（有赞10位ID 或 门店 MD-xxxx）"
                rules={[{ required: true, message: "请输入商品ID" }]}
              >
                <Input disabled={Boolean(editingProduct)} placeholder="例如：6610078986 或 MD-0130" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="salesChannel" label="售卖渠道" rules={[{ required: true }]}>
                <Select options={SALES_CHANNELS.map((c) => ({ value: c, label: c }))} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="productName" label="商品名称" rules={[{ required: true, message: "请输入商品名称" }]}>
            <Input placeholder="完整商品名称" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="categoryL1" label="一级分类">
                <Input placeholder="如：冲剂 / 胶囊 / 积分加钱购" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="categoryL2" label="二级品类">
                <Input placeholder="如：冲剂 / 饮品类 / 日化用品" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="productLine" label="产品类别">
                <Input placeholder="如：冲剂 / 西洋参颗粒" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="spec" label="商品规格">
                <Input placeholder="如：冲剂60包" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="usageMethod" label="服用方法">
                <Input placeholder="如：1包/次，2次/日" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="supplyDays" label="理论服用天数">
                <Input placeholder="如：30" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="price" label="售价（元）">
                <InputNumber min={0} precision={2} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="stock" label="库存数量">
                <InputNumber min={0} precision={0} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="productStatus" label="上下架状态" rules={[{ required: true }]}>
                <Select options={PRODUCT_STATUSES.map((s) => ({ value: s, label: PRODUCT_STATUS_LABEL[s] }))} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="recommendMode" label="独立推荐池控制" rules={[{ required: true }]}>
                <Select options={RECOMMEND_MODES.map((m) => ({ value: m, label: RECOMMEND_MODE_LABEL[m] }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="skuCode" label="ERP / 商品编码">
                <Input placeholder="如：13002166" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            name="productUrl"
            label="商品链接（原样填有赞链接，禁止拼接）"
            extra="必须为 http:// 或 https:// 完整链接，线下门店商品可留空"
          >
            <Input placeholder="https://h5.youzan.com/v2/goods/..." />
          </Form.Item>
          <Form.Item name="highlights" label="卖点与服用要点（用于本地模板话术）">
            <Input.TextArea rows={2} placeholder="简要说明商品特点，不含违规功效承诺" maxLength={500} showCount />
          </Form.Item>
        </Form>
      </Modal>

      {/* 有赞商品表增量同步弹窗 */}
      <Modal
        title="同步有赞后台商品表（按 10 位商品ID 增量更新）"
        open={syncOpen}
        onCancel={() => setSyncOpen(false)}
        onOk={() => void submitYouzanSync()}
        confirmLoading={syncing}
        okText="开始增量同步"
        width={600}
      >
        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          <div style={{ fontSize: 13, color: "#5f6b7a", lineHeight: 1.7 }}>
            直接上传有赞后台导出的「商品列表」Excel（<code>.xlsx / .xls / .csv</code>）：
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              <li>已有商品：按真实 10 位 <code>商品ID</code> 仅更新售价、库存、上下架/销售状态和链接，<strong>不覆盖</strong>人工维护的分类、服用属性、卖点与推荐池设置；</li>
              <li>新增商品：自动规则初判分类并标为「待复核」，可直接在全量档案中筛选核验。</li>
            </ul>
          </div>

          <Space wrap>
            <label style={{ cursor: "pointer" }}>
              <input
                type="file"
                accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                style={{ display: "none" }}
                onChange={handleYouzanFileChange}
              />
              <span className="ant-btn ant-btn-default">
                <UploadOutlined /> 选择有赞商品表文件
              </span>
            </label>
            {syncFileName && <Tag color="blue">{syncFileName}</Tag>}
          </Space>

          {syncReport && (
            <Alert
              type={syncReport.errors.length > 0 ? "warning" : "success"}
              showIcon
              message={`共处理 ${syncReport.total} 行：更新 ${syncReport.updated} 条，新增 ${syncReport.inserted} 条（待复核 ${syncReport.needsReviewCount} 条）`}
              description={
                <div style={{ fontSize: 12 }}>
                  <div>本次状态变更：新上架 {syncReport.newlyOnSale} 条 / 新下架或售罄 {syncReport.newlyOffSale} 条</div>
                  {syncReport.errors.length > 0 && (
                    <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                      {syncReport.errors.slice(0, 6).map((e, i) => (
                        <li key={i}>
                          第 {e.row} 行：{e.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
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
