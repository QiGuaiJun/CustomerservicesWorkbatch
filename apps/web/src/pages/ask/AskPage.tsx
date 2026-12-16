import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Empty,
  Input,
  List,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  CheckCircleOutlined,
  CopyOutlined,
  EditOutlined,
  LinkOutlined,
  PlusCircleOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  SendOutlined,
  ShoppingOutlined,
  ThunderboltOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  CATEGORIES,
  CHANNEL_LABEL,
  PRODUCT_STATUS_LABEL,
  type AnswerResult,
  type Channel,
  type DocSearchHit,
  type FeedbackType,
  type ProductItem,
  type SearchHit,
} from "@csw/shared";
import { api, ApiError } from "@/features/api/client";
import { hotQuestions } from "@/mock/data";

const FEEDBACK_ACTIONS: Array<{ type: FeedbackType; label: string }> = [
  { type: "inaccurate", label: "不准确" },
  { type: "outdated", label: "已过期" },
  { type: "suggest", label: "建议修改" },
];

const MODE_META: Record<AnswerResult["mode"], { label: string; color: string; tip: string }> = {
  generated: { label: "AI 金牌回复", color: "green", tip: "基于内部知识库组织自然客服口吻，请核对后发送" },
  excerpt: { label: "原文摘录", color: "gold", tip: "展示已审核资料原文，未作改写与推断" },
  rejected: { label: "库内暂无依据", color: "default", tip: "四库均未命中，已拦截自动生成（0 Token）" },
  general_ai: {
    label: "AI 通用参考",
    color: "purple",
    tip: "基于通用常识生成，无企业内部知识库依据，仅供客服参考，严禁直接承诺疗效",
  },
};

const MATCHED_LABEL: Record<SearchHit["matchedOn"], string> = {
  question: "命中标准问题",
  similar: "命中相似问法",
  answer: "命中答案正文",
  vector: "语义向量匹配",
};

interface CrowdTag {
  key: string;
  label: string;
  queryHint: string;
  caution: string;
  isHardMedical?: boolean;
}

const CROWD_TAGS: CrowdTag[] = [
  {
    key: "pregnant",
    label: "孕妇/哺乳期",
    queryHint: "孕妇 哺乳期",
    caution: "孕妇、乳母多属保健品不适宜人群，严禁私自推荐服用，请以说明书为准并建议咨询产科医师。",
    isHardMedical: true,
  },
  {
    key: "diabetes",
    label: "糖尿病/控糖",
    queryHint: "糖尿病 控糖 无糖",
    caution: "控糖人群需核对配料表是否含糖，严禁承诺降糖功效或建议停药。",
    isHardMedical: true,
  },
  {
    key: "child",
    label: "少年儿童",
    queryHint: "儿童 未成年",
    caution: "少年儿童多属保健食品不适宜人群，请先核对产品说明书适宜人群标注。",
    isHardMedical: true,
  },
  {
    key: "elder",
    label: "老年人/慢病",
    queryHint: "老年人 高血压 慢病",
    caution: "老年客户常伴随慢病服药，请提醒与常规药物间隔服用并遵医嘱。",
    isHardMedical: true,
  },
  {
    key: "gift",
    label: "送礼场景",
    queryHint: "礼盒 送礼",
    caution: "送礼场景可重点了解收礼人年龄与忌口，优先推荐礼盒装与高适配规格。",
  },
];

const QUICK_SNIPPETS: Array<{ label: string; text: string }> = [
  { label: "/水温", text: "您好，建议用 60℃ 左右温开水冲泡，搅拌均匀后饮用，饭前饭后均可，以产品说明书为准。" },
  { label: "/退换", text: "您好，未拆封且保持外包装与赠品完整支持 7 天无理由退换；如已拆封或有质量问题请拍图发我优先处理。" },
  { label: "/发货", text: "您好，现货订单一般 24–48 小时内发出（节假日顺延），发出后可在订单页查看实时物流单号。" },
  { label: "/蓝帽", text: "您好，森山核心铁皮枫斗系列为国家批准的「蓝帽」保健食品，保健食品不能代替药物治疗疾病。" },
];

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  time: string;
}

const DEFAULT_CHANNEL_KEY = "csw_ask_channel_v1";

const CAUTION_HIGHLIGHT_RE =
  /(不建议服用|切勿食用|请勿服用|不要服用|暂停服用|严禁|咨询(?:专业)?(?:医生|医师|药师)|遵医嘱|禁忌)/;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildHighlightRegex(queryText: string): RegExp {
  const queryTerms = queryText
    .replace(/[？?！!。，,、；;：:（）()【】\[\]\s]+/g, " ")
    .split(" ")
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !/^(怎么|什么|可以|能不|是否|请问|你好|多少|吗|呢|的)$/.test(w))
    .slice(0, 6)
    .map(escapeRegExp);

  const patterns = [
    "森山牌?铁皮枫斗(?:冲剂|胶囊|颗粒|口服液)",
    "国草牌?森山?铁皮石斛白芍饮",
    "破壁灵芝孢子粉|灵芝孢子粉|葆真片|铁皮枫斗(?:冲剂|胶囊|颗粒)?|铁皮石斛",
    "(?:每日|每天|早晚各?)\\s*\\d+[-~～]?\\d*\\s*[次包粒袋瓶盒克g]",
    "早晚各[一二两12]包|每次\\s*\\d+[-~～]?\\d*\\s*[包粒袋克g]",
    "\\d+[-~～]?\\d*\\s*(?:℃|摄氏度|度|ml|ML|毫升|mg|g|克|小时|分钟|天|个月|年)(?:左右|以上)?",
    "饭前(?:半小时)?(?:服用|吃)?|饭后(?:半小时)?(?:服用|吃)?|睡前(?:半小时)?(?:服用|吃)?|空腹(?:服用|吃)?",
    "不建议服用|切勿食用|请勿服用|不要服用|暂停服用|咨询(?:专业)?(?:医生|医师|药师)|遵医嘱",
    ...queryTerms,
  ];
  return new RegExp(`(${patterns.join("|")})`, "gi");
}

function renderHighlightedText(text: string, queryText: string, exactFull = false): ReactNode {
  if (!text) return null;
  if (exactFull) {
    return (
      <mark
        style={{
          background: "#D1FAE5",
          color: "#001E2B",
          padding: "2px 6px",
          borderRadius: 4,
          fontWeight: 500,
        }}
      >
        {text}
      </mark>
    );
  }
  const re = buildHighlightRegex(queryText);
  const parts = text.split(re);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (idx % 2 === 1) {
      const isCaution = CAUTION_HIGHLIGHT_RE.test(part);
      return (
        <mark
          key={idx}
          style={{
            background: isCaution ? "#FEF3C7" : "#D1FAE5",
            color: isCaution ? "#7A4208" : "#004D36",
            padding: "1px 4px",
            borderRadius: 4,
            fontWeight: 600,
          }}
        >
          {part}
        </mark>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export default function AskPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [answer, setAnswer] = useState<AnswerResult | null>(null);
  const [draftAnswer, setDraftAnswer] = useState("");
  const [editingDraft, setEditingDraft] = useState(false);
  const [previewDocHit, setPreviewDocHit] = useState<DocSearchHit | null>(null);
  const [relatedProducts, setRelatedProducts] = useState<ProductItem[]>([]);
  const [docHits, setDocHits] = useState<DocSearchHit[]>([]);
  const autoRan = useRef(false);

  // 多轮会话上下文 + 人群禁忌标记
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [carryContext, setCarryContext] = useState(false);
  const [selectedCrowds, setSelectedCrowds] = useState<string[]>([]);

  // 语气改写
  const [rewritingTone, setRewritingTone] = useState<"friendly" | "concise" | "professional" | null>(null);

  // 渠道记忆与咨询保存
  const [channel, setChannel] = useState<Channel>(() => {
    try {
      const saved = localStorage.getItem(DEFAULT_CHANNEL_KEY) as Channel | null;
      return saved && saved in CHANNEL_LABEL ? saved : "wecom";
    } catch {
      return "wecom";
    }
  });
  const [saveOpen, setSaveOpen] = useState(false);
  const [customerLabel, setCustomerLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [quickLogging, setQuickLogging] = useState(false);
  const [lastLoggedNo, setLastLoggedNo] = useState<string | null>(null);

  // 反馈、按需通用参考、沉淀新 QA
  const [feedbackSending, setFeedbackSending] = useState<FeedbackType | null>(null);
  const [generalLoading, setGeneralLoading] = useState(false);
  const [saveQaOpen, setSaveQaOpen] = useState(false);
  const [saveQaCategory, setSaveQaCategory] = useState<string>("医药科普");
  const [saveQaAnswer, setSaveQaAnswer] = useState("");
  const [savingQa, setSavingQa] = useState(false);

  // 右侧内嵌商品推荐话术生成状态
  const [prodScriptLoadingId, setProdScriptLoadingId] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(DEFAULT_CHANNEL_KEY, channel);
    } catch {
      // ignore
    }
  }, [channel]);

  const activeCrowdObjs = CROWD_TAGS.filter((t) => selectedCrowds.includes(t.key));
  const hasHardCrowd = activeCrowdObjs.some((t) => t.isHardMedical);

  const toggleCrowd = (key: string) => {
    setSelectedCrowds((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const buildEffectiveQuery = (raw: string): string => {
    const parts: string[] = [];
    if (activeCrowdObjs.length > 0) {
      parts.push(activeCrowdObjs.map((t) => t.queryHint).join(" "));
    }
    parts.push(raw.trim());
    return parts.join(" ").trim();
  };

  const submitFeedback = async (type: FeedbackType) => {
    if (!answer) return;
    setFeedbackSending(type);
    try {
      await api.createFeedback({
        type,
        queryText: query.trim(),
        answerText: (draftAnswer || answer.text).slice(0, 2000),
        answerMode: answer.mode,
        qaId: hits[0]?.qa.id ?? null,
      });
      message.success("已提交，管理人员可在待办中查看");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        message.info("该问题已在待办列表中，无需重复反馈");
      } else {
        message.error(err instanceof Error ? err.message : "反馈提交失败");
      }
    } finally {
      setFeedbackSending(null);
    }
  };

  const copyText = async (text: string, label: string, hit?: SearchHit) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success(`${label}已复制，可直接粘贴给客户`);
      if (hit) {
        void api
          .adopt({ query, qaId: hit.qa.id, score: hit.score, matchedOn: hit.matchedOn })
          .catch((err: unknown) => console.warn("[adopt] 记录采用失败", err));
      }
    } catch {
      message.warning("浏览器阻止了剪贴板访问，请手动选中复制");
    }
  };

  const runSearch = async (raw?: string) => {
    const q = (raw ?? query).trim();
    if (!q) {
      message.warning("请先粘贴或输入客户问题");
      return;
    }
    if (raw !== undefined) setQuery(raw);
    const effectiveQ = buildEffectiveQuery(q);
    const historyPayload = carryContext
      ? turns.slice(-4).map((t) => ({ role: t.role, content: t.content }))
      : undefined;

    setLoading(true);
    setSearched(true);
    setLastLoggedNo(null);
    setEditingDraft(false);
    try {
      const res = await api.search(effectiveQ, { history: historyPayload, naturalMedical: true });
      setHits(res.hits);
      setAnswer(res.answer);
      setDraftAnswer(res.answer.text);
      setRelatedProducts(res.relatedProducts ?? []);
      setDocHits(res.docHits ?? []);

      const now = new Date();
      const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      setTurns((prev) =>
        [
          ...prev,
          { role: "user" as const, content: q, time },
          ...(res.answer.mode !== "rejected"
            ? [{ role: "assistant" as const, content: res.answer.text.slice(0, 260), time }]
            : []),
        ].slice(-10),
      );
    } catch (err) {
      message.error(err instanceof Error ? err.message : "检索失败");
      setHits([]);
      setAnswer(null);
      setDraftAnswer("");
      setRelatedProducts([]);
      setDocHits([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const initial = searchParams.get("q");
    if (initial && !autoRan.current) {
      autoRan.current = true;
      void runSearch(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleRewrite = async (tone: "friendly" | "concise" | "professional") => {
    const base = draftAnswer.trim();
    if (!base) return;
    setRewritingTone(tone);
    try {
      const res = await api.rewriteAnswer({ text: base, tone, medical: answer?.medical ?? false });
      if (res.degradedReason) {
        message.warning(`改写未生效：${res.degradedReason}`);
      } else {
        setDraftAnswer(res.text);
        message.success(
          tone === "friendly" ? "已润色为更亲切口吻" : tone === "concise" ? "已精简为微信易读版" : "已改写为专业条理版",
        );
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "语气改写失败");
    } finally {
      setRewritingTone(null);
    }
  };

  const runGeneralAnswer = async () => {
    const q = query.trim();
    if (!q) return;
    setGeneralLoading(true);
    try {
      const res = await api.generalAnswer(buildEffectiveQuery(q));
      setAnswer(res.answer);
      setDraftAnswer(res.answer.text);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "AI 通用参考生成失败");
    } finally {
      setGeneralLoading(false);
    }
  };

  /** 一键复制回复 + 自动记入已解决咨询（免弹窗，打通问答 ↔ 咨询记录） */
  const handleQuickCopyAndLog = async () => {
    const text = draftAnswer.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      message.warning("浏览器阻止了剪贴板访问，请手动复制");
      return;
    }

    const topHit = hits[0];
    if (topHit) {
      void api
        .adopt({ query: query.trim(), qaId: topHit.qa.id, score: topHit.score, matchedOn: topHit.matchedOn })
        .catch(() => {});
    }

    setQuickLogging(true);
    try {
      const created = await api.createConsultation({
        question: query.trim(),
        channel,
        matchedQaIds: hits.slice(0, 3).map((h) => h.qa.id),
        adoptedAnswer: text,
      });
      await api.updateConsultation(created.no, { resolutionStatus: "resolved" }).catch(() => {});
      setLastLoggedNo(created.no);
      message.success(`已复制并自动记入咨询 ${created.no}（${CHANNEL_LABEL[channel]}）`);
    } catch (err) {
      message.warning(`话术已复制，但自动记咨询失败：${err instanceof Error ? err.message : "未知错误"}`);
    } finally {
      setQuickLogging(false);
    }
  };

  /** 内嵌商品推荐：一键把商品推荐话术+原链接拼入当前回复并落推荐记录（打通问答 ↔ 商品推荐） */
  const handleAttachProductRecommendation = async (product: ProductItem) => {
    setProdScriptLoadingId(product.youzanProductId);
    try {
      const scriptRes = await api.generateRecommendScript({
        youzanProductId: product.youzanProductId,
        customerQuestion: query.trim() || undefined,
        useAi: false,
      });
      await api.createRecommendation({
        youzanProductId: product.youzanProductId,
        consultationNo: lastLoggedNo ?? undefined,
        recommendScript: scriptRes.script,
      });
      const snippet = [
        scriptRes.script,
        product.productUrl ? `官方商品链接：${product.productUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      setDraftAnswer((prev) => (prev.trim() ? `${prev.trim()}\n\n${snippet}` : snippet));
      message.success(`已将「${product.productName}」推荐话术与链接拼入左侧回复，并记入推荐记录`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "生成商品推荐话术失败");
    } finally {
      setProdScriptLoadingId(null);
    }
  };

  const openSaveQa = () => {
    if (!answer) return;
    setSaveQaCategory(answer.medical ? "医药科普" : CATEGORIES[0]);
    setSaveQaAnswer(draftAnswer || answer.text);
    setSaveQaOpen(true);
  };

  const handleSaveAsQa = async () => {
    if (!query.trim() || !saveQaAnswer.trim()) {
      message.warning("问题和标准答案不能为空");
      return;
    }
    setSavingQa(true);
    try {
      const created = await api.createQa({
        question: query.trim(),
        answer: saveQaAnswer.trim(),
        category: saveQaCategory,
        similar: [],
        isMedical: answer?.medical ?? false,
      });
      message.success(`已提交为待审 QA（${created.id}），审核通过后将进入正式检索`);
      setSaveQaOpen(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "提交新 QA 失败");
    } finally {
      setSavingQa(false);
    }
  };

  const saveConsultation = async () => {
    if (!answer) return;
    setSaving(true);
    try {
      const created = await api.createConsultation({
        question: query,
        channel,
        customerLabel: customerLabel.trim() || null,
        matchedQaIds: hits.slice(0, 3).map((h) => h.qa.id),
        adoptedAnswer: answer.mode === "rejected" ? null : draftAnswer || answer.text,
      });
      setLastLoggedNo(created.no);
      message.success(`已保存为咨询记录 ${created.no}`);
      setSaveOpen(false);
      setCustomerLabel("");
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const startNewSession = () => {
    setTurns([]);
    setSelectedCrowds([]);
    setQuery("");
    setHits([]);
    setAnswer(null);
    setDraftAnswer("");
    setRelatedProducts([]);
    setDocHits([]);
    setSearched(false);
    setLastLoggedNo(null);
    message.info("已开启新客户会话");
  };

  return (
    <Row gutter={16} align="top">
      {/* 左栏：会话流 + 快发短语 + 常用问题 */}
      <Col span={5}>
        <Card
          size="small"
          title="本轮客户会话"
          extra={
            turns.length > 0 && (
              <Button size="small" type="link" style={{ padding: 0, fontSize: 12 }} icon={<ReloadOutlined />} onClick={startNewSession}>
                新会话
              </Button>
            )
          }
          style={{ marginBottom: 14 }}
          styles={{ body: { padding: "8px 10px" } }}
        >
          {turns.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--color-stone)", padding: "8px 2px", lineHeight: 1.6 }}>
              支持多轮连续追问：先问客户情况，再追问具体吃法或商品，AI 自动衔接上下文。
            </div>
          ) : (
            <List
              size="small"
              split={false}
              dataSource={turns.filter((t) => t.role === "user").reverse()}
              renderItem={(item) => (
                <List.Item
                  style={{ padding: "5px 6px", cursor: "pointer", borderRadius: 6, background: "var(--color-surface)", marginBottom: 4 }}
                  onClick={() => setQuery(item.content)}
                >
                  <div style={{ width: "100%" }}>
                    <Typography.Text ellipsis style={{ fontSize: 12.5, display: "block", color: "var(--color-ink)" }}>
                      {item.content}
                    </Typography.Text>
                    <span style={{ fontSize: 12, color: "var(--color-stone)" }}>{item.time}</span>
                  </div>
                </List.Item>
              )}
            />
          )}
        </Card>

        <Card size="small" title="斜杠快发（0 Token）" style={{ marginBottom: 14 }}>
          <Space size={[6, 8]} wrap>
            {QUICK_SNIPPETS.map((sp) => (
              <Tooltip key={sp.label} title={sp.text}>
                <Tag
                  style={{ cursor: "pointer", marginInlineEnd: 0, fontFamily: "var(--font-code-md)" }}
                  onClick={() => void copyText(sp.text, `快捷短语 ${sp.label}`)}
                >
                  <ThunderboltOutlined style={{ marginRight: 3, color: "var(--color-brand-green-dark)" }} />
                  {sp.label}
                </Tag>
              </Tooltip>
            ))}
          </Space>
        </Card>

        <Card size="small" title="常用问题">
          <Space size={[6, 8]} wrap>
            {hotQuestions.map((q) => (
              <Tag key={q} style={{ cursor: "pointer", marginInlineEnd: 0 }} onClick={() => void runSearch(q)}>
                {q}
              </Tag>
            ))}
          </Space>
        </Card>
      </Col>

      {/* 中栏：人群禁忌标签 + 多轮检索 + 可编辑金牌回复 + 标准 QA */}
      <Col span={13} style={{ minWidth: 0 }}>
        <Card size="small" style={{ marginBottom: 16 }}>
          {/* 人群/禁忌前置标记 */}
          <div style={{ marginBottom: 10, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
            <Space size={[6, 6]} wrap>
              <span style={{ fontSize: 12, color: "var(--color-slate)", fontWeight: 500 }}>
                <SafetyCertificateOutlined style={{ marginRight: 4, color: "var(--color-brand-green-dark)" }} />
                客户画像：
              </span>
              {CROWD_TAGS.map((tag) => {
                const active = selectedCrowds.includes(tag.key);
                return (
                  <Tag
                    key={tag.key}
                    onClick={() => toggleCrowd(tag.key)}
                    style={{
                      cursor: "pointer",
                      marginInlineEnd: 0,
                      background: active ? (tag.isHardMedical ? "#FFF1F0" : "var(--color-surface-feature)") : "var(--color-surface-soft)",
                      color: active ? (tag.isHardMedical ? "#CF1322" : "var(--color-brand-green-dark)") : "var(--color-slate)",
                      borderColor: active ? (tag.isHardMedical ? "#FFA39E" : "var(--color-brand-green-dark)") : "var(--color-hairline)",
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    {tag.label}
                  </Tag>
                );
              })}
            </Space>
            <Space size={6}>
              <Switch size="small" checked={carryContext} onChange={setCarryContext} />
              <span style={{ fontSize: 12, color: "var(--color-stone)" }}>多轮续接</span>
            </Space>
          </div>

          {activeCrowdObjs.length > 0 && (
            <div
              style={{
                marginBottom: 10,
                padding: "7px 11px",
                borderRadius: 6,
                background: hasHardCrowd ? "#FFF2F0" : "var(--color-semantic-warning-bg)",
                border: `1px solid ${hasHardCrowd ? "#FFCCC7" : "#F0D590"}`,
                fontSize: 12,
                color: hasHardCrowd ? "#A8071A" : "var(--color-semantic-warning-text)",
              }}
            >
              <WarningOutlined style={{ marginRight: 6 }} />
              {activeCrowdObjs.map((t) => t.caution).join(" ")}
            </div>
          )}

          <Input.TextArea
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void runSearch();
              }
            }}
            placeholder="粘贴或输入客户原始问题，按 Ctrl + Enter 检索（支持连续追问，自动联动 QA / 说明书 / 商品 / 医药书库）"
            autoSize={{ minRows: 2, maxRows: 5 }}
            style={{ fontSize: 14 }}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, flexWrap: "wrap", gap: 8 }}>
            <Space size={8}>
              <span style={{ fontSize: 12, color: "var(--color-stone)" }}>默认渠道：</span>
              <Segmented
                size="small"
                value={channel}
                onChange={(v) => setChannel(v as Channel)}
                options={[
                  { value: "wecom", label: "企微" },
                  { value: "wechat", label: "微信" },
                  { value: "phone", label: "电话" },
                ]}
              />
            </Space>
            <Space>
              <Button onClick={startNewSession}>清空重来</Button>
              <Button type="primary" icon={<SendOutlined />} loading={loading} onClick={() => void runSearch()}>
                智能检索
              </Button>
            </Space>
          </div>
        </Card>

        {searched && answer && (
          <Card
            size="small"
            style={{
              marginBottom: 16,
              borderTop: `3px solid ${
                answer.mode === "rejected"
                  ? "var(--color-semantic-warning-text)"
                  : answer.mode === "general_ai"
                    ? "var(--color-accent-purple)"
                    : "var(--color-brand-green-dark)"
              }`,
            }}
            title={
              <Space size={6} wrap>
                <span>参考回复</span>
                <Tag color={MODE_META[answer.mode].color} style={{ marginInlineEnd: 0 }}>
                  {MODE_META[answer.mode].label}
                </Tag>
                {answer.medical && (
                  <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                    医药合规约束
                  </Tag>
                )}
                {answer.mode === "general_ai" ? (
                  <Tag color="purple" style={{ marginInlineEnd: 0 }}>
                    来源：AI 通用知识（无内部库依据）
                  </Tag>
                ) : answer.mode !== "rejected" ? (
                  <>
                    {hits.length > 0 && (
                      <Tag color="green" style={{ marginInlineEnd: 0 }}>
                        来源：QA 知识库
                      </Tag>
                    )}
                    {docHits.some((d) => d.docKind === "product") && (
                      <Tag color="cyan" style={{ marginInlineEnd: 0 }}>
                        来源：产品知识库
                      </Tag>
                    )}
                    {hits.length === 0 && !docHits.some((d) => d.docKind === "product") && relatedProducts.length > 0 && (
                      <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                        来源：商品推荐池
                      </Tag>
                    )}
                  </>
                ) : null}
                {(() => {
                  const topProductDocScore = docHits.find((d) => d.docKind === "product")?.score;
                  const topScore = hits[0]?.score ?? topProductDocScore;
                  if (topScore === undefined || answer.mode === "rejected") return null;
                  const pct = Math.round(topScore * 100);
                  if (pct >= 100) {
                    return (
                      <Tag
                        style={{
                          marginInlineEnd: 0,
                          background: "var(--color-brand-green)",
                          color: "var(--color-brand-teal-deep)",
                          borderColor: "var(--color-primary-deep)",
                          fontWeight: 700,
                        }}
                      >
                        100% 精准命中
                      </Tag>
                    );
                  }
                  return (
                    <Tag color="success" style={{ marginInlineEnd: 0, fontWeight: 600 }}>
                      匹配度 {pct}%
                    </Tag>
                  );
                })()}
                <span style={{ fontSize: 12, color: "var(--color-stone)", fontFamily: "var(--font-code-md)" }}>
                  {answer.provider ? answer.provider : "0 Token"}
                </span>
              </Space>
            }
            extra={
              answer.mode !== "rejected" && (
                <Space size={6}>
                  {answer.mode === "general_ai" && (
                    <Button size="small" icon={<PlusCircleOutlined />} onClick={openSaveQa}>
                      存为待审 QA
                    </Button>
                  )}
                  <Button
                    size="small"
                    type="primary"
                    icon={<CheckCircleOutlined />}
                    loading={quickLogging}
                    onClick={() => void handleQuickCopyAndLog()}
                  >
                    复制并记咨询
                  </Button>
                  <Button
                    size="small"
                    icon={<EditOutlined />}
                    onClick={() => setEditingDraft((v) => !v)}
                  >
                    {editingDraft ? "完成编辑" : "编辑"}
                  </Button>
                  <Button size="small" icon={<CopyOutlined />} onClick={() => void copyText(draftAnswer, "参考回复")}>
                    仅复制
                  </Button>
                  <Tooltip title="补充客户标识后再保存咨询记录">
                    <Button size="small" icon={<SaveOutlined />} onClick={() => setSaveOpen(true)} />
                  </Tooltip>
                </Space>
              )
            }
          >
            {answer.mode === "general_ai" && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 10 }}
                message="无内部知识库依据 · 仅供客服参考，严禁直接承诺疗效或替代正规诊疗"
              />
            )}

            {answer.mode !== "rejected" && answer.mode !== "general_ai" && (
              <div
                style={{
                  marginBottom: 10,
                  padding: "7px 10px",
                  borderRadius: 6,
                  background: "#f7faf8",
                  border: "1px solid #e3efe8",
                  fontSize: 12,
                  color: "#43534d",
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span style={{ fontWeight: 600, color: "#1c332b" }}>依据来源：</span>
                {hits.length > 0 ? (
                  <Tag color="green" style={{ marginInlineEnd: 0 }}>
                    QA 知识库 · {hits[0].qa.id}「{hits[0].qa.question.slice(0, 22)}
                    {hits[0].qa.question.length > 22 ? "…" : ""}」
                    {hits.length > 1 ? ` 等 ${hits.length} 条` : ""}
                  </Tag>
                ) : (
                  <Tag style={{ marginInlineEnd: 0 }}>QA 知识库：未命中</Tag>
                )}
                {docHits
                  .filter((d) => d.docKind === "product")
                  .slice(0, 4)
                  .map((d, idx) => (
                    <Tag
                      key={`${d.docKind}-${d.docNo}-${idx}`}
                      color="cyan"
                      style={{ marginInlineEnd: 0, cursor: "pointer" }}
                      onClick={() => setPreviewDocHit(d)}
                    >
                      产品知识库 · {d.docName}（点看原文）
                    </Tag>
                  ))}
                {relatedProducts.length > 0 && (
                  <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                    商品推荐池 · {relatedProducts.length} 款关联商品
                  </Tag>
                )}
                {docHits.some((d) => d.docKind === "medical") && (
                  <span style={{ fontSize: 12, color: "var(--color-stone)" }}>
                    （医药古籍仅在右侧供内部查阅，未用于生成本回复）
                  </span>
                )}
              </div>
            )}

            {answer.mode === "rejected" ? (
              <>
                <div className="qa-answer-text">{answer.text}</div>
                <div
                  style={{
                    marginTop: 12,
                    padding: "12px 14px",
                    borderRadius: 8,
                    background: "var(--color-semantic-warning-bg)",
                    border: "1px solid #EFE0B8",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 12,
                  }}
                >
                  <div style={{ fontSize: 12.5, color: "var(--color-semantic-warning-text)", flex: 1, minWidth: 240 }}>
                    <WarningOutlined style={{ marginRight: 6 }} />
                    若为医药或产品延伸问题，可按需调用 AI 生成参考草稿，或反馈为知识库缺口。
                  </div>
                  <Space size={8}>
                    <Button
                      size="small"
                      type="primary"
                      icon={<RobotOutlined />}
                      loading={generalLoading}
                      onClick={() => void runGeneralAnswer()}
                    >
                      AI 通用参考草稿
                    </Button>
                    <Button size="small" loading={feedbackSending === "gap"} onClick={() => void submitFeedback("gap")}>
                      反馈缺口
                    </Button>
                  </Space>
                </div>
              </>
            ) : (
              <>
                {editingDraft ? (
                  <Input.TextArea
                    value={draftAnswer}
                    onChange={(e) => setDraftAnswer(e.target.value)}
                    autoSize={{ minRows: 3, maxRows: 10 }}
                    style={{
                      fontSize: 14.5,
                      lineHeight: 1.8,
                      background:
                        hits[0] && Math.round(hits[0].score * 100) >= 100 ? "#ECFDF3" : "var(--color-surface)",
                      color: "var(--color-ink)",
                      borderColor:
                        hits[0] && Math.round(hits[0].score * 100) >= 100
                          ? "var(--color-brand-green-mid)"
                          : "var(--color-hairline)",
                      borderWidth: hits[0] && Math.round(hits[0].score * 100) >= 100 ? 1.5 : 1,
                      boxShadow:
                        hits[0] && Math.round(hits[0].score * 100) >= 100
                          ? "inset 4px 0 0 var(--color-brand-green)"
                          : undefined,
                    }}
                  />
                ) : (
                  <div
                    style={{
                      fontSize: 14.5,
                      lineHeight: 1.85,
                      padding: "12px 14px",
                      borderRadius: 8,
                      whiteSpace: "pre-wrap",
                      background:
                        hits[0] && Math.round(hits[0].score * 100) >= 100 ? "#ECFDF3" : "var(--color-surface)",
                      color: "var(--color-ink)",
                      border:
                        hits[0] && Math.round(hits[0].score * 100) >= 100
                          ? "1.5px solid var(--color-brand-green-mid)"
                          : "1px solid var(--color-hairline)",
                      boxShadow:
                        hits[0] && Math.round(hits[0].score * 100) >= 100
                          ? "inset 4px 0 0 var(--color-brand-green)"
                          : undefined,
                    }}
                  >
                    {renderHighlightedText(
                      draftAnswer,
                      query,
                      Boolean(hits[0] && Math.round(hits[0].score * 100) >= 100),
                    )}
                  </div>
                )}
                {lastLoggedNo && (
                  <div style={{ fontSize: 12, color: "var(--color-brand-green-dark)", marginTop: 8 }}>
                    ✓ 已自动记入咨询记录 <strong>{lastLoggedNo}</strong>（已解决 · {CHANNEL_LABEL[channel]}）
                  </div>
                )}
                {answer.degradedReason && !answer.medical && (
                  <div style={{ fontSize: 12, color: "var(--color-semantic-warning-text)", marginTop: 6 }}>
                    已降级：{answer.degradedReason}
                  </div>
                )}

                {/* 一键换语气 + 反馈栏 */}
                <div
                  style={{
                    marginTop: 12,
                    borderTop: "1px solid var(--color-hairline-soft)",
                    paddingTop: 10,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <Space size={6} wrap>
                    <span style={{ fontSize: 12, color: "var(--color-stone)" }}>一键改语气：</span>
                    <Button
                      size="small"
                      loading={rewritingTone === "friendly"}
                      onClick={() => void handleRewrite("friendly")}
                    >
                      更亲切
                    </Button>
                    <Button
                      size="small"
                      loading={rewritingTone === "concise"}
                      onClick={() => void handleRewrite("concise")}
                    >
                      更简洁
                    </Button>
                    <Button
                      size="small"
                      loading={rewritingTone === "professional"}
                      onClick={() => void handleRewrite("professional")}
                    >
                      更专业
                    </Button>
                  </Space>
                  <Space size={8} wrap>
                    <span style={{ fontSize: 12, color: "var(--color-stone)" }}>回复纠偏：</span>
                    {FEEDBACK_ACTIONS.map((f) => (
                      <Button
                        key={f.type}
                        size="small"
                        type="text"
                        style={{ padding: 0, fontSize: 12 }}
                        loading={feedbackSending === f.type}
                        onClick={() => void submitFeedback(f.type)}
                      >
                        {f.label}
                      </Button>
                    ))}
                  </Space>
                </div>
              </>
            )}
          </Card>
        )}

        {searched && (
          <Card
            size="small"
            title={`标准问答匹配（${hits.length}）`}
            extra={<span style={{ fontSize: 12, color: "var(--color-stone)" }}>按匹配度排序，弱相关结果已过滤</span>}
          >
            {hits.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配到已发布的 QA" />
            ) : (
              <Space direction="vertical" size={12} style={{ width: "100%" }}>
                {hits.map((hit) => {
                  const pct = Math.round(hit.score * 100);
                  const isExact = pct >= 100;
                  return (
                    <div
                      key={hit.qa.id}
                      style={{
                        border: isExact
                          ? "1.5px solid var(--color-brand-green-mid)"
                          : "1px solid var(--color-hairline-soft)",
                        background: isExact ? "#F4FDF8" : "transparent",
                        boxShadow: isExact ? "inset 4px 0 0 var(--color-brand-green)" : undefined,
                        borderRadius: 8,
                        padding: 12,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
                        <Typography.Text strong style={{ fontSize: 14 }}>
                          {renderHighlightedText(hit.qa.question, query)}
                        </Typography.Text>
                        {isExact ? (
                          <Tag
                            style={{
                              marginInlineEnd: 0,
                              background: "var(--color-brand-green)",
                              color: "var(--color-brand-teal-deep)",
                              borderColor: "var(--color-primary-deep)",
                              fontWeight: 700,
                              whiteSpace: "nowrap",
                            }}
                          >
                            100% 精准命中
                          </Tag>
                        ) : (
                          <span
                            style={{
                              fontSize: 12,
                              color: hit.score >= 0.6 ? "var(--color-brand-green-dark)" : "var(--color-semantic-warning-text)",
                              whiteSpace: "nowrap",
                              fontWeight: 600,
                            }}
                          >
                            匹配度 {pct}%
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 13, color: "var(--color-slate)", lineHeight: 1.75, margin: "6px 0 10px" }}>
                        {renderHighlightedText(hit.qa.answer, query, isExact)}
                      </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                      <Space size={6} wrap>
                        <Tag style={{ marginInlineEnd: 0 }}>{hit.qa.category}</Tag>
                        <Tag color="success" style={{ marginInlineEnd: 0 }}>
                          已发布
                        </Tag>
                        <span style={{ fontSize: 12, color: "var(--color-stone)" }}>
                          {hit.qa.id} · {MATCHED_LABEL[hit.matchedOn]} · 采用 {hit.qa.usedCount} 次
                        </span>
                      </Space>
                      <Space size={6}>
                        <Button size="small" onClick={() => setDraftAnswer(hit.qa.answer)}>
                          填入草稿
                        </Button>
                        <Button
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={() => void copyText(hit.qa.answer, "标准答案", hit)}
                        >
                          复制原文
                        </Button>
                      </Space>
                    </div>
                  </div>
                  );
                })}
              </Space>
            )}
          </Card>
        )}

        {!searched && (
          <Card size="small">
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="输入或粘贴客户问题开始对话，自动串联标准 QA、说明书、商品推荐与医药图书馆"
            />
          </Card>
        )}
      </Col>

      {/* 右栏：溯源资料 + 内嵌商品极速推荐 */}
      <Col span={6}>
        <Card
          size="small"
          title={
            <Space size={6}>
              <ShoppingOutlined style={{ color: "var(--color-brand-green-dark)" }} />
              <span>关联商品 · 极速推荐</span>
            </Space>
          }
          extra={
            <Button
              size="small"
              type="link"
              style={{ padding: 0, fontSize: 12 }}
              onClick={() => navigate(`/products${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`)}
            >
              全部商品
            </Button>
          }
          style={{ marginBottom: 14 }}
        >
          {relatedProducts.length > 0 ? (
            <Space direction="vertical" size={10} style={{ width: "100%" }}>
              {relatedProducts.slice(0, 4).map((p) => (
                <div
                  key={p.youzanProductId}
                  style={{
                    border: "1px solid var(--color-hairline)",
                    borderRadius: 8,
                    padding: 10,
                    background: "var(--color-surface)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 6 }}>
                    <Typography.Text strong style={{ fontSize: 13 }}>
                      {p.productName}
                    </Typography.Text>
                    <Tag color={p.productStatus === "on_sale" ? "success" : "default"} style={{ marginInlineEnd: 0 }}>
                      {PRODUCT_STATUS_LABEL[p.productStatus]}
                    </Tag>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--color-stone)", margin: "4px 0 8px" }}>
                    {p.spec || "标准规格"} · <span style={{ color: "var(--color-brand-green-dark)", fontWeight: 600 }}>¥{p.price}</span>
                  </div>
                  <Space size={6} style={{ width: "100%" }}>
                    <Button
                      size="small"
                      type="primary"
                      loading={prodScriptLoadingId === p.youzanProductId}
                      onClick={() => void handleAttachProductRecommendation(p)}
                      style={{ flex: 1 }}
                    >
                      拼入推荐话术
                    </Button>
                    {p.productUrl && (
                      <Tooltip title="复制官方商品链接">
                        <Button
                          size="small"
                          icon={<LinkOutlined />}
                          onClick={() => void copyText(p.productUrl, "商品链接")}
                        />
                      </Tooltip>
                    )}
                  </Space>
                </div>
              ))}
            </Space>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={searched ? "当前问题暂无直接关联商品" : "检索后自动展示可一键拼入话术的关联商品"}
            />
          )}
        </Card>

        <Card size="small" title="溯源资料与说明书">
          {(answer && answer.citations.length > 0) || docHits.length > 0 ? (
            <Space direction="vertical" size={12} style={{ width: "100%" }}>
              {answer?.citations.map((c, i) => (
                <div key={c.qa.id}>
                  <div style={{ fontSize: 12, color: "var(--color-slate)", marginBottom: 4, fontWeight: 500 }}>
                    [{i + 1}] {c.qa.id} · {c.qa.category}
                  </div>
                  <div className="quote-block">{c.qa.answer}</div>
                </div>
              ))}
              {docHits
                .filter((d) => d.docKind === "product")
                .map((d, idx) => (
                  <div key={`${d.docNo}-${idx}`} style={{ borderTop: "1px dashed var(--color-hairline)", paddingTop: 10 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: "var(--color-ink)", marginBottom: 4 }}>
                      📄 {d.docName}
                    </div>
                    <Space size={4} wrap style={{ marginBottom: 4 }}>
                      <Tag color="cyan" style={{ marginInlineEnd: 0, fontSize: 12 }}>
                        {d.docType}
                      </Tag>
                      <span style={{ fontSize: 12, color: "var(--color-stone)" }}>
                        {d.sectionPath}
                        {d.pageNo ? ` · 第${d.pageNo}页` : ""}
                      </span>
                      <Button
                        size="small"
                        type="link"
                        style={{ padding: 0, fontSize: 12, height: "auto" }}
                        onClick={() => setPreviewDocHit(d)}
                      >
                        展开原文
                      </Button>
                    </Space>
                    <div className="quote-block" style={{ fontSize: 12 }}>
                      {d.content}
                    </div>
                  </div>
                ))}
              {docHits.some((d) => d.docKind === "medical") && (
                <div style={{ borderTop: "1px solid var(--color-hairline)", paddingTop: 10 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "var(--color-stone)", marginBottom: 8 }}>
                    医药典籍参考（仅客服内部查阅，不用于对外回复）
                  </div>
                  <Space direction="vertical" size={10} style={{ width: "100%" }}>
                    {docHits
                      .filter((d) => d.docKind === "medical")
                      .map((d, idx) => (
                        <div key={`med-${d.docNo}-${idx}`}>
                          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--color-ink)", marginBottom: 4 }}>
                            📖 {d.docName}
                          </div>
                          <Space size={4} wrap style={{ marginBottom: 4 }}>
                            <Tag color="geekblue" style={{ marginInlineEnd: 0, fontSize: 12 }}>
                              {d.docType}
                            </Tag>
                            <span style={{ fontSize: 12, color: "var(--color-stone)" }}>
                              {d.sectionPath}
                              {d.pageNo ? ` · 检索片段 #${d.pageNo}` : ""}
                            </span>
                            <Button
                              size="small"
                              type="link"
                              style={{ padding: 0, fontSize: 12, height: "auto" }}
                              onClick={() => setPreviewDocHit(d)}
                            >
                              展开原文
                            </Button>
                          </Space>
                          <div className="quote-block" style={{ fontSize: 12 }}>
                            {d.content}
                          </div>
                        </div>
                      ))}
                  </Space>
                </div>
              )}
            </Space>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="检索后显示已审 QA 原文与说明书片段" />
          )}
        </Card>
      </Col>

      <Modal
        title={previewDocHit ? `原文溯源：${previewDocHit.docName}` : "原文溯源"}
        open={Boolean(previewDocHit)}
        onCancel={() => setPreviewDocHit(null)}
        footer={[
          <Button
            key="go"
            onClick={() => {
              const target = previewDocHit?.docKind === "medical" ? "/knowledge/medical" : "/knowledge/product";
              setPreviewDocHit(null);
              navigate(target);
            }}
          >
            前往{previewDocHit?.docKind === "medical" ? "医药知识库" : "产品知识库"}
          </Button>,
          <Button key="close" type="primary" onClick={() => setPreviewDocHit(null)}>
            关闭
          </Button>,
        ]}
        width={620}
      >
        {previewDocHit && (
          <Space direction="vertical" size={12} style={{ width: "100%" }}>
            <Space size={6} wrap>
              <Tag color={previewDocHit.docKind === "medical" ? "geekblue" : "cyan"}>{previewDocHit.docType}</Tag>
              <Tag>{previewDocHit.docNo}</Tag>
              <Tag>{previewDocHit.sectionPath}</Tag>
              {previewDocHit.pageNo && (
                <Tag>{previewDocHit.docKind === "medical" ? `检索片段 #${previewDocHit.pageNo}` : `第 ${previewDocHit.pageNo} 页`}</Tag>
              )}
            </Space>
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 8,
                background: "#fafaf8",
                border: "1px solid var(--color-hairline)",
                whiteSpace: "pre-wrap",
                lineHeight: 1.8,
                fontSize: 14,
                maxHeight: 420,
                overflowY: "auto",
              }}
            >
              {previewDocHit.content}
            </div>
            <div style={{ fontSize: 12, color: "var(--color-stone)" }}>
              注：此处展示的是 AI 检索命中的原始资料片段；医药典籍阅读器的页码会随字体大小和单/双页排版动态变化，与检索片段编号不同。
            </div>
          </Space>
        )}
      </Modal>

      <Modal
        title="保存为咨询记录（带客户标识）"
        open={saveOpen}
        onCancel={() => setSaveOpen(false)}
        onOk={() => void saveConsultation()}
        okText="保存"
        confirmLoading={saving}
      >
        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          <div>
            <div style={{ fontSize: 13, color: "var(--color-slate)", marginBottom: 6 }}>咨询渠道</div>
            <Select
              value={channel}
              style={{ width: "100%" }}
              onChange={setChannel}
              options={(Object.keys(CHANNEL_LABEL) as Channel[]).map((c) => ({ value: c, label: CHANNEL_LABEL[c] }))}
            />
          </div>
          <div>
            <div style={{ fontSize: 13, color: "var(--color-slate)", marginBottom: 6 }}>客户标识（可留空，建议脱敏）</div>
            <Input value={customerLabel} onChange={(e) => setCustomerLabel(e.target.value)} placeholder="例如：陈**" />
          </div>
        </Space>
      </Modal>

      <Modal
        title="沉淀为待审 QA"
        open={saveQaOpen}
        onCancel={() => setSaveQaOpen(false)}
        onOk={() => void handleSaveAsQa()}
        okText="提交审核"
        confirmLoading={savingQa}
      >
        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          <div>
            <div style={{ fontSize: 13, color: "var(--color-slate)", marginBottom: 4 }}>标准问题</div>
            <Typography.Text strong>{query}</Typography.Text>
          </div>
          <div>
            <div style={{ fontSize: 13, color: "var(--color-slate)", marginBottom: 4 }}>知识分类</div>
            <Select
              value={saveQaCategory}
              style={{ width: "100%" }}
              onChange={setSaveQaCategory}
              options={CATEGORIES.map((c) => ({ value: c, label: c }))}
            />
          </div>
          <div>
            <div style={{ fontSize: 13, color: "var(--color-slate)", marginBottom: 4 }}>标准答案（提交前请核对）</div>
            <Input.TextArea rows={6} value={saveQaAnswer} onChange={(e) => setSaveQaAnswer(e.target.value)} />
          </div>
        </Space>
      </Modal>
    </Row>
  );
}
