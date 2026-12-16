import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import type { Dayjs } from "dayjs";
import { DownloadOutlined, PlusOutlined, ReloadOutlined, ShoppingOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useNavigate } from "react-router-dom";
import {
  CHANNEL_LABEL,
  CHANNELS,
  RECOMMEND_RESULT_LABEL,
  RESOLUTION_LABEL,
  RESOLUTION_STATUSES,
  SENT_STATUS_LABEL,
  type Channel,
  type ConsultationItem,
  type RecommendationItem,
  type ResolutionStatus,
} from "@csw/shared";
import { api } from "@/features/api/client";
import { useAuth } from "@/features/auth/AuthContext";

interface CreateFormValues {
  question: string;
  channel: Channel;
  customerLabel?: string;
  adoptedAnswer?: string;
}

/** 详情抽屉里展示的只读字段，统一走 Descriptions，避免各处手写排版 */
function detailItems(row: ConsultationItem) {
  return [
    { key: "no", label: "咨询编号", children: <span style={{ fontFamily: "monospace" }}>{row.no}</span> },
    { key: "channel", label: "渠道", children: CHANNEL_LABEL[row.channel] },
    { key: "agent", label: "负责人", children: row.agentName ?? row.agentId },
    {
      key: "status",
      label: "处理状态",
      children: (
        <Tag color={row.resolutionStatus === "resolved" ? "success" : "warning"}>
          {RESOLUTION_LABEL[row.resolutionStatus]}
        </Tag>
      ),
    },
    { key: "customer", label: "客户标识", children: row.customerLabel ?? "—" },
    { key: "created", label: "创建时间", children: row.createdAt },
    { key: "resolvedAt", label: "解决时间", children: row.resolvedAt ?? "—" },
  ];
}

export default function ConsultationsPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { agent } = useAuth();
  const isManager = agent?.role === "manager";

  const [rows, setRows] = useState<ConsultationItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [channelFilter, setChannelFilter] = useState("all");
  /** [起, 止]，格式 YYYY-MM-DD；空数组表示不限时间 */
  const [dateRange, setDateRange] = useState<[string, string] | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm] = Form.useForm<CreateFormValues>();

  const [detail, setDetail] = useState<ConsultationItem | null>(null);
  const [detailRecs, setDetailRecs] = useState<RecommendationItem[]>([]);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listConsultations({
        keyword,
        status: statusFilter,
        channel: channelFilter,
        dateFrom: dateRange?.[0],
        dateTo: dateRange?.[1],
        page,
        pageSize,
      });
      setRows(res.items);
      setTotal(res.total);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载咨询记录失败");
    } finally {
      setLoading(false);
    }
  }, [keyword, statusFilter, channelFilter, dateRange, page, pageSize, message]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 筛选条件变化时回到第一页，否则会停在空白的第 5 页 */
  const resetToFirstPage = () => setPage(1);

  const openDetail = (row: ConsultationItem) => {
    setDetail(row);
    setNoteDraft(row.resolutionNote ?? "");
    setDetailRecs([]);
    void api
      .listRecommendations({ consultationNo: row.no, pageSize: 50 })
      .then((res) => setDetailRecs(res.items))
      .catch(() => undefined);
  };

  const submitCreate = async () => {
    const values = await createForm.validateFields();
    setCreating(true);
    try {
      const created = await api.createConsultation({
        question: values.question.trim(),
        channel: values.channel,
        customerLabel: values.customerLabel?.trim() || null,
        adoptedAnswer: values.adoptedAnswer?.trim() || null,
      });
      message.success(`已新增咨询 ${created.no}`);
      setCreateOpen(false);
      createForm.resetFields();
      resetToFirstPage();
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "新增失败");
    } finally {
      setCreating(false);
    }
  };

  /** C06 状态流转：待处理 → 已解决。已解决的允许改回待处理，用于误操作纠正 */
  const toggleStatus = async (row: ConsultationItem) => {
    const next: ResolutionStatus = row.resolutionStatus === "resolved" ? "pending" : "resolved";
    try {
      const updated = await api.updateConsultation(row.no, {
        resolutionStatus: next,
        resolutionNote: next === "resolved" ? noteDraft || row.resolutionNote : row.resolutionNote,
      });
      message.success(next === "resolved" ? "已标记为已解决" : "已改回待处理");
      setDetail((prev) => (prev && prev.no === updated.no ? updated : prev));
      setNoteDraft(updated.resolutionNote ?? "");
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "状态更新失败");
    }
  };

  const saveNote = async () => {
    if (!detail) return;
    setSavingNote(true);
    try {
      const updated = await api.updateConsultation(detail.no, { resolutionNote: noteDraft.trim() || null });
      message.success("备注已保存");
      setDetail(updated);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "备注保存失败");
    } finally {
      setSavingNote(false);
    }
  };

  const remove = (row: ConsultationItem) => {
    Modal.confirm({
      title: "删除该咨询记录？",
      content: `将软删除 ${row.no}，记录仍保留在库中可由管理员恢复。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          await api.deleteConsultation(row.no);
          message.success("已删除");
          if (detail?.no === row.no) setDetail(null);
          await load();
        } catch (err) {
          message.error(err instanceof Error ? err.message : "删除失败");
        }
      },
    });
  };

  const columns: ColumnsType<ConsultationItem> = [
    {
      title: "咨询编号",
      dataIndex: "no",
      width: 160,
      render: (v: string) => <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>,
    },
    {
      title: "客户问题",
      dataIndex: "question",
      ellipsis: true,
      render: (v: string, row) => (
        <div>
          <div style={{ fontSize: 13 }}>{v}</div>
          {row.customerLabel && <div style={{ fontSize: 12, color: "var(--color-stone)" }}>客户：{row.customerLabel}</div>}
        </div>
      ),
    },
    {
      title: "渠道",
      dataIndex: "channel",
      width: 96,
      render: (v: Channel) => CHANNEL_LABEL[v],
    },
    {
      title: "负责人",
      dataIndex: "agentName",
      width: 90,
      render: (v: string | undefined, row) => v ?? row.agentId,
    },
    {
      title: "状态",
      dataIndex: "resolutionStatus",
      width: 90,
      render: (v: ResolutionStatus) => (
        <Tag color={v === "resolved" ? "success" : "warning"}>{RESOLUTION_LABEL[v]}</Tag>
      ),
    },
    {
      title: "创建时间",
      dataIndex: "createdAt",
      width: 136,
      render: (v: string) => v.slice(0, 16),
    },
    {
      title: "操作",
      width: 170,
      fixed: "right",
      render: (_, row) => (
        <Space size={4} wrap>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openDetail(row)}>
            详情
          </Button>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void toggleStatus(row)}>
            {row.resolutionStatus === "resolved" ? "改回待处理" : "标记解决"}
          </Button>
          {isManager && (
            <Button size="small" type="link" danger style={{ padding: 0 }} onClick={() => remove(row)}>
              删除
            </Button>
          )}
        </Space>
      ),
    },
  ];

  const pendingCount = rows.filter((r) => r.resolutionStatus === "pending").length;

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Row gutter={16}>
        <Col span={8}>
          <Card size="small">
            <Statistic title="筛选结果总数" value={total} valueStyle={{ fontSize: 22 }} />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small">
            <Statistic
              title="本页待处理"
              value={pendingCount}
              valueStyle={{ fontSize: 22, color: pendingCount > 0 ? "#BA7517" : undefined }}
            />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small">
            <Statistic title="本页已解决" value={rows.length - pendingCount} valueStyle={{ fontSize: 22, color: "#1D9E75" }} />
          </Card>
        </Col>
      </Row>

      <Card size="small" styles={{ body: { paddingTop: 12 } }}>
        <Space wrap size={10}>
          <Input.Search
            allowClear
            placeholder="搜索问题、编号或客户标识"
            style={{ width: 260 }}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onSearch={resetToFirstPage}
          />
          <Select
            style={{ width: 120 }}
            value={statusFilter}
            onChange={(v) => {
              setStatusFilter(v);
              resetToFirstPage();
            }}
            options={[
              { value: "all", label: "全部状态" },
              ...RESOLUTION_STATUSES.map((s) => ({ value: s, label: RESOLUTION_LABEL[s] })),
            ]}
          />
          <Select
            style={{ width: 130 }}
            value={channelFilter}
            onChange={(v) => {
              setChannelFilter(v);
              resetToFirstPage();
            }}
            options={[
              { value: "all", label: "全部渠道" },
              ...CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] })),
            ]}
          />
          <DatePicker.RangePicker
            style={{ width: 240 }}
            value={dateRange ? [dayjs(dateRange[0]), dayjs(dateRange[1])] : null}
            onChange={(vals: [Dayjs | null, Dayjs | null] | null) => {
              if (!vals || !vals[0] || !vals[1]) {
                setDateRange(null);
              } else {
                setDateRange([vals[0].format("YYYY-MM-DD"), vals[1].format("YYYY-MM-DD")]);
              }
              resetToFirstPage();
            }}
            placeholder={["开始日期", "结束日期"]}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
          <Button
            icon={<DownloadOutlined />}
            href={api.consultationExportUrl({
              keyword,
              status: statusFilter,
              channel: channelFilter,
              dateFrom: dateRange?.[0],
              dateTo: dateRange?.[1],
            })}
            target="_blank"
          >
            按当前筛选导出
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            新增咨询
          </Button>
        </Space>
      </Card>

      <Card size="small" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="no"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          scroll={{ x: 900 }}
          locale={{ emptyText: <Empty description="没有符合条件的咨询记录" /> }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50, 100],
            showTotal: (t) => `共 ${t} 条`,
            onChange: (p, size) => {
              setPage(p);
              setPageSize(size);
            },
          }}
        />
      </Card>

      <Modal
        title="新增咨询记录"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void submitCreate()}
        confirmLoading={creating}
        okText="保存"
        cancelText="取消"
        destroyOnClose
      >
        <Form form={createForm} layout="vertical" preserve={false} initialValues={{ channel: "wecom" }}>
          <Form.Item name="question" label="客户问题" rules={[{ required: true, message: "请填写客户问题原文" }]}>
            <Input.TextArea rows={3} placeholder="粘贴客户原话，不要改写" maxLength={500} showCount />
          </Form.Item>
          <Form.Item name="channel" label="渠道" rules={[{ required: true }]}>
            <Select options={CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] }))} />
          </Form.Item>
          <Form.Item name="customerLabel" label="客户标识（脱敏）" extra="如「陈**」，不要填写真实姓名或手机号">
            <Input placeholder="选填" maxLength={40} />
          </Form.Item>
          <Form.Item name="adoptedAnswer" label="采用答案" extra="选填，可稍后在详情里补充">
            <Input.TextArea rows={3} placeholder="选填" maxLength={1000} />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={detail ? `咨询详情 ${detail.no}` : "咨询详情"}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        width={520}
      >
        {detail && (
          <Space direction="vertical" size={16} style={{ width: "100%" }}>
            <Descriptions size="small" column={1} bordered items={detailItems(detail)} />

            <div>
              <Typography.Text strong style={{ fontSize: 13 }}>
                客户问题
              </Typography.Text>
              <div className="csw-prose" style={{ fontSize: 13.5, marginTop: 6 }}>{detail.question}</div>
            </div>

            <div>
              <Typography.Text strong style={{ fontSize: 13 }}>
                采用答案
              </Typography.Text>
              <div className="csw-prose" style={{ fontSize: 13.5, marginTop: 6, color: detail.adoptedAnswer ? "var(--color-ink)" : "var(--color-stone)" }}>
                {detail.adoptedAnswer || "尚未采用答案"}
              </div>
            </div>

            {detail.matchedQaIds.length > 0 && (
              <div>
                <Typography.Text strong style={{ fontSize: 13 }}>
                  匹配到的 QA
                </Typography.Text>
                <div style={{ marginTop: 6 }}>
                  <Space size={6} wrap>
                    {detail.matchedQaIds.map((id) => (
                      <Tag key={id} style={{ fontFamily: "var(--font-code-md)", fontSize: 12 }}>
                        {id}
                      </Tag>
                    ))}
                  </Space>
                </div>
              </div>
            )}

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <Typography.Text strong style={{ fontSize: 13 }}>
                  关联商品推荐（{detailRecs.length}）
                </Typography.Text>
                <Button
                  size="small"
                  type="link"
                  icon={<ShoppingOutlined />}
                  onClick={() =>
                    navigate(
                      `/products?consultationNo=${encodeURIComponent(detail.no)}&q=${encodeURIComponent(detail.question)}`,
                    )
                  }
                >
                  去推荐商品
                </Button>
              </div>
              {detailRecs.length > 0 ? (
                <Space direction="vertical" size={6} style={{ width: "100%", marginTop: 6 }}>
                  {detailRecs.map((rec) => (
                    <div
                      key={rec.no}
                      style={{
                        border: "1px solid #eef0f3",
                        borderRadius: 6,
                        padding: "6px 10px",
                        fontSize: 12,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <span style={{ fontWeight: 500 }}>{rec.productNameSnapshot}</span>
                        <span style={{ fontFamily: "monospace", color: "#8b95a5" }}>{rec.no}</span>
                      </div>
                      <Space size={6} style={{ marginTop: 4 }}>
                        <Tag color={rec.sentStatus === "sent" ? "success" : "default"}>
                          {SENT_STATUS_LABEL[rec.sentStatus]}
                        </Tag>
                        <Tag>{RECOMMEND_RESULT_LABEL[rec.recommendResult]}</Tag>
                        <span style={{ color: "#8b95a5" }}>¥{rec.priceSnapshot}</span>
                      </Space>
                    </div>
                  ))}
                </Space>
              ) : (
                <div style={{ fontSize: 12, color: "#8b95a5", marginTop: 4 }}>暂无关联推荐记录</div>
              )}
            </div>

            <div>
              <Typography.Text strong style={{ fontSize: 13 }}>
                处理备注
              </Typography.Text>
              <Input.TextArea
                rows={3}
                style={{ marginTop: 6 }}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="记录处理过程，便于复盘"
                maxLength={500}
                showCount
              />
              <Button size="small" style={{ marginTop: 8 }} loading={savingNote} onClick={() => void saveNote()}>
                保存备注
              </Button>
            </div>

            <Space>
              <Button type="primary" onClick={() => void toggleStatus(detail)}>
                {detail.resolutionStatus === "resolved" ? "改回待处理" : "标记为已解决"}
              </Button>
              {isManager && (
                <Button danger onClick={() => remove(detail)}>
                  删除记录
                </Button>
              )}
            </Space>
          </Space>
        )}
      </Drawer>
    </Space>
  );
}
