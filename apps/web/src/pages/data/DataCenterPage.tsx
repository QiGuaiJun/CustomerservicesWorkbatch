import { useCallback, useEffect, useState } from "react";
import { Alert, App, Button, Card, Col, Descriptions, Row, Space, Statistic, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { CloudDownloadOutlined, DownloadOutlined, ReloadOutlined, SaveOutlined } from "@ant-design/icons";
import { api, type BackupInfo, type ExchangeStatus, type ExportResult } from "@/features/api/client";
import ImportPanel from "@/components/ImportPanel";

const TABLE_META: Record<string, { code: string; name: string }> = {
  qa: { code: "T03", name: "QA 知识表" },
  consultation: { code: "T02", name: "咨询记录表" },
  qa_match: { code: "T04", name: "QA 匹配记录表" },
};

interface PendingRow {
  key: string;
  code: string;
  name: string;
  count: number;
}

const pendingColumns: ColumnsType<PendingRow> = [
  { title: "表编号", dataIndex: "code", width: 90 },
  { title: "表名称", dataIndex: "name" },
  {
    title: "待导出记录",
    dataIndex: "count",
    width: 130,
    align: "right",
    render: (v: number) => (v > 0 ? <Tag color="processing">{v}</Tag> : <span style={{ color: "#8b95a5" }}>0</span>),
  },
];

const fileColumns: ColumnsType<ExportResult["files"][number]> = [
  { title: "文件", dataIndex: "name", render: (v: string) => <span style={{ fontFamily: "monospace" }}>{v}</span> },
  { title: "对应表", dataIndex: "table", render: (v: string) => `${TABLE_META[v]?.code ?? ""} ${TABLE_META[v]?.name ?? v}` },
  { title: "行数", dataIndex: "rows", width: 90, align: "right" },
  { title: "列数", dataIndex: "columns", width: 90, align: "right" },
];

export default function DataCenterPage() {
  const { message } = App.useApp();
  const [status, setStatus] = useState<ExchangeStatus | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [downloadingQa, setDownloadingQa] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [st, bk] = await Promise.all([api.exchangeStatus(), api.listBackups()]);
      setStatus(st);
      setBackups(bk.items);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载导出状态失败");
    } finally {
      setLoading(false);
    }
  }, [message]);

  const doBackup = async () => {
    setBackingUp(true);
    try {
      const info = await api.createBackup();
      message.success(`已生成备份 ${info.name}（${info.sizeKB} KB）`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "备份失败");
    } finally {
      setBackingUp(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const downloadQaCsv = async () => {
    setDownloadingQa(true);
    try {
      const resp = await fetch("/api/qa/export", { credentials: "include" });
      if (!resp.ok) throw new Error(`下载失败 (${resp.status})`);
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
      message.success(`已下载 ${filename}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "下载 QA 失败");
    } finally {
      setDownloadingQa(false);
    }
  };

  const doExport = async () => {
    setExporting(true);
    try {
      const data = await api.exportSnapshot();
      setResult(data);
      message.success(`已生成导出包 ${data.packageId}，共 ${data.totalRows} 行`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "导出失败");
    } finally {
      setExporting(false);
    }
  };

  const pendingRows: PendingRow[] = (status?.pendingGroups ?? []).map((g) => ({
    key: g.table,
    code: TABLE_META[g.table]?.code ?? "—",
    name: TABLE_META[g.table]?.name ?? g.table,
    count: g.count,
  }));

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Alert
        type="info"
        showIcon
        message="数据流向：工作台 → 导出包 → WPS 多维表格（单向）"
        description="WPS 侧仅作查阅与留档，在其上修改不会回流到工作台。导出为全量快照，含 UTF-8 BOM，可直接导入 WPS。"
      />

      <Row gutter={16}>
        <Col span={8}>
          <Card size="small">
            <Statistic
              title="待导出记录"
              value={status?.pendingTotal ?? 0}
              valueStyle={{ fontSize: 24, color: (status?.pendingTotal ?? 0) > 0 ? "#185FA5" : "#1f2329" }}
              suffix="条"
            />
            <div style={{ fontSize: 11, color: "#8b95a5", marginTop: 4 }}>自上次导出以来有变更的记录</div>
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small">
            <Statistic
              title="上次导出时间"
              value={status?.lastExportAt ?? "尚未导出"}
              valueStyle={{ fontSize: 18 }}
            />
            <div style={{ fontSize: 11, color: "#8b95a5", marginTop: 4 }}>导出后待导出数清零</div>
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small">
            <Statistic title="导出目录" value="data/exchange/out/" valueStyle={{ fontSize: 18 }} />
            <div style={{ fontSize: 11, color: "#8b95a5", marginTop: 4 }}>按包 ID 分子目录存放</div>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="待导出明细"
        extra={
          <Space>
            <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
            <Button size="small" icon={<DownloadOutlined />} loading={downloadingQa} onClick={() => void downloadQaCsv()}>
              直接下载 QA 表格
            </Button>
            <Button
              type="primary"
              size="small"
              icon={<CloudDownloadOutlined />}
              loading={exporting}
              onClick={() => void doExport()}
            >
              生成导出包
            </Button>
          </Space>
        }
        styles={{ body: { padding: 0 } }}
      >
        <Table
          rowKey="key"
          size="small"
          columns={pendingColumns}
          dataSource={pendingRows}
          pagination={false}
          locale={{
            emptyText: (
              <div style={{ padding: "28px 0", color: "#8b95a5", fontSize: 13 }}>
                当前没有待导出的变更
                <div style={{ marginTop: 6, fontSize: 12 }}>
                  仍可点击「生成导出包」输出全量快照，用于首次在 WPS 侧建表
                </div>
              </div>
            ),
          }}
        />
      </Card>

      {result && (
        <Card size="small" title={`最近一次导出 · ${result.packageId}`} styles={{ body: { paddingTop: 12 } }}>
          <Descriptions column={2} size="small" style={{ marginBottom: 12 }}>
            <Descriptions.Item label="生成时间">{result.generatedAt}</Descriptions.Item>
            <Descriptions.Item label="总行数">{result.totalRows}</Descriptions.Item>
            <Descriptions.Item label="导出前待导出数">{result.pendingBefore}</Descriptions.Item>
            <Descriptions.Item label="目录">
              <Typography.Text copyable={{ text: result.dir }} style={{ fontFamily: "monospace", fontSize: 12 }}>
                {result.dir}
              </Typography.Text>
            </Descriptions.Item>
          </Descriptions>
          <Table
            rowKey="name"
            size="small"
            columns={[
              ...fileColumns,
              {
                title: "操作",
                width: 96,
                render: (_: unknown, row: ExportResult["files"][number]) => (
                  <Button
                    size="small"
                    type="link"
                    icon={<DownloadOutlined />}
                    style={{ padding: 0 }}
                    href={`/api/exchange/download/${encodeURIComponent(result.packageId)}/${encodeURIComponent(row.name)}`}
                  >
                    下载
                  </Button>
                ),
              },
            ]}
            dataSource={result.files}
            pagination={false}
          />
        </Card>
      )}

      <ImportPanel />

      <Card
        size="small"
        title="本地备份"
        extra={
          <Button
            size="small"
            type="primary"
            icon={<SaveOutlined />}
            loading={backingUp}
            onClick={() => void doBackup()}
          >
            立即备份
          </Button>
        }
        styles={{ body: { padding: 0 } }}
      >
        <div style={{ padding: "12px 16px", borderBottom: "1px solid #eef0f3", fontSize: 12.5, color: "#5f6b7a", lineHeight: 1.9 }}>
          使用 <code>VACUUM INTO</code> 生成整库一致性快照，<b>不需要停服务</b>，也不会漏掉 WAL 中尚未合并的写入。保留最近 7 份。
          <br />
          <span style={{ color: "#8f5a00" }}>备份与数据库在同一块硬盘上，无法抵御整机故障，请定期把该目录复制到移动硬盘或网盘。</span>
        </div>
        <Table
          rowKey="name"
          size="small"
          columns={[
            {
              title: "备份文件",
              dataIndex: "name",
              render: (v: string) => <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>,
            },
            { title: "大小", dataIndex: "sizeKB", width: 100, align: "right", render: (v: number) => `${v} KB` },
            { title: "生成时间", dataIndex: "createdAt", width: 170 },
          ]}
          dataSource={backups}
          pagination={false}
          locale={{
            emptyText: (
              <div style={{ padding: "20px 0", color: "#8b95a5", fontSize: 13 }}>
                还没有备份。建议每天结束前点一次，或做一个定时任务
              </div>
            ),
          }}
        />
      </Card>

      <Card size="small" title="上传到 WPS 的步骤">
        <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 2, color: "#3d4653" }}>
          <li>点击「生成导出包」，在工作台所在电脑的 <code>data/exchange/out/</code> 下找到以包 ID 命名的目录。</li>
          <li>在 WPS 多维表格中打开对应表，使用「导入 / 追加数据」选择同名 CSV 文件。</li>
          <li>字段列名为中文，与 WPS 表头一致；导入时按列名匹配，不要按列序。</li>
          <li>导入完成后无需在工作台做任何操作，下次导出会自动只标记新变更。</li>
        </ol>
        <div style={{ fontSize: 12, color: "#8b95a5", marginTop: 8 }}>
          当前只导出 T02 咨询记录、T03 QA 知识、T04 QA 匹配记录三张表；其余表由 WPS 侧维护，本阶段不参与导出。
        </div>
      </Card>
    </Space>
  );
}
