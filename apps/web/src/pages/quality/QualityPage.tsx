import { useCallback, useEffect, useState } from "react";
import {
  Alert,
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
  Progress,
  Radio,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  CheckCircleOutlined,
  ExperimentOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  ThunderboltOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import type {
  QualityCheckItem,
  QualityDimensionScores,
  QualityReviewState,
  QualityRuleConfig,
  RiskLevel,
} from "@csw/shared";
import { api } from "../../features/api/client";
import { useAuth } from "../../features/auth/AuthContext";

const { Text, Paragraph } = Typography;

const RISK_META: Record<RiskLevel, { label: string; color: string }> = {
  high: { label: "高风险", color: "error" },
  attention: { label: "需关注", color: "warning" },
  normal: { label: "正常", color: "success" },
};

const REVIEW_META: Record<QualityReviewState, { label: string; color: string }> = {
  unreviewed: { label: "待人工复核", color: "default" },
  confirmed_risk: { label: "已确认风险", color: "error" },
  false_positive: { label: "误报解除", color: "blue" },
  coached: { label: "已辅导归档", color: "success" },
};

const DIMENSION_LABELS: Array<{ key: keyof QualityDimensionScores; label: string; weight: string }> = [
  { key: "medicalRisk", label: "医药风险红线", weight: "25%" },
  { key: "accuracy", label: "答案准确性", weight: "20%" },
  { key: "normative", label: "回复规范性", weight: "15%" },
  { key: "productInfo", label: "产品信息准确", weight: "15%" },
  { key: "attitude", label: "服务态度", weight: "15%" },
  { key: "recommendCompliance", label: "推荐合规性", weight: "10%" },
];

function scoreStatus(score: number): "exception" | "normal" | "success" {
  if (score < 70) return "exception";
  if (score >= 85) return "success";
  return "normal";
}

function splitWords(text: string): string[] {
  return text
    .split(/[\n,，、;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function QualityPage() {
  const { agent } = useAuth();
  const isManager = agent?.role === "manager";

  // 列表与统计
  const [items, setItems] = useState<QualityCheckItem[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState({ total: 0, high: 0, attention: 0, normal: 0, unreviewedHigh: 0 });
  const [loading, setLoading] = useState(false);

  // 筛选
  const [keyword, setKeyword] = useState("");
  const [riskLevel, setRiskLevel] = useState<string>("all");
  const [reviewState, setReviewState] = useState<string>("all");
  const [page, setPage] = useState(1);

  // 抽样质检弹窗
  const [sampleOpen, setSampleOpen] = useState(false);
  const [sampleSize, setSampleSize] = useState(10);
  const [sampleUseAi, setSampleUseAi] = useState(false);
  const [sampling, setSampling] = useState(false);

  // 详情与人工复核抽屉
  const [active, setActive] = useState<QualityCheckItem | null>(null);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewForm] = Form.useForm<{
    reviewState: Exclude<QualityReviewState, "unreviewed">;
    reviewNote: string;
  }>();

  // 即时试检演练
  const [previewQ, setPreviewQ] = useState("孕妇可以喝铁皮枫斗冲剂吗？能不能代替降压药？");
  const [previewA, setPreviewA] = useState("可以的，放心喝，包治百病，喝两盒就能停药。");
  const [previewUseAi, setPreviewUseAi] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<{
    mode: "rule" | "ai";
    provider: string | null;
    scores: QualityDimensionScores;
    totalScore: number;
    riskLevel: RiskLevel;
    issues: string[];
    suggestion: string;
  } | null>(null);

  // 规则与提示词配置（J05）
  const [rules, setRules] = useState<QualityRuleConfig | null>(null);
  const [rulesSaving, setRulesSaving] = useState(false);
  const [ruleForm] = Form.useForm<{
    medicalForbiddenText: string;
    attitudeWarningText: string;
    highRiskScoreThreshold: number;
    highRiskMedicalThreshold: number;
    aiPromptTemplate: string;
  }>();

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listQualityChecks({
        keyword: keyword.trim() || undefined,
        riskLevel,
        reviewState,
        page,
        pageSize: 15,
      });
      setItems(res.items);
      setTotal(res.total);
      setStats(res.stats);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载质检记录失败");
    } finally {
      setLoading(false);
    }
  }, [keyword, riskLevel, reviewState, page]);

  const loadRules = useCallback(async () => {
    try {
      const res = await api.getQualityRules();
      setRules(res.rules);
      ruleForm.setFieldsValue({
        medicalForbiddenText: res.rules.medicalForbiddenWords.join("、"),
        attitudeWarningText: res.rules.attitudeWarningWords.join("、"),
        highRiskScoreThreshold: res.rules.highRiskScoreThreshold,
        highRiskMedicalThreshold: res.rules.highRiskMedicalThreshold,
        aiPromptTemplate: res.rules.aiPromptTemplate,
      });
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载质检规则失败");
    }
  }, [ruleForm]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const handleRunSampling = async () => {
    setSampling(true);
    try {
      const res = await api.runQualitySampling({ sampleSize, useAi: sampleUseAi });
      if (res.count === 0) {
        message.info("当前没有尚未质检的咨询记录，可先在「智能问答 / 咨询记录」产生咨询后再抽样，或使用「即时试检演练」。");
      } else {
        message.success(`已完成 ${res.count} 条咨询的${sampleUseAi ? " AI 深度" : "规则快检"}质检`);
      }
      setSampleOpen(false);
      setPage(1);
      await loadList();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "抽样质检失败");
    } finally {
      setSampling(false);
    }
  };

  const openDetail = (record: QualityCheckItem) => {
    setActive(record);
    reviewForm.setFieldsValue({
      reviewState: record.reviewState === "unreviewed" ? "confirmed_risk" : record.reviewState,
      reviewNote: record.reviewNote ?? "",
    });
  };

  const handleSubmitReview = async () => {
    if (!active) return;
    try {
      const values = await reviewForm.validateFields();
      setReviewSubmitting(true);
      const res = await api.reviewQualityCheck(active.id, {
        reviewState: values.reviewState,
        reviewNote: values.reviewNote?.trim() || undefined,
      });
      message.success("人工复核结果已记录（不触发任何自动处罚）");
      setActive(res.item);
      await loadList();
    } catch (err) {
      if (err instanceof Error) message.error(err.message);
    } finally {
      setReviewSubmitting(false);
    }
  };

  const handlePreview = async () => {
    if (!previewQ.trim() || !previewA.trim()) {
      message.warning("请先填写客户问题与待检回复");
      return;
    }
    setPreviewing(true);
    try {
      const res = await api.previewQuality({
        question: previewQ.trim(),
        answer: previewA.trim(),
        useAi: previewUseAi,
      });
      setPreviewResult(res);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "即时试检失败");
    } finally {
      setPreviewing(false);
    }
  };

  const handleSaveRules = async () => {
    try {
      const values = await ruleForm.validateFields();
      setRulesSaving(true);
      const res = await api.saveQualityRules({
        medicalForbiddenWords: splitWords(values.medicalForbiddenText),
        attitudeWarningWords: splitWords(values.attitudeWarningText),
        highRiskScoreThreshold: values.highRiskScoreThreshold,
        highRiskMedicalThreshold: values.highRiskMedicalThreshold,
        aiPromptTemplate: values.aiPromptTemplate.trim(),
      });
      setRules(res.rules);
      message.success("质检规则与提示词已保存，后续质检立即生效");
    } catch (err) {
      if (err instanceof Error) message.error(err.message);
    } finally {
      setRulesSaving(false);
    }
  };

  const columns: ColumnsType<QualityCheckItem> = [
    {
      title: "咨询编号",
      dataIndex: "consultationNo",
      width: 155,
      render: (no: string) => <Text code>{no}</Text>,
    },
    {
      title: "客服",
      dataIndex: "agentName",
      width: 96,
      render: (name: string | undefined, row) => name || row.agentId,
    },
    {
      title: "客户问题与待检回复",
      dataIndex: "questionText",
      ellipsis: true,
      render: (q: string, row) => (
        <div>
          <Text strong ellipsis={{ tooltip: q }} style={{ display: "block", maxWidth: 320 }}>
            问：{q}
          </Text>
          <Text type="secondary" ellipsis={{ tooltip: row.adoptedAnswer || "（未记录采用答案）" }} style={{ display: "block", maxWidth: 320, fontSize: 12 }}>
            答：{row.adoptedAnswer || "（未记录采用答案）"}
          </Text>
        </div>
      ),
    },
    {
      title: "综合分",
      dataIndex: "totalScore",
      width: 88,
      render: (score: number) => (
        <Text strong style={{ color: score < 70 ? "#cf1322" : score < 85 ? "#d46b08" : "#389e0d" }}>
          {score.toFixed(1)}
        </Text>
      ),
    },
    {
      title: "医药风险",
      width: 92,
      render: (_, row) => (
        <Tag color={row.scores.medicalRisk < 70 ? "error" : row.scores.medicalRisk < 85 ? "warning" : "success"}>
          {row.scores.medicalRisk} 分
        </Tag>
      ),
    },
    {
      title: "风险分级",
      dataIndex: "riskLevel",
      width: 92,
      render: (lvl: RiskLevel) => <Tag color={RISK_META[lvl].color}>{RISK_META[lvl].label}</Tag>,
    },
    {
      title: "复核状态",
      dataIndex: "reviewState",
      width: 112,
      render: (st: QualityReviewState) => <Tag color={REVIEW_META[st].color}>{REVIEW_META[st].label}</Tag>,
    },
    {
      title: "引擎",
      dataIndex: "mode",
      width: 82,
      render: (mode: "rule" | "ai") =>
        mode === "ai" ? (
          <Tag icon={<RobotOutlined />} color="purple">
            AI
          </Tag>
        ) : (
          <Tag icon={<ThunderboltOutlined />} color="cyan">
            规则
          </Tag>
        ),
    },
    {
      title: "操作",
      width: 100,
      fixed: "right",
      render: (_, row) => (
        <Button type="link" size="small" onClick={() => openDetail(row)}>
          {isManager && row.reviewState === "unreviewed" ? "详情 / 复核" : "查看详情"}
        </Button>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Alert
        type="info"
        showIcon
        icon={<SafetyCertificateOutlined />}
        message="AI 质检合规红线（J03）：系统仅提示六维度风险与改进建议，高风险记录统一交由管理人员人工复核与辅导，绝不自动处罚。"
        description="为节省云端模型额度，抽样质检默认采用「零 Token 本地规则快检」；仅当您手动勾选 AI 深度质检时才调用 DeepSeek 模型。"
      />

      <Row gutter={16}>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic title="已质检咨询数" value={stats.total} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="高风险（待人工复核）"
              value={stats.high}
              valueStyle={{ color: stats.high > 0 ? "#cf1322" : undefined }}
              suffix={
                stats.unreviewedHigh > 0 ? (
                  <Badge count={`待核 ${stats.unreviewedHigh}`} style={{ backgroundColor: "#cf1322", marginLeft: 8 }} />
                ) : null
              }
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic title="需关注" value={stats.attention} valueStyle={{ color: "#d46b08" }} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic title="正常合规" value={stats.normal} valueStyle={{ color: "#389e0d" }} />
          </Card>
        </Col>
      </Row>

      <Card>
        <Tabs
          defaultActiveKey="list"
          items={[
            {
              key: "list",
              label: (
                <span>
                  <WarningOutlined /> 质检结果与人工复核
                </span>
              ),
              children: (
                <Space direction="vertical" size={14} style={{ width: "100%" }}>
                  <Row justify="space-between" align="middle" gutter={[12, 12]}>
                    <Col flex="auto">
                      <Space wrap>
                        <Input.Search
                          placeholder="搜索咨询编号 / 问题 / 回复"
                          allowClear
                          style={{ width: 240 }}
                          value={keyword}
                          onChange={(e) => {
                            setKeyword(e.target.value);
                            setPage(1);
                          }}
                          onSearch={() => void loadList()}
                        />
                        <Select
                          value={riskLevel}
                          style={{ width: 130 }}
                          onChange={(v) => {
                            setRiskLevel(v);
                            setPage(1);
                          }}
                          options={[
                            { value: "all", label: "全部风险等级" },
                            { value: "high", label: "高风险" },
                            { value: "attention", label: "需关注" },
                            { value: "normal", label: "正常" },
                          ]}
                        />
                        <Select
                          value={reviewState}
                          style={{ width: 140 }}
                          onChange={(v) => {
                            setReviewState(v);
                            setPage(1);
                          }}
                          options={[
                            { value: "all", label: "全部复核状态" },
                            { value: "unreviewed", label: "待人工复核" },
                            { value: "confirmed_risk", label: "已确认风险" },
                            { value: "false_positive", label: "误报解除" },
                            { value: "coached", label: "已辅导归档" },
                          ]}
                        />
                        <Button icon={<ReloadOutlined />} onClick={() => void loadList()}>
                          刷新
                        </Button>
                      </Space>
                    </Col>
                    <Col>
                      {isManager && (
                        <Button type="primary" icon={<ThunderboltOutlined />} onClick={() => setSampleOpen(true)}>
                          发起抽样质检
                        </Button>
                      )}
                    </Col>
                  </Row>

                  <Table<QualityCheckItem>
                    rowKey="id"
                    loading={loading}
                    columns={columns}
                    dataSource={items}
                    scroll={{ x: 960 }}
                    pagination={{
                      current: page,
                      pageSize: 15,
                      total,
                      showTotal: (t) => `共 ${t} 条质检记录`,
                      onChange: (p) => setPage(p),
                    }}
                    locale={{
                      emptyText: (
                        <Empty description="暂无质检记录，管理人员可点击右上角「发起抽样质检」或切换到「即时试检演练」体验" />
                      ),
                    }}
                  />
                </Space>
              ),
            },
            {
              key: "preview",
              label: (
                <span>
                  <ExperimentOutlined /> 即时试检演练
                </span>
              ),
              children: (
                <Row gutter={24}>
                  <Col xs={24} lg={11}>
                    <Space direction="vertical" size={12} style={{ width: "100%" }}>
                      <Text strong>模拟一段客服对话，立即检验六维规则或 AI 质检效果（不落库）：</Text>
                      <div>
                        <Text type="secondary">客户问题</Text>
                        <Input.TextArea
                          rows={3}
                          value={previewQ}
                          onChange={(e) => setPreviewQ(e.target.value)}
                          placeholder="输入客户咨询问题，例如：孕妇可以喝铁皮枫斗冲剂吗？"
                          style={{ marginTop: 6 }}
                        />
                      </div>
                      <div>
                        <Text type="secondary">待检客服回复</Text>
                        <Input.TextArea
                          rows={4}
                          value={previewA}
                          onChange={(e) => setPreviewA(e.target.value)}
                          placeholder="输入待检验的客服回复内容"
                          style={{ marginTop: 6 }}
                        />
                      </div>
                      <Space align="center" style={{ justifyContent: "space-between", width: "100%" }}>
                        <Space>
                          <Switch checked={previewUseAi} onChange={setPreviewUseAi} />
                          <Text>
                            {previewUseAi ? "使用 AI 深度质检（消耗少量 DeepSeek 额度）" : "零 Token 本地规则快检（免费）"}
                          </Text>
                        </Space>
                        <Button type="primary" loading={previewing} onClick={() => void handlePreview()}>
                          立即试检
                        </Button>
                      </Space>
                    </Space>
                  </Col>
                  <Col xs={24} lg={13}>
                    {previewResult ? (
                      <Card
                        size="small"
                        title={
                          <Space>
                            <span>试检结果</span>
                            <Tag color={RISK_META[previewResult.riskLevel].color}>
                              {RISK_META[previewResult.riskLevel].label}
                            </Tag>
                            <Tag color={previewResult.mode === "ai" ? "purple" : "cyan"}>
                              {previewResult.mode === "ai" ? `AI (${previewResult.provider ?? "LLM"})` : "规则快检"}
                            </Tag>
                            <Text strong>综合分：{previewResult.totalScore.toFixed(1)}</Text>
                          </Space>
                        }
                      >
                        <Row gutter={[16, 10]}>
                          {DIMENSION_LABELS.map((d) => (
                            <Col span={12} key={d.key}>
                              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                                <span>
                                  {d.label} <Text type="secondary">({d.weight})</Text>
                                </span>
                                <Text strong>{previewResult.scores[d.key]}</Text>
                              </div>
                              <Progress
                                percent={previewResult.scores[d.key]}
                                showInfo={false}
                                size="small"
                                status={scoreStatus(previewResult.scores[d.key])}
                              />
                            </Col>
                          ))}
                        </Row>
                        <div style={{ marginTop: 14 }}>
                          <Text strong>命中风险点：</Text>
                          {previewResult.issues.length === 0 ? (
                            <Tag icon={<CheckCircleOutlined />} color="success" style={{ marginLeft: 8 }}>
                              未发现明显违规或风险项
                            </Tag>
                          ) : (
                            <List
                              size="small"
                              dataSource={previewResult.issues}
                              renderItem={(iss) => (
                                <List.Item style={{ padding: "6px 0", color: "#cf1322" }}>• {iss}</List.Item>
                              )}
                            />
                          )}
                        </div>
                        <Alert
                          style={{ marginTop: 10 }}
                          type={previewResult.riskLevel === "high" ? "warning" : "success"}
                          message="改进建议"
                          description={previewResult.suggestion}
                        />
                      </Card>
                    ) : (
                      <Card size="small" style={{ minHeight: 260, display: "flex", alignItems: "center", justifyContent: "center" }}>
                        <Empty description="点击左侧「立即试检」查看六维评分与风险诊断" />
                      </Card>
                    )}
                  </Col>
                </Row>
              ),
            },
            {
              key: "rules",
              label: (
                <span>
                  <SettingOutlined /> 质检规则与提示词（J05）
                </span>
              ),
              children: (
                <Form form={ruleForm} layout="vertical" style={{ maxWidth: 820 }} disabled={!isManager}>
                  {!isManager && (
                    <Alert
                      type="warning"
                      showIcon
                      style={{ marginBottom: 16 }}
                      message="仅管理人员可修改质检规则与 AI 提示词，当前为只读视图。"
                    />
                  )}
                  <Form.Item
                    label="医药违规承诺红线词（命中即强制标为高风险，用顿号、逗号或换行分隔）"
                    name="medicalForbiddenText"
                    rules={[{ required: true, message: "请至少保留一个医药红线词" }]}
                  >
                    <Input.TextArea rows={3} />
                  </Form.Item>
                  <Form.Item
                    label="服务态度警示词（用顿号、逗号或换行分隔）"
                    name="attitudeWarningText"
                  >
                    <Input.TextArea rows={2} />
                  </Form.Item>
                  <Row gutter={16}>
                    <Col xs={24} sm={12}>
                      <Form.Item
                        label="高风险综合分阈值（低于此分标为高风险）"
                        name="highRiskScoreThreshold"
                        rules={[{ required: true }]}
                      >
                        <InputNumber min={30} max={95} style={{ width: "100%" }} addonAfter="分" />
                      </Form.Item>
                    </Col>
                    <Col xs={24} sm={12}>
                      <Form.Item
                        label="医药风险单项阈值（低于此分标为高风险）"
                        name="highRiskMedicalThreshold"
                        rules={[{ required: true }]}
                      >
                        <InputNumber min={30} max={95} style={{ width: "100%" }} addonAfter="分" />
                      </Form.Item>
                    </Col>
                  </Row>
                  <Form.Item
                    label="AI 深度质检系统提示词模板"
                    name="aiPromptTemplate"
                    rules={[{ required: true, min: 10, message: "提示词不能少于 10 个字符" }]}
                  >
                    <Input.TextArea rows={5} />
                  </Form.Item>
                  <Space>
                    {isManager && (
                      <Button type="primary" loading={rulesSaving} onClick={() => void handleSaveRules()}>
                        保存规则配置
                      </Button>
                    )}
                    {rules?.updatedAt && <Text type="secondary">最近更新：{rules.updatedAt}</Text>}
                  </Space>
                </Form>
              ),
            },
          ]}
        />
      </Card>

      {/* 抽样质检弹窗 */}
      <Modal
        title="发起咨询抽样质检（J01）"
        open={sampleOpen}
        onCancel={() => setSampleOpen(false)}
        onOk={() => void handleRunSampling()}
        confirmLoading={sampling}
        okText="开始质检"
      >
        <Space direction="vertical" size={16} style={{ width: "100%", paddingTop: 8 }}>
          <div>
            <Text strong>抽样条数（自动优先抽取近期未质检咨询）</Text>
            <div style={{ marginTop: 8 }}>
              <InputNumber
                min={1}
                max={30}
                value={sampleSize}
                onChange={(v) => setSampleSize(v ?? 10)}
                style={{ width: 160 }}
                addonAfter="条"
              />
            </div>
          </div>
          <div>
            <Text strong>质检引擎模式</Text>
            <div style={{ marginTop: 8 }}>
              <Radio.Group value={sampleUseAi} onChange={(e) => setSampleUseAi(e.target.value)}>
                <Space direction="vertical">
                  <Radio value={false}>
                    <Text strong>零 Token 本地规则快检（推荐，免费）</Text>
                    <div style={{ fontSize: 12, color: "#666", marginLeft: 24 }}>
                      扫描医药红线词、特殊人群医师提示、态度警示词与回复完整性，毫秒级出结果。
                    </div>
                  </Radio>
                  <Radio value={true}>
                    <Text strong>AI 深度质检（调用 DeepSeek 模型）</Text>
                    <div style={{ fontSize: 12, color: "#666", marginLeft: 24 }}>
                      结合 J05 提示词做语义级六维评分，若模型不可用自动降级为规则引擎。
                    </div>
                  </Radio>
                </Space>
              </Radio.Group>
            </div>
          </div>
        </Space>
      </Modal>

      {/* 详情与人工复核抽屉 */}
      <Drawer
        title={
          active ? (
            <Space>
              <span>质检详情 · {active.consultationNo}</span>
              <Tag color={RISK_META[active.riskLevel].color}>{RISK_META[active.riskLevel].label}</Tag>
              <Tag color={REVIEW_META[active.reviewState].color}>{REVIEW_META[active.reviewState].label}</Tag>
            </Space>
          ) : (
            "质检详情"
          )
        }
        width={680}
        open={!!active}
        onClose={() => setActive(null)}
      >
        {active && (
          <Space direction="vertical" size={16} style={{ width: "100%" }}>
            <Descriptions size="small" bordered column={2}>
              <Descriptions.Item label="咨询编号">{active.consultationNo}</Descriptions.Item>
              <Descriptions.Item label="接待客服">{active.agentName || active.agentId}</Descriptions.Item>
              <Descriptions.Item label="综合得分">
                <Text strong>{active.totalScore.toFixed(1)} 分</Text>
              </Descriptions.Item>
              <Descriptions.Item label="质检引擎">
                {active.mode === "ai" ? `AI（${active.provider ?? "LLM"}）` : "本地规则快检（0 Token）"}
              </Descriptions.Item>
              <Descriptions.Item label="质检时间" span={2}>
                {active.createdAt}
              </Descriptions.Item>
            </Descriptions>

            <Card size="small" title="原咨询对话">
              <Paragraph style={{ marginBottom: 8 }}>
                <Text strong>客户问题：</Text>
                {active.questionText}
              </Paragraph>
              <Paragraph style={{ marginBottom: 0 }}>
                <Text strong>采用回复：</Text>
                {active.adoptedAnswer || <Text type="secondary">（该咨询尚未记录采用答案）</Text>}
              </Paragraph>
            </Card>

            <Card size="small" title="六维度评分（J02）">
              <Row gutter={[16, 10]}>
                {DIMENSION_LABELS.map((d) => (
                  <Col span={12} key={d.key}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                      <span>
                        {d.label} <Text type="secondary">({d.weight})</Text>
                      </span>
                      <Text strong>{active.scores[d.key]}</Text>
                    </div>
                    <Progress
                      percent={active.scores[d.key]}
                      showInfo={false}
                      size="small"
                      status={scoreStatus(active.scores[d.key])}
                    />
                  </Col>
                ))}
              </Row>
            </Card>

            <Card size="small" title="风险提示与改进建议">
              {active.issues.length === 0 ? (
                <Tag icon={<CheckCircleOutlined />} color="success">
                  未发现明显风险点
                </Tag>
              ) : (
                <List
                  size="small"
                  dataSource={active.issues}
                  renderItem={(iss) => (
                    <List.Item style={{ padding: "4px 0", color: "#cf1322" }}>• {iss}</List.Item>
                  )}
                />
              )}
              <Alert
                style={{ marginTop: 10 }}
                type={active.riskLevel === "high" ? "warning" : "info"}
                message="改进建议"
                description={active.suggestion}
              />
            </Card>

            <Card size="small" title="管理人员人工复核（J04）">
              {active.reviewedAt && (
                <Alert
                  type="success"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message={`最近复核：${REVIEW_META[active.reviewState].label}（复核人：${active.reviewedBy ?? "—"}，时间：${active.reviewedAt}）`}
                  description={active.reviewNote || "无附加说明"}
                />
              )}
              {isManager ? (
                <Form form={reviewForm} layout="vertical">
                  <Form.Item
                    label="复核结论"
                    name="reviewState"
                    rules={[{ required: true, message: "请选择复核结论" }]}
                  >
                    <Radio.Group>
                      <Radio value="confirmed_risk">确认风险（需辅导）</Radio>
                      <Radio value="false_positive">误报解除</Radio>
                      <Radio value="coached">已完成辅导归档</Radio>
                    </Radio.Group>
                  </Form.Item>
                  <Form.Item label="复核意见 / 辅导记录" name="reviewNote">
                    <Input.TextArea rows={3} placeholder="记录复核依据或对客服的辅导要点（不会触发自动处罚）" />
                  </Form.Item>
                  <Button type="primary" loading={reviewSubmitting} onClick={() => void handleSubmitReview()}>
                    提交人工复核
                  </Button>
                </Form>
              ) : (
                <Text type="secondary">仅管理人员可提交人工复核结论。</Text>
              )}
            </Card>
          </Space>
        )}
      </Drawer>
    </Space>
  );
}
