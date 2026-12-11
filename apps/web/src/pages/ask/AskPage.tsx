import { useEffect, useRef, useState } from "react";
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
  Select,
  Space,
  Tag,
  Typography,
} from "antd";
import {
  CopyOutlined,
  FileSearchOutlined,
  PlusCircleOutlined,
  RobotOutlined,
  SaveOutlined,
  SendOutlined,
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
import { hotQuestions, recentSearches } from "@/mock/data";

/** 「答案有问题」的三种反馈，与后端 FEEDBACK_TYPES 对齐（gap 由拒答场景单独触发） */
const FEEDBACK_ACTIONS: Array<{ type: FeedbackType; label: string }> = [
  { type: "inaccurate", label: "不准确" },
  { type: "outdated", label: "已过期" },
  { type: "suggest", label: "建议修改" },
];

const MODE_META: Record<AnswerResult["mode"], { label: string; color: string; tip: string }> = {
  generated: { label: "AI 生成", color: "green", tip: "基于内部知识库组织表达，非原文照搬，请核对后发送" },
  excerpt: { label: "原文摘录", color: "gold", tip: "医疗相关或模型降级：仅展示内部资料原文，未作改写与推断" },
  rejected: { label: "库内暂无依据", color: "default", tip: "四库（QA/说明书/商品/医药书库）均未命中，已拦截自动生成（0 Token）" },
  general_ai: {
    label: "AI 通用参考",
    color: "purple",
    tip: "由 DeepSeek 基于通用常识生成，无企业内部知识库依据，仅供客服参考，严禁直接承诺疗效",
  },
};

const MATCHED_LABEL: Record<SearchHit["matchedOn"], string> = {
  question: "命中标准问题",
  similar: "命中相似问法",
  answer: "命中答案正文",
  vector: "语义匹配",
};

export default function AskPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [answer, setAnswer] = useState<AnswerResult | null>(null);
  const [relatedProducts, setRelatedProducts] = useState<ProductItem[]>([]);
  const [docHits, setDocHits] = useState<DocSearchHit[]>([]);
  const autoRan = useRef(false);

  const [saveOpen, setSaveOpen] = useState(false);
  const [channel, setChannel] = useState<Channel>("wecom");
  const [customerLabel, setCustomerLabel] = useState("");
  const [saving, setSaving] = useState(false);
  /** 反馈提交中的类型，用于按钮 loading；null 表示空闲 */
  const [feedbackSending, setFeedbackSending] = useState<FeedbackType | null>(null);
  /** 方案 B：按需手动调用 AI 通用参考草稿 */
  const [generalLoading, setGeneralLoading] = useState(false);
  /** 一键将通用参考沉淀为待审 QA */
  const [saveQaOpen, setSaveQaOpen] = useState(false);
  const [saveQaCategory, setSaveQaCategory] = useState<string>("医药科普");
  const [saveQaAnswer, setSaveQaAnswer] = useState("");
  const [savingQa, setSavingQa] = useState(false);

  /**
   * G11 答案反馈。三种「答案有问题」+ 一种「知识缺口」，
   * 全部落进 answer_feedback 表，由管理人员在待办里处理。
   * 409 表示同一问题已在待办中——这是正常业务态，按提示处理即可，不当报错。
   */
  const submitFeedback = async (type: FeedbackType) => {
    if (!answer) return;
    setFeedbackSending(type);
    try {
      await api.createFeedback({
        type,
        queryText: query.trim(),
        answerText: answer.text.slice(0, 2000),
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
      message.warning("请先粘贴客户问题");
      return;
    }
    if (raw) setQuery(raw);
    setLoading(true);
    setSearched(true);
    try {
      const res = await api.search(q);
      setHits(res.hits);
      setAnswer(res.answer);
      setRelatedProducts(res.relatedProducts ?? []);
      setDocHits(res.docHits ?? []);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "检索失败");
      setHits([]);
      setAnswer(null);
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

  const runGeneralAnswer = async () => {
    const q = query.trim();
    if (!q) return;
    setGeneralLoading(true);
    try {
      const res = await api.generalAnswer(q);
      setAnswer(res.answer);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "AI 通用参考生成失败");
    } finally {
      setGeneralLoading(false);
    }
  };

  const openSaveQa = () => {
    if (!answer) return;
    setSaveQaCategory(answer.medical ? "医药科普" : CATEGORIES[0]);
    setSaveQaAnswer(answer.text);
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
        adoptedAnswer: answer.mode === "rejected" ? null : answer.text,
      });
      message.success(`已保存为咨询记录 ${created.no}`);
      setSaveOpen(false);
      setCustomerLabel("");
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Row gutter={16} align="top">
      <Col span={5}>
        <Card size="small" title="最近搜索" style={{ marginBottom: 16 }} styles={{ body: { padding: "8px 8px" } }}>
          <List
            size="small"
            split={false}
            dataSource={recentSearches}
            renderItem={(item) => (
              <List.Item style={{ padding: "4px 8px", cursor: "pointer", borderRadius: 4 }} onClick={() => setQuery(item)}>
                <Space size={8}>
                  <FileSearchOutlined style={{ color: "#8b95a5" }} />
                  <span style={{ fontSize: 13 }}>{item}</span>
                </Space>
              </List.Item>
            )}
          />
        </Card>

        <Card size="small" title="常用问题" style={{ marginBottom: 16 }}>
          <Space size={[6, 8]} wrap>
            {hotQuestions.map((q) => (
              <Tag key={q} style={{ cursor: "pointer", marginInlineEnd: 0 }} onClick={() => setQuery(q)}>
                {q}
              </Tag>
            ))}
          </Space>
        </Card>

        <Card size="small" title="知识分类">
          <Space direction="vertical" size={2} style={{ width: "100%", fontSize: 13 }}>
            {CATEGORIES.map((c) => (
              <div key={c} style={{ padding: "5px 8px", borderRadius: 4, color: "#3d4653", cursor: "pointer" }}>
                {c}
              </div>
            ))}
          </Space>
        </Card>
      </Col>

      <Col span={13} style={{ minWidth: 0 }}>
        <Card size="small" style={{ marginBottom: 16 }}>
          <Input.TextArea
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void runSearch();
              }
            }}
            placeholder="粘贴客户原始问题，按 Ctrl + Enter 检索"
            autoSize={{ minRows: 2, maxRows: 5 }}
            style={{ fontSize: 14 }}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
            <span style={{ fontSize: 12, color: "#8b95a5" }}>
              优先匹配已发布 QA，自动联动产品说明书、商品目录与医药图书馆（四库无依据时拒答，0 Token）
            </span>
            <Space>
              <Button
                onClick={() => {
                  setQuery("");
                  setHits([]);
                  setAnswer(null);
                  setSearched(false);
                }}
              >
                清空
              </Button>
              <Button type="primary" icon={<SendOutlined />} loading={loading} onClick={() => void runSearch()}>
                检索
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
              <Space size={8}>
                <span>参考回复</span>
                <Tag color={MODE_META[answer.mode].color} style={{ marginInlineEnd: 0 }}>
                  {MODE_META[answer.mode].label}
                </Tag>
                {answer.sourceKind === "knowledge" && (
                  <Tag color="cyan" style={{ marginInlineEnd: 0 }}>
                    四库联动（说明书/商品/书库）
                  </Tag>
                )}
                {answer.provider && <span style={{ fontSize: 12, color: "#8b95a5" }}>{answer.provider}</span>}
              </Space>
            }
            extra={
              answer.mode !== "rejected" && (
                <Space>
                  {answer.mode === "general_ai" && (
                    <Button size="small" icon={<PlusCircleOutlined />} onClick={openSaveQa}>
                      存为待审 QA
                    </Button>
                  )}
                  <Button size="small" icon={<CopyOutlined />} onClick={() => void copyText(answer.text, "参考回复")}>
                    复制
                  </Button>
                  <Button size="small" icon={<SaveOutlined />} onClick={() => setSaveOpen(true)}>
                    保存为咨询记录
                  </Button>
                </Space>
              )
            }
          >
            <div style={{ fontSize: 12, color: "#8b95a5", marginBottom: 8 }}>{MODE_META[answer.mode].tip}</div>
            {answer.mode === "general_ai" && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 10 }}
                message="无内部知识库依据 · 仅供客服参考，严禁直接承诺疗效或替代正规诊疗"
              />
            )}
            <div className="qa-answer-text">{answer.text}</div>
            {answer.degradedReason && !answer.medical && (
              <div style={{ fontSize: 12, color: "#8f5a00", marginTop: 8 }}>已降级：{answer.degradedReason}</div>
            )}
            {answer.mode === "rejected" && (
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
                  若为医药或产品延伸问题，可按需调用 DeepSeek 生成参考草稿，或反馈为知识库缺口。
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
            )}
            {answer.mode !== "rejected" && (
              <div style={{ marginTop: 12, borderTop: "1px solid #f0f2f5", paddingTop: 10 }}>
                <Space size={10} wrap>
                  <span style={{ fontSize: 12, color: "#8b95a5" }}>这条回复有问题？</span>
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
            )}
          </Card>
        )}

        {searched && (
          <Card
            size="small"
            title={`标准问答匹配（${hits.length}）`}
            extra={<span style={{ fontSize: 12, color: "#8b95a5" }}>按匹配度排序，弱相关结果已过滤</span>}
          >
            {hits.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配到已发布的 QA" />
            ) : (
              <Space direction="vertical" size={12} style={{ width: "100%" }}>
                {hits.map((hit) => (
                  <div key={hit.qa.id} style={{ border: "1px solid #eef0f3", borderRadius: 8, padding: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <Typography.Text strong style={{ fontSize: 14 }}>
                        {hit.qa.question}
                      </Typography.Text>
                      <span
                        style={{ fontSize: 12, color: hit.score >= 0.6 ? "#1D9E75" : "#BA7517", whiteSpace: "nowrap" }}
                      >
                        匹配度 {Math.round(hit.score * 100)}%
                      </span>
                    </div>
                    <div style={{ fontSize: 13, color: "#3d4653", lineHeight: 1.7, margin: "6px 0 10px" }}>
                      {hit.qa.answer}
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                      <Space size={6} wrap>
                        <Tag style={{ marginInlineEnd: 0 }}>{hit.qa.category}</Tag>
                        <Tag color="success" style={{ marginInlineEnd: 0 }}>
                          已发布
                        </Tag>
                        <span style={{ fontSize: 12, color: "#8b95a5" }}>
                          {hit.qa.id} · {MATCHED_LABEL[hit.matchedOn]} · 更新于 {hit.qa.updatedAt.slice(0, 16)} · 采用{" "}
                          {hit.qa.usedCount} 次
                        </span>
                      </Space>
                      <Button
                        size="small"
                        icon={<CopyOutlined />}
                        onClick={() => void copyText(hit.qa.answer, "标准答案", hit)}
                      >
                        复制答案
                      </Button>
                    </div>
                  </div>
                ))}
              </Space>
            )}
          </Card>
        )}

        {!searched && (
          <Card size="small">
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="粘贴客户问题后检索，将同时展示标准 QA、参考资料与 AI 参考话术"
            />
          </Card>
        )}
      </Col>

      <Col span={6}>
        <Card size="small" title="参考资料" style={{ marginBottom: 16 }}>
          {(answer && answer.citations.length > 0) || docHits.length > 0 ? (
            <Space direction="vertical" size={12} style={{ width: "100%" }}>
              {answer?.citations.map((c, i) => (
                <div key={c.qa.id}>
                  <div style={{ fontSize: 12, color: "#5f6b7a", marginBottom: 4 }}>
                    [{i + 1}] {c.qa.id} · {c.qa.category}
                  </div>
                  <div className="quote-block">{c.qa.answer}</div>
                  {c.qa.isMedical && (
                    <Tag color="gold" style={{ marginTop: 6 }}>
                      医药资料 · 需专业确认
                    </Tag>
                  )}
                </div>
              ))}
              {docHits.map((d, idx) => (
                <div
                  key={`${d.docNo}-${idx}`}
                  style={{ borderTop: "1px dashed #eef0f3", paddingTop: 10 }}
                >
                  <div style={{ fontSize: 12, fontWeight: 500, color: "#1f2329", marginBottom: 4 }}>
                    📖 {d.docName}
                  </div>
                  <Space size={4} wrap style={{ marginBottom: 4 }}>
                    <Tag color={d.docKind === "medical" ? "geekblue" : "cyan"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                      {d.docType}
                    </Tag>
                    {d.evidenceLevel && (
                      <Tag
                        color={d.evidenceLevel.startsWith("高") ? "green" : d.evidenceLevel.startsWith("中") ? "blue" : "orange"}
                        style={{ marginInlineEnd: 0, fontSize: 11 }}
                      >
                        {d.evidenceLevel.split("（")[0]}证据
                      </Tag>
                    )}
                    <span style={{ fontSize: 11, color: "#8b95a5" }}>
                      {d.sectionPath}
                      {d.pageNo ? ` · 第${d.pageNo}页` : ""} · {d.version}
                    </span>
                  </Space>
                  <div className="quote-block" style={{ fontSize: 12 }}>
                    {d.content}
                  </div>
                </div>
              ))}
            </Space>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="检索后显示引用来源与说明书片段" />
          )}
        </Card>

        <Card
          size="small"
          title="关联商品"
          extra={
            <Button
              size="small"
              type="link"
              style={{ padding: 0, fontSize: 12 }}
              onClick={() => navigate(`/products${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`)}
            >
              去商品库
            </Button>
          }
        >
          {relatedProducts.length > 0 ? (
            <Space direction="vertical" size={10} style={{ width: "100%" }}>
              {relatedProducts.map((p) => (
                <div key={p.youzanProductId} style={{ border: "1px solid #eef0f3", borderRadius: 6, padding: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 6 }}>
                    <Typography.Text strong style={{ fontSize: 13 }}>
                      {p.productName}
                    </Typography.Text>
                    <Tag color={p.productStatus === "on_sale" ? "success" : "default"} style={{ marginInlineEnd: 0 }}>
                      {PRODUCT_STATUS_LABEL[p.productStatus]}
                    </Tag>
                  </div>
                  <div style={{ fontSize: 12, color: "#5f6b7a", margin: "4px 0 8px" }}>
                    {p.spec || "标准规格"} · <span style={{ color: "#1f2329", fontWeight: 500 }}>¥{p.price}</span>
                  </div>
                  <Button
                    size="small"
                    type="primary"
                    ghost
                    block
                    onClick={() =>
                      navigate(
                        `/products?productId=${encodeURIComponent(p.youzanProductId)}${query.trim() ? `&q=${encodeURIComponent(query.trim())}` : ""}`,
                      )
                    }
                  >
                    带入商品推荐
                  </Button>
                </div>
              ))}
            </Space>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={searched ? "命中 QA 暂未绑定关联商品" : "检索后自动展示命中 QA 关联商品"}
            />
          )}
        </Card>
      </Col>

      <Modal
        title="保存为咨询记录"
        open={saveOpen}
        onCancel={() => setSaveOpen(false)}
        onOk={() => void saveConsultation()}
        okText="保存"
        confirmLoading={saving}
      >
        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          <div>
            <div style={{ fontSize: 13, color: "#5f6b7a", marginBottom: 6 }}>咨询渠道</div>
            <Select
              value={channel}
              style={{ width: "100%" }}
              onChange={setChannel}
              options={(Object.keys(CHANNEL_LABEL) as Channel[]).map((c) => ({ value: c, label: CHANNEL_LABEL[c] }))}
            />
          </div>
          <div>
            <div style={{ fontSize: 13, color: "#5f6b7a", marginBottom: 6 }}>客户标识（可留空，建议脱敏）</div>
            <Input value={customerLabel} onChange={(e) => setCustomerLabel(e.target.value)} placeholder="例如：陈**" />
          </div>
          <div style={{ fontSize: 12, color: "#8b95a5" }}>
            将带入客户问题、匹配到的 QA 与参考回复，保存后可在咨询记录中标记处理状态。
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
            <div style={{ fontSize: 13, color: "#5f6b7a", marginBottom: 4 }}>标准问题</div>
            <Typography.Text strong>{query}</Typography.Text>
          </div>
          <div>
            <div style={{ fontSize: 13, color: "#5f6b7a", marginBottom: 4 }}>知识分类</div>
            <Select
              value={saveQaCategory}
              style={{ width: "100%" }}
              onChange={setSaveQaCategory}
              options={CATEGORIES.map((c) => ({ value: c, label: c }))}
            />
          </div>
          <div>
            <div style={{ fontSize: 13, color: "#5f6b7a", marginBottom: 4 }}>标准答案（提交前请核对并删去不确定表述）</div>
            <Input.TextArea rows={6} value={saveQaAnswer} onChange={(e) => setSaveQaAnswer(e.target.value)} />
          </div>
        </Space>
      </Modal>
    </Row>
  );
}
