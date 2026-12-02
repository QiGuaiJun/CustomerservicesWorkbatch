import { Alert, App, Button, Card, Space, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { CopyOutlined, DownloadOutlined } from "@ant-design/icons";
import {
  WPS_SHEETS,
  buildCreateSheetPayload,
  wpsPlanSummary,
  type WpsField,
  type WpsSheet,
} from "@csw/shared";
import ModelSettings from "@/components/ModelSettings";
import IndexPanel from "@/components/IndexPanel";

const KIND_LABEL: Record<WpsField["kind"], string> = {
  text: "文本",
  number: "数字",
  select: "单选",
  checkbox: "勾选",
};

const plan = wpsPlanSummary();

const fieldColumns: ColumnsType<WpsField> = [
  { title: "WPS 字段名", dataIndex: "name", width: 150 },
  {
    title: "本地字段",
    dataIndex: "key",
    width: 190,
    render: (v: string) => <span style={{ fontFamily: "monospace", fontSize: 12, color: "#5f6b7a" }}>{v}</span>,
  },
  { title: "类型", dataIndex: "kind", width: 80, render: (v: WpsField["kind"]) => KIND_LABEL[v] },
  {
    title: "必填",
    dataIndex: "required",
    width: 70,
    render: (v: boolean | undefined) => (v ? <Tag color="blue">必填</Tag> : <span style={{ color: "#b6bdc7" }}>—</span>),
  },
  {
    title: "说明",
    dataIndex: "desc",
    render: (v: string | undefined, row) =>
      row.options?.length ? (
        <span style={{ fontSize: 12, color: "#5f6b7a" }}>
          可选值：{row.options.join(" / ")}
          {v ? `；${v}` : ""}
        </span>
      ) : (
        <span style={{ fontSize: 12, color: "#5f6b7a" }}>{v ?? ""}</span>
      ),
  },
];

const columns: ColumnsType<WpsSheet> = [
  { title: "表编号", dataIndex: "code", width: 80 },
  { title: "表名称", dataIndex: "name", width: 160 },
  {
    title: "字段数",
    dataIndex: "code",
    width: 80,
    align: "right",
    render: (_: string, row) => row.fields.length,
  },
  {
    title: "写入方向",
    dataIndex: "direction",
    width: 120,
    render: (v: WpsSheet["direction"]) =>
      v === "export" ? <Tag color="processing">工作台导出</Tag> : <Tag>WPS 维护</Tag>,
  },
  {
    title: "业务主键",
    dataIndex: "bizKey",
    width: 150,
    render: (v: string) => <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>,
  },
  { title: "用途", dataIndex: "desc", render: (v: string) => <span style={{ fontSize: 12.5 }}>{v}</span> },
];

export default function SettingsPage() {
  const { message } = App.useApp();

  const buildAll = () => ({
    schemaVersion: 1,
    generatedAt: new Date().toLocaleString("zh-CN"),
    sheets: WPS_SHEETS.map(buildCreateSheetPayload),
  });

  const download = () => {
    const blob = new Blob([JSON.stringify(buildAll(), null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "wps-create-sheets.json";
    link.click();
    URL.revokeObjectURL(url);
    message.success("已导出建表请求体");
  };

  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(buildAll(), null, 2));
      message.success("建表请求体已复制，可在拿到权限后直接用 curl / Postman 调用");
    } catch {
      message.warning("浏览器阻止了剪贴板访问");
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <ModelSettings />

      <IndexPanel />

      <Alert
        type="info"
        showIcon
        message="WPS 自动写入已暂缓，当前以本地 SQLite 与本地备份为准"
        description={
          <div style={{ fontSize: 13, lineHeight: 1.9 }}>
            <div>
              业务方确认 WPS 仅作备份用途，且开放平台 API 有硬性门槛：<b>需企业认证开发者账号</b>、WPS 365
              <b>商业高级版及以上</b>（权限 <code>kso.dbsheet.readwrite</code>）、以及应用需成为目标文件协作者。当前条件不满足，因此不实现自动写入。
            </div>
            <div style={{ marginTop: 6 }}>
              数据安全改由「数据中心 → 本地备份」承担（<code>VACUUM INTO</code> 整库快照，保留 7 份）。下表的 10 张表定义与建表 JSON 保留备用，将来具备条件时可直接使用。
            </div>
          </div>
        }
      />

      <Card
        size="small"
        title={`WPS 建表计划（${plan.length} 张表，${WPS_SHEETS.reduce((s, x) => s + x.fields.length, 0)} 个字段）`}
        extra={
          <Space>
            <Button size="small" icon={<CopyOutlined />} onClick={() => void copyAll()}>
              复制请求体
            </Button>
            <Button size="small" type="primary" icon={<DownloadOutlined />} onClick={download}>
              导出建表 JSON
            </Button>
          </Space>
        }
        styles={{ body: { padding: 0 } }}
      >
        <Table
          rowKey="code"
          size="small"
          columns={columns}
          dataSource={WPS_SHEETS}
          pagination={false}
          expandable={{
            expandedRowRender: (row) => (
              <Table
                rowKey="key"
                size="small"
                columns={fieldColumns}
                dataSource={row.fields}
                pagination={false}
                style={{ margin: "4px 0 8px" }}
              />
            ),
            rowExpandable: (row) => row.fields.length > 0,
          }}
        />
      </Card>

      <Card size="small" title="一键建表如何使用">
        <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 2, color: "#3d4653" }}>
          <li>在 WPS 开放平台创建应用，记下 AppKey / AppSecret，并开启「接口签名」（KSO-1）。</li>
          <li>把应用添加为目标多维表格文件的协作者，授权多维表格读写。</li>
          <li>从上表导出建表 JSON，包含 10 张表的完整字段定义，字段名与本地模型一一对应。</li>
          <li>
            对每张表调用 <code>POST /v7/coop/dbsheet/{"{file_id}"}/sheets/create</code>，请求头带{" "}
            <code>X-Kso-Date</code> 与 <code>X-Kso-Authorization</code>（KSO-1 签名）。
          </li>
          <li>建表成功后，把这些表编号与 sheet_id 回填到工作台配置，自动同步就能按业务编号 upsert。</li>
        </ol>
        <Typography.Paragraph style={{ fontSize: 12, color: "#8b95a5", marginTop: 10, marginBottom: 0 }}>
          说明：T09 产品资料、T10 医药资料两张表当前由业务方在 WPS 侧维护，工作台只读，不参与自动写入。
        </Typography.Paragraph>
      </Card>
    </Space>
  );
}
