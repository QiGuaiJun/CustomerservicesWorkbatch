import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Drawer,
  Empty,
  Progress,
  Radio,
  Row,
  Skeleton,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { DownloadOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { useNavigate } from "react-router-dom";
import {
  CHANNEL_LABEL,
  FEEDBACK_TYPE_LABEL,
  RESOLUTION_LABEL,
  type AgentAnalyticsRow,
  type AnalyticsSummary,
  type ChannelAnalyticsRow,
  type ConsultationItem,
  type FeedbackItem,
  type QaEffectRow,
} from "@csw/shared";
import { api } from "@/features/api/client";

type PresetKey = "today" | "7d" | "30d" | "all" | "custom";

interface DrilldownState {
  title: string;
  channel?: string;
  agentId?: string;
  status?: string;
}

function presetToRange(preset: PresetKey): [string, string] | null {
  const today = dayjs().format("YYYY-MM-DD");
  if (preset === "today") return [today, today];
  if (preset === "7d") return [dayjs().subtract(6, "day").format("YYYY-MM-DD"), today];
  if (preset === "30d") return [dayjs().subtract(29, "day").format("YYYY-MM-DD"), today];
  if (preset === "all") return null;
  return null;
}

function fmtRate(rate: number | null): string {
  return rate === null ? "—" : `${rate}%`;
}

export default function AnalyticsPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();

  // 默认「全部」，确保本地示例数据（含历史日期）一打开即可见；可一键切换今日/7天/30天
  const [preset, setPreset] = useState<PresetKey>("all");
  const [dateRange, setDateRange] = useState<[string, string] | null>(null);
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);

  // I07 指标下钻抽屉
  const [drill, setDrill] = useState<DrilldownState | null>(null);
  const [drillRows, setDrillRows] = useState<ConsultationItem[]>([]);
  const [drillTotal, setDrillTotal] = useState(0);
  const [drillPage, setDrillPage] = useState(1);
  const [drillLoading, setDrillLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.analyticsSummary({
        dateFrom: dateRange?.[0],
        dateTo: dateRange?.[1],
      });
      setData(res);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载分析数据失败");
    } finally {
      setLoading(false);
    }
  }, [dateRange, message]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadDrilldown = useCallback(
    async (target: DrilldownState, pageNum: number) => {
      setDrillLoading(true);
      try {
        const res = await api.analyticsDrilldown({
          dateFrom: dateRange?.[0],
          dateTo: dateRange?.[1],
          channel: target.channel,
          agentId: target.agentId,
          status: target.status,
          page: pageNum,
          pageSize: 15,
        });
        setDrillRows(res.items);
        setDrillTotal(res.total);
      } catch (err) {
        message.error(err instanceof Error ? err.message : "加载下钻明细失败");
      } finally {
        setDrillLoading(false);
      }
    },
    [dateRange, message],
  );

  const openDrill = (target: DrilldownState) => {
    setDrill(target);
    setDrillPage(1);
    void loadDrilldown(target, 1);
  };

  const handlePresetChange = (next: PresetKey) => {
    setPreset(next);
    if (next !== "custom") {
      setDateRange(presetToRange(next));
    }
  };

  const handlePickerChange = (vals: [Dayjs | null, Dayjs | null] | null) => {
    if (vals && vals[0] && vals[1]) {
      setPreset("custom");
      setDateRange([vals[0].format("YYYY-MM-DD"), vals[1].format("YYYY-MM-DD")]);
    } else {
      setPreset("all");
      setDateRange(null);
    }
  };

  const channelColumns: ColumnsType<ChannelAnalyticsRow> = [
    { title: "渠道", dataIndex: "label", width: 120, render: (v: string) => <Typography.Text strong>{v}</Typography.Text> },
    {
      title: "咨询量",
      dataIndex: "total",
      width: 100,
      render: (v: number, row) => (
        <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openDrill({ title: `${row.label} · 全部咨询`, channel: row.channel })}>
          {v}
        </Button>
      ),
    },
    {
      title: "已解决",
      dataIndex: "resolved",
      width: 100,
      render: (v: number, row) => (
        <Button
          size="small"
          type="link"
          style={{ padding: 0, color: "#1D9E75" }}
          onClick={() => openDrill({ title: `${row.label} · 已解决`, channel: row.channel, status: "resolved" })}
        >
          {v}
        </Button>
      ),
    },
    {
      title: "待处理",
      dataIndex: "pending",
      width: 100,
      render: (v: number, row) => (
        <Button
          size="small"
          type="link"
          style={{ padding: 0, color: "#BA7517" }}
          onClick={() => openDrill({ title: `${row.label} · 待处理`, channel: row.channel, status: "pending" })}
        >
          {v}
        </Button>
      ),
    },
    {
      title: "解决率（排除待处理）",
      dataIndex: "resolutionRate",
      render: (rate: number | null, row) => (
        <Space size={8}>
          <Progress percent={rate ?? 0} size="small" style={{ width: 120, margin: 0 }} showInfo={false} />
          <span>{fmtRate(rate)}</span>
          <span style={{ fontSize: 12, color: "#8b95a5" }}>({row.resolved}/{row.closed})</span>
        </Space>
      ),
    },
    {
      title: "明细核对",
      key: "drill",
      width: 100,
      render: (_, row) => (
        <Button size="small" icon={<SearchOutlined />} onClick={() => openDrill({ title: `${row.label} · 咨询明细`, channel: row.channel })}>
          下钻
        </Button>
      ),
    },
  ];

  const agentColumns: ColumnsType<AgentAnalyticsRow> = [
    {
      title: "客服",
      key: "agent",
      width: 130,
      render: (_, row) => (
        <Space size={6}>
          <Typography.Text strong>{row.agentName}</Typography.Text>
          <span style={{ fontSize: 12, color: "#8b95a5", fontFamily: "monospace" }}>{row.agentId}</span>
        </Space>
      ),
    },
    {
      title: "咨询量",
      dataIndex: "totalConsult",
      width: 90,
      render: (v: number, row) => (
        <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openDrill({ title: `${row.agentName} · 全部咨询`, agentId: row.agentId })}>
          {v}
        </Button>
      ),
    },
    {
      title: "已解决",
      dataIndex: "resolved",
      width: 90,
      render: (v: number, row) => (
        <Button
          size="small"
          type="link"
          style={{ padding: 0, color: "#1D9E75" }}
          onClick={() => openDrill({ title: `${row.agentName} · 已解决`, agentId: row.agentId, status: "resolved" })}
        >
          {v}
        </Button>
      ),
    },
    {
      title: "待处理",
      dataIndex: "pending",
      width: 90,
      render: (v: number, row) => (
        <Button
          size="small"
          type="link"
          style={{ padding: 0, color: "#BA7517" }}
          onClick={() => openDrill({ title: `${row.agentName} · 待处理`, agentId: row.agentId, status: "pending" })}
        >
          {v}
        </Button>
      ),
    },
    {
      title: "解决率",
      dataIndex: "resolutionRate",
      width: 110,
      render: (v: number | null, row) => (
        <Tooltip title={`已解决 ${row.resolved} ÷ (总咨询 ${row.totalConsult} − 待处理 ${row.pending})`}>
          <span>{fmtRate(v)}</span>
        </Tooltip>
      ),
    },
    { title: "采用答案咨询", dataIndex: "qaAdopted", width: 115 },
    {
      title: "商品推荐（已发 / 已购）",
      key: "rec",
      width: 180,
      render: (_, row) => (
        <span>
          {row.recommendCount} <span style={{ color: "#8b95a5", fontSize: 12 }}>({row.sentRecommendCount} / {row.purchasedRecommendCount})</span>
        </span>
      ),
    },
    {
      title: "明细核对",
      key: "drill",
      width: 90,
      render: (_, row) => (
        <Button size="small" icon={<SearchOutlined />} onClick={() => openDrill({ title: `${row.agentName} · 咨询明细`, agentId: row.agentId })}>
          下钻
        </Button>
      ),
    },
  ];

  const qaColumns: ColumnsType<QaEffectRow> = [
    {
      title: "QA 编号",
      dataIndex: "qaId",
      width: 155,
      render: (v: string) => <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>,
    },
    { title: "标准问题", dataIndex: "question", ellipsis: true },
    { title: "分类", dataIndex: "category", width: 100, render: (v: string) => <Tag>{v}</Tag> },
    { title: "区间命中", dataIndex: "matchCount", width: 95 },
    { title: "区间采用", dataIndex: "adoptCount", width: 95 },
    { title: "采用率", dataIndex: "adoptRate", width: 90, render: (v: number | null) => fmtRate(v) },
    { title: "历史累计采用", dataIndex: "usedCount", width: 115 },
  ];

  const gapColumns: ColumnsType<FeedbackItem> = [
    {
      title: "类型",
      dataIndex: "type",
      width: 105,
      render: (t: FeedbackItem["type"]) => (
        <Tag color={t === "gap" ? "red" : "orange"}>{FEEDBACK_TYPE_LABEL[t]}</Tag>
      ),
    },
    { title: "客户问题", dataIndex: "queryText", ellipsis: true },
    { title: "提交人", dataIndex: "operator", width: 80 },
    {
      title: "状态",
      dataIndex: "handled",
      width: 85,
      render: (h: boolean) => <Tag color={h ? "success" : "warning"}>{h ? "已处理" : "待处理"}</Tag>,
    },
    { title: "时间", dataIndex: "createdAt", width: 145, render: (v: string) => v.slice(0, 16) },
    {
      title: "操作",
      key: "op",
      width: 90,
      render: () => (
        <Button size="small" type="link" style={{ padding: 0 }} onClick={() => navigate("/qa")}>
          去 QA 补录
        </Button>
      ),
    },
  ];

  const drillColumns: ColumnsType<ConsultationItem> = [
    {
      title: "咨询编号",
      dataIndex: "no",
      width: 150,
      render: (v: string) => <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>,
    },
    { title: "客户问题", dataIndex: "question", ellipsis: true },
    { title: "渠道", dataIndex: "channel", width: 92, render: (v: ConsultationItem["channel"]) => CHANNEL_LABEL[v] },
    { title: "负责人", dataIndex: "agentName", width: 80, render: (v: string | undefined, r) => v ?? r.agentId },
    {
      title: "状态",
      dataIndex: "resolutionStatus",
      width: 85,
      render: (v: ConsultationItem["resolutionStatus"]) => (
        <Tag color={v === "resolved" ? "success" : "warning"}>{RESOLUTION_LABEL[v]}</Tag>
      ),
    },
    { title: "创建时间", dataIndex: "createdAt", width: 145, render: (v: string) => v.slice(0, 16) },
  ];

  const maxTrendTotal = Math.max(1, ...(data?.trend.map((t) => t.total) ?? [1]));

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Card size="small">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <Space wrap size={12}>
            <Radio.Group
              size="small"
              optionType="button"
              value={preset}
              onChange={(e) => handlePresetChange(e.target.value as PresetKey)}
              options={[
                { value: "today", label: "今日" },
                { value: "7d", label: "近 7 天" },
                { value: "30d", label: "近 30 天" },
                { value: "all", label: "全部" },
              ]}
            />
            <DatePicker.RangePicker
              size="small"
              value={dateRange ? [dayjs(dateRange[0]), dayjs(dateRange[1])] : null}
              onChange={handlePickerChange}
              placeholder={["开始日期", "结束日期"]}
            />
          </Space>
          <Space size={8}>
            <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
              刷新
            </Button>
            <Button
              size="small"
              type="primary"
              icon={<DownloadOutlined />}
              href={api.analyticsExportUrl({ dateFrom: dateRange?.[0], dateTo: dateRange?.[1] })}
            >
              导出报表 CSV
            </Button>
          </Space>
        </div>
      </Card>

      <div
        style={{
          padding: "10px 14px",
          borderRadius: 8,
          background: "var(--color-surface-feature)",
          border: "1px solid var(--color-brand-green-soft)",
          fontSize: 12.5,
          color: "var(--color-brand-green-dark)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <span>
          <strong>统计口径（I02 / I07）：</strong>
          解决率 = 已解决 ÷ (总咨询 − 待处理)，分母严格排除待处理；已软删除记录不纳入统计。
        </span>
        <span style={{ fontSize: 12, opacity: 0.85 }}>点击任意指标卡或「下钻」按钮可 1:1 核对原始明细</span>
      </div>

      {loading && !data ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : !data ? (
        <Empty description="暂无分析数据" />
      ) : (
        <>
          <Row gutter={16}>
            <Col span={6}>
              <Card
                size="small"
                hoverable
                style={{ borderTop: "3px solid var(--color-brand-teal-deep)" }}
                onClick={() => openDrill({ title: "全部咨询明细" })}
              >
                <Statistic
                  title="总咨询量（点击下钻）"
                  value={data.overview.totalConsult}
                  valueStyle={{ fontSize: 28, fontWeight: 600, color: "var(--color-ink)", fontVariantNumeric: "tabular-nums" }}
                />
                <div style={{ fontSize: 12, color: "var(--color-stone)", marginTop: 4 }}>
                  区间：{dateRange ? `${dateRange[0]} ~ ${dateRange[1]}` : "全部时间"}
                </div>
              </Card>
            </Col>
            <Col span={6}>
              <Card
                size="small"
                hoverable
                style={{ borderTop: "3px solid var(--color-brand-green-mid)" }}
                onClick={() => openDrill({ title: "已解决咨询明细", status: "resolved" })}
              >
                <Statistic
                  title="已解决（点击下钻）"
                  value={data.overview.resolved}
                  valueStyle={{ fontSize: 28, fontWeight: 600, color: "var(--color-brand-green-dark)", fontVariantNumeric: "tabular-nums" }}
                />
                <div style={{ fontSize: 12, color: "var(--color-stone)", marginTop: 4 }}>已标记解决的正式记录</div>
              </Card>
            </Col>
            <Col span={6}>
              <Card
                size="small"
                hoverable
                style={{ borderTop: "3px solid var(--color-semantic-warning-text)" }}
                onClick={() => openDrill({ title: "待处理咨询明细", status: "pending" })}
              >
                <Statistic
                  title="待处理（点击下钻）"
                  value={data.overview.pending}
                  valueStyle={{ fontSize: 28, fontWeight: 600, color: "var(--color-semantic-warning-text)", fontVariantNumeric: "tabular-nums" }}
                />
                <div style={{ fontSize: 12, color: "var(--color-stone)", marginTop: 4 }}>不计入解决率分母</div>
              </Card>
            </Col>
            <Col span={6}>
              <Card size="small" style={{ borderTop: "3px solid var(--color-brand-green)" }}>
                <Statistic
                  title="解决率（排除待处理）"
                  value={fmtRate(data.overview.resolutionRate)}
                  valueStyle={{ fontSize: 28, fontWeight: 600, color: "var(--color-brand-green-dark)", fontVariantNumeric: "tabular-nums" }}
                />
                <div style={{ fontSize: 12, color: "var(--color-stone)", marginTop: 4, fontFamily: "var(--font-code-md)" }}>
                  {data.overview.resolved} ÷ ({data.overview.totalConsult} − {data.overview.pending})
                </div>
              </Card>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col span={8}>
              <Card size="small">
                <Statistic
                  title="商品推荐（已发送 / 已购买）"
                  value={data.overview.totalRecommendations}
                  suffix={
                    <span style={{ fontSize: 13, color: "#5f6b7a" }}>
                      （已发 {data.overview.sentRecommendations} / 已购 {data.overview.purchasedRecommendations}）
                    </span>
                  }
                  valueStyle={{ fontSize: 20 }}
                />
              </Card>
            </Col>
            <Col span={8}>
              <Card size="small">
                <Statistic
                  title="QA 匹配采用率"
                  value={fmtRate(data.overview.qaAdoptRate)}
                  suffix={
                    <span style={{ fontSize: 13, color: "#5f6b7a" }}>
                      （采用 {data.overview.qaAdoptCount} / 匹配 {data.overview.qaMatchCount}）
                    </span>
                  }
                  valueStyle={{ fontSize: 20 }}
                />
              </Card>
            </Col>
            <Col span={8}>
              <Card size="small">
                <Statistic
                  title="答案反馈 / 知识盲区数"
                  value={data.overview.gapFeedbackCount}
                  valueStyle={{ fontSize: 20, color: data.overview.gapFeedbackCount > 0 ? "#cf1322" : "#1f2329" }}
                />
              </Card>
            </Col>
          </Row>

          {data.trend.length > 0 && (
            <Card size="small" title={`咨询日趋势（共 ${data.trend.length} 天）`}>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 110, overflowX: "auto", paddingBottom: 4 }}>
                {data.trend.map((t) => {
                  const pct = Math.max(8, Math.round((t.total / maxTrendTotal) * 80));
                  return (
                    <Tooltip key={t.date} title={`${t.date}：总计 ${t.total}（已解决 ${t.resolved} / 待处理 ${t.pending}）`}>
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", minWidth: 44 }}>
                        <span style={{ fontSize: 12, color: "var(--color-steel)", marginBottom: 2 }}>{t.total}</span>
                        <div
                          style={{
                            width: 24,
                            height: pct,
                            background: "linear-gradient(180deg, #00A35C 0%, #00684A 100%)",
                            borderRadius: "4px 4px 0 0",
                          }}
                        />
                        <span style={{ fontSize: 12, color: "var(--color-stone)", marginTop: 4 }}>{t.date.slice(5)}</span>
                      </div>
                    </Tooltip>
                  );
                })}
              </div>
            </Card>
          )}

          <Card size="small">
            <Tabs
              items={[
                {
                  key: "channel",
                  label: "渠道分析（I03）",
                  children: (
                    <Table
                      rowKey="channel"
                      size="small"
                      pagination={false}
                      columns={channelColumns}
                      dataSource={data.channels}
                    />
                  ),
                },
                {
                  key: "agent",
                  label: "客服工作分析（I04）",
                  children: (
                    <Table
                      rowKey="agentId"
                      size="small"
                      pagination={false}
                      columns={agentColumns}
                      dataSource={data.agents}
                      scroll={{ x: 860 }}
                    />
                  ),
                },
                {
                  key: "knowledge",
                  label: `知识库效果与盲区（I05）`,
                  children: (
                    <Space direction="vertical" size={16} style={{ width: "100%" }}>
                      <div>
                        <Typography.Text strong style={{ display: "block", marginBottom: 8 }}>
                          已发布 QA 使用与采用排行（Top 15）
                        </Typography.Text>
                        <Table
                          rowKey="qaId"
                          size="small"
                          pagination={false}
                          columns={qaColumns}
                          dataSource={data.topQa}
                          scroll={{ x: 800 }}
                        />
                      </div>
                      <div>
                        <Typography.Text strong style={{ display: "block", marginBottom: 8 }}>
                          无答案问题与反馈清单（{data.gapQuestions.length}）
                        </Typography.Text>
                        <Table
                          rowKey="id"
                          size="small"
                          pagination={{ pageSize: 8 }}
                          columns={gapColumns}
                          dataSource={data.gapQuestions}
                          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前时间范围内暂无反馈记录" /> }}
                        />
                      </div>
                    </Space>
                  ),
                },
              ]}
            />
          </Card>
        </>
      )}

      <Drawer
        title={drill ? `指标下钻核对：${drill.title}` : "明细核对"}
        open={Boolean(drill)}
        onClose={() => setDrill(null)}
        width={760}
        extra={
          drill && (
            <Button
              size="small"
              icon={<DownloadOutlined />}
              href={api.consultationExportUrl({
                dateFrom: dateRange?.[0],
                dateTo: dateRange?.[1],
                channel: drill.channel,
                agentId: drill.agentId,
                status: drill.status,
              })}
            >
              导出本批明细 CSV
            </Button>
          )
        }
      >
        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          <Alert
            type="success"
            message={`共核对到 ${drillTotal} 条原始咨询记录（与看板指标口径一致，已排除软删除）`}
          />
          <Table
            rowKey="no"
            size="small"
            loading={drillLoading}
            columns={drillColumns}
            dataSource={drillRows}
            pagination={{
              current: drillPage,
              pageSize: 15,
              total: drillTotal,
              showTotal: (t) => `共 ${t} 条`,
              onChange: (p) => {
                setDrillPage(p);
                if (drill) void loadDrilldown(drill, p);
              },
            }}
          />
        </Space>
      </Drawer>
    </Space>
  );
}
