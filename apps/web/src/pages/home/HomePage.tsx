import { useEffect, useState } from "react";
import { App, Button, Card, Col, Empty, List, Row, Skeleton, Space, Statistic, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  DatabaseOutlined,
  MessageOutlined,
  PlusOutlined,
  ReadOutlined,
  RightOutlined,
  ShoppingOutlined,
} from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { CHANNEL_LABEL, RESOLUTION_LABEL, type ConsultationItem, type HotQuestion, type OverviewMetrics } from "@csw/shared";
import { api } from "@/features/api/client";

const columns: ColumnsType<ConsultationItem> = [
  {
    title: "咨询编号",
    dataIndex: "no",
    width: 150,
    render: (v: string) => (
      <span style={{ fontFamily: "var(--font-code-md)", fontSize: 12, color: "var(--color-brand-green-dark)", fontWeight: 500 }}>
        {v}
      </span>
    ),
  },
  { title: "客户问题", dataIndex: "question", ellipsis: true },
  { title: "渠道", dataIndex: "channel", width: 96, render: (v: ConsultationItem["channel"]) => CHANNEL_LABEL[v] },
  {
    title: "负责人",
    dataIndex: "agentName",
    width: 84,
    render: (v: string | undefined, row) => v ?? row.agentId,
  },
  {
    title: "状态",
    dataIndex: "resolutionStatus",
    width: 90,
    render: (v: ConsultationItem["resolutionStatus"]) => (
      <Tag color={v === "resolved" ? "success" : "warning"}>{RESOLUTION_LABEL[v]}</Tag>
    ),
  },
  { title: "创建时间", dataIndex: "createdAt", width: 136, render: (v: string) => v.slice(0, 16) },
];

function MetricCard({
  title,
  value,
  note,
  accent,
  valueColor,
}: {
  title: string;
  value: number;
  note: string;
  accent: string;
  valueColor?: string;
}) {
  return (
    <Card
      size="small"
      style={{ borderTop: `3px solid ${accent}` }}
      styles={{ body: { padding: "16px 18px" } }}
    >
      <Statistic
        title={<span style={{ fontSize: 12.5, color: "var(--color-steel)", fontWeight: 500 }}>{title}</span>}
        value={value}
        valueStyle={{
          fontSize: 28,
          fontWeight: 600,
          color: valueColor ?? "var(--color-ink)",
          fontVariantNumeric: "tabular-nums",
        }}
      />
      <div style={{ fontSize: 11.5, color: "var(--color-stone)", marginTop: 6 }}>{note}</div>
    </Card>
  );
}

export default function HomePage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [overview, setOverview] = useState<OverviewMetrics | null>(null);
  const [consults, setConsults] = useState<ConsultationItem[]>([]);
  const [hot, setHot] = useState<HotQuestion[]>([]);
  const [pendingFeedback, setPendingFeedback] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    Promise.all([api.overview(), api.listConsultations({ pageSize: 50 }), api.hotQuestions({ days: 30, limit: 6 })])
      .then(([ov, list, hotRes]) => {
        if (!alive) return;
        setOverview(ov);
        setConsults(list.items);
        setHot(hotRes.items);
        setPendingFeedback(hotRes.pendingFeedback);
      })
      .catch((err: unknown) => {
        if (alive) message.error(err instanceof Error ? err.message : "加载失败");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [message]);

  if (loading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (!overview) return <Empty description="数据加载失败，请确认后端服务已启动" />;

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      {/* MongoDB 风格深墨青顶部快捷行动条 */}
      <div
        style={{
          background: "var(--color-brand-teal-deep)",
          color: "#FFFFFF",
          borderRadius: 12,
          padding: "16px 22px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 14,
          border: "1px solid var(--color-hairline-dark)",
        }}
      >
        <div>
          <div style={{ fontSize: 15.5, fontWeight: 600, display: "flex", alignItems: "center", gap: 8 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: "var(--color-brand-green)",
                display: "inline-block",
              }}
            />
            今日工作概览（{overview.today}）
          </div>
          <div style={{ fontSize: 12, color: "var(--color-on-dark-muted)", marginTop: 4 }}>
            本地 SQLite 实时工作副本 · 待处理咨询不计入解决率分母
          </div>
        </div>
        <Space wrap size={10}>
          <Button
            type="primary"
            className="mdb-dark-btn-primary"
            icon={<MessageOutlined />}
            onClick={() => navigate("/ask")}
          >
            进入智能问答
          </Button>
          <Button
            className="mdb-dark-btn"
            icon={<PlusOutlined />}
            onClick={() => navigate("/consultations")}
          >
            新增咨询
          </Button>
          <Button
            className="mdb-dark-btn"
            icon={<ShoppingOutlined />}
            onClick={() => navigate("/products")}
          >
            商品推荐
          </Button>
          <Button
            className="mdb-dark-btn"
            icon={<ReadOutlined />}
            onClick={() => navigate("/knowledge/medical")}
          >
            医药图书馆
          </Button>
        </Space>
      </div>

      <Row gutter={16}>
        <Col span={6}>
          <MetricCard
            title="今日咨询"
            value={overview.todayConsult}
            note={`按创建时间统计（${overview.today}）`}
            accent="var(--color-brand-teal-deep)"
          />
        </Col>
        <Col span={6}>
          <MetricCard
            title="已解决咨询"
            value={overview.resolved}
            note="状态为已解决，不含待处理"
            accent="var(--color-brand-green-mid)"
            valueColor="var(--color-brand-green-dark)"
          />
        </Col>
        <Col span={6}>
          <MetricCard
            title="待处理咨询"
            value={overview.pending}
            note="尚未标记解决，不计入解决率分母"
            accent="var(--color-semantic-warning-text)"
            valueColor={overview.pending > 0 ? "var(--color-semantic-warning-text)" : "var(--color-ink)"}
          />
        </Col>
        <Col span={6}>
          <MetricCard
            title="QA 知识量"
            value={overview.qaPublished}
            note="已审核且已发布的标准 QA 数"
            accent="var(--color-brand-green-dark)"
          />
        </Col>
      </Row>

      <Row gutter={16}>
        <Col span={16}>
          <Card
            size="small"
            title="最近咨询"
            extra={
              <Button type="link" size="small" onClick={() => navigate("/consultations")}>
                查看全部 <RightOutlined style={{ fontSize: 10 }} />
              </Button>
            }
            styles={{ body: { padding: 0 } }}
          >
            <Table
              rowKey="no"
              size="small"
              columns={columns}
              dataSource={consults.slice(0, 6)}
              pagination={false}
              scroll={{ x: 640 }}
              locale={{ emptyText: "暂无咨询记录" }}
            />
          </Card>
        </Col>

        <Col span={8}>
          <Card size="small" title="待办事项" style={{ marginBottom: 16 }}>
            <List
              size="small"
              dataSource={[
                { label: "待审核 QA", count: overview.pendingReviewQa, path: "/qa", hint: "需审核通过后方可进入检索" },
                { label: "待处理咨询", count: overview.pending, path: "/consultations", hint: "建议当日闭环，避免堆积" },
                {
                  label: "待处理反馈",
                  count: pendingFeedback,
                  path: "/qa",
                  hint: "客服反馈的答案问题与知识缺口",
                },
              ]}
              renderItem={(item) => (
                <List.Item
                  actions={[
                    <Button key="go" type="link" size="small" onClick={() => navigate(item.path)}>
                      处理
                    </Button>,
                  ]}
                >
                  <List.Item.Meta
                    title={
                      <Space size={6}>
                        <span style={{ fontSize: 13, fontWeight: 500 }}>{item.label}</span>
                        <Tag color={item.count > 0 ? "warning" : "default"} style={{ marginInlineEnd: 0 }}>
                          {item.count}
                        </Tag>
                      </Space>
                    }
                    description={<span style={{ fontSize: 12, color: "var(--color-stone)" }}>{item.hint}</span>}
                  />
                </List.Item>
              )}
            />
          </Card>

          <Card size="small" title="数据导出">
            <Space direction="vertical" size={8} style={{ fontSize: 13, width: "100%" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--color-steel)" }}>上次导出</span>
                <span style={{ fontFamily: "var(--font-code-md)", fontSize: 12 }}>{overview.lastSyncAt ?? "尚未导出"}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--color-steel)" }}>待导出记录</span>
                <Tag
                  style={{
                    marginInlineEnd: 0,
                    background: overview.pendingExport > 0 ? "var(--color-semantic-warning-bg)" : "var(--color-surface-feature)",
                    color: overview.pendingExport > 0 ? "var(--color-semantic-warning-text)" : "var(--color-brand-green-dark)",
                    borderColor: "transparent",
                  }}
                >
                  {overview.pendingExport} 条
                </Tag>
              </div>
              <div style={{ fontSize: 12, color: "var(--color-stone)" }}>单向导出到 WPS，WPS 侧改动不会回流</div>
              <Button size="small" icon={<DatabaseOutlined />} block onClick={() => navigate("/data")} style={{ marginTop: 4 }}>
                进入数据中心
              </Button>
            </Space>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="热门问题（近 30 天）"
        extra={<span style={{ fontSize: 12, color: "var(--color-stone)" }}>按问题原文精确聚合，未做语义聚类</span>}
      >
        {hot.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="近 30 天暂无咨询记录" />
        ) : (
          <List
            size="small"
            dataSource={hot}
            renderItem={(item, idx) => (
              <List.Item
                actions={[
                  <Button
                    key="ask"
                    type="link"
                    size="small"
                    onClick={() => navigate(`/ask?q=${encodeURIComponent(item.question)}`)}
                  >
                    去问答
                  </Button>,
                ]}
              >
                <List.Item.Meta
                  avatar={
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 22,
                        height: 22,
                        borderRadius: 6,
                        fontSize: 11,
                        fontWeight: 600,
                        fontFamily: "var(--font-code-md)",
                        background: idx < 3 ? "var(--color-surface-feature)" : "var(--color-surface-soft)",
                        color: idx < 3 ? "var(--color-brand-green-dark)" : "var(--color-stone)",
                      }}
                    >
                      {idx + 1}
                    </span>
                  }
                  title={<span style={{ fontSize: 13.5, fontWeight: 500 }}>{item.question}</span>}
                  description={
                    <span style={{ fontSize: 12, color: "var(--color-stone)" }}>
                      近 30 天 {item.count} 次 · 最近 {item.lastAskedAt.slice(0, 16)}
                    </span>
                  }
                />
              </List.Item>
            )}
          />
        )}
      </Card>
    </Space>
  );
}
