import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Empty,
  Popconfirm,
  Radio,
  Select,
  Space,
  Table,
  Tag,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { CloudUploadOutlined, ReloadOutlined } from "@ant-design/icons";
import { useAuth } from "@/features/auth/AuthContext";
import {
  api,
  type ImportKind,
  type ImportPreview,
  type ImportableFile,
  type QaImportPreview,
  type SimilarImportPreview,
} from "@/features/api/client";

const qaColumns: ColumnsType<QaImportPreview["sample"][number]> = [
  { title: "行号", dataIndex: "rowNo", width: 62 },
  {
    title: "QA 编号",
    dataIndex: "id",
    width: 152,
    render: (v: string, row) => (
      <Space size={4}>
        <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>
        {row.exists && <Tag color="warning">已存在</Tag>}
      </Space>
    ),
  },
  { title: "标准问题", dataIndex: "question", ellipsis: true },
  { title: "分类", dataIndex: "category", width: 96 },
  {
    title: "相似问法",
    dataIndex: "similarCount",
    width: 84,
    align: "right",
    render: (v: number) => (v > 0 ? v : <span style={{ color: "#BA7517" }}>0</span>),
  },
  { title: "答案字数", dataIndex: "answerLength", width: 84, align: "right" },
];

const similarColumns: ColumnsType<SimilarImportPreview["sample"][number]> = [
  { title: "行号", dataIndex: "rowNo", width: 62 },
  {
    title: "QA 编号",
    dataIndex: "id",
    width: 152,
    render: (v: string, row) =>
      row.qaExists ? (
        <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>
      ) : (
        <Space size={4}>
          <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>
          <Tag color="error">不存在</Tag>
        </Space>
      ),
  },
  { title: "标准问题", dataIndex: "question", ellipsis: true },
  { title: "已有问法", dataIndex: "existingCount", width: 88, align: "right" },
  {
    title: "将新增",
    dataIndex: "adding",
    render: (v: string[]) =>
      v.length === 0 ? (
        <span style={{ color: "#8b95a5" }}>—</span>
      ) : (
        <Space size={[4, 4]} wrap>
          {v.slice(0, 4).map((s) => (
            <Tag key={s} color="blue" style={{ marginInlineEnd: 0 }}>
              {s}
            </Tag>
          ))}
          {v.length > 4 && <span style={{ fontSize: 12, color: "#8b95a5" }}>+{v.length - 4}</span>}
        </Space>
      ),
  },
  {
    title: "重复",
    dataIndex: "duplicated",
    width: 70,
    align: "right",
    render: (v: string[]) => (v.length > 0 ? <span style={{ color: "#BA7517" }}>{v.length}</span> : "—"),
  },
];

export default function ImportPanel() {
  const { message } = App.useApp();
  const { agent } = useAuth();
  const canImport = agent?.role === "manager";

  const [kind, setKind] = useState<ImportKind>("qa");
  const [files, setFiles] = useState<ImportableFile[]>([]);
  const [filePath, setFilePath] = useState<string | undefined>();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [strategy, setStrategy] = useState<"insert-only" | "upsert">("insert-only");
  const [status, setStatus] = useState<"pending" | "draft" | "published">("pending");

  const loadFiles = useCallback(async () => {
    setLoadingFiles(true);
    try {
      const res = await api.listImportFiles();
      setFiles(res.items);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "读取文件列表失败");
    } finally {
      setLoadingFiles(false);
    }
  }, [message]);

  useEffect(() => {
    if (canImport) void loadFiles();
  }, [canImport, loadFiles]);

  const runPreview = async (sheet?: string) => {
    if (!filePath) {
      message.warning("请先选择文件");
      return;
    }
    setPreviewing(true);
    try {
      const res = await api.previewImport(filePath, sheet ?? preview?.sheetName, kind);
      setPreview(res);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "预览失败");
      setPreview(null);
    } finally {
      setPreviewing(false);
    }
  };

  const doCommit = async () => {
    if (!filePath || !preview) return;
    setCommitting(true);
    try {
      const res = await api.commitImport({
        filePath,
        sheetName: preview.sheetName,
        kind,
        strategy,
        status,
      });
      if (res.kind === "similar") {
        message.success(
          `合并完成：更新 ${res.updated} 条记录，新增 ${res.addedSimilar} 条问法${
            res.skippedMissing > 0 ? `，${res.skippedMissing} 条编号不存在已跳过` : ""
          }`,
        );
      } else {
        message.success(
          `导入完成：新增 ${res.inserted} 条，更新 ${res.updated} 条${
            res.skippedExisting > 0 ? `，跳过已存在 ${res.skippedExisting} 条` : ""
          }`,
        );
      }
      await runPreview(preview.sheetName);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "提交失败");
    } finally {
      setCommitting(false);
    }
  };

  if (!canImport) {
    return (
      <Card size="small" title="导入知识库">
        <div style={{ fontSize: 13, color: "#8b95a5" }}>导入会写入业务数据，仅管理人员可操作。</div>
      </Card>
    );
  }

  const isSimilar = preview?.kind === "similar";
  const commitCount = preview
    ? preview.kind === "similar"
      ? preview.matchedCount
      : preview.validRows
    : 0;

  return (
    <Card
      size="small"
      title="导入知识库"
      extra={
        <Button size="small" icon={<ReloadOutlined />} loading={loadingFiles} onClick={() => void loadFiles()}>
          重新扫描
        </Button>
      }
    >
      <div style={{ marginBottom: 12 }}>
        <Radio.Group
          value={kind}
          size="small"
          onChange={(e) => {
            setKind(e.target.value);
            setPreview(null);
          }}
        >
          <Radio.Button value="qa">QA 知识表</Radio.Button>
          <Radio.Button value="similar">相似问法补录</Radio.Button>
        </Radio.Group>
        <span style={{ fontSize: 12.5, color: "#8b95a5", marginLeft: 12 }}>
          {kind === "qa"
            ? "导入完整 QA：需要 QA编号、标准问题、标准答案三列"
            : "只补相似问法：按 QA编号 合并到已有记录，只追加、不覆盖、不改动答案"}
        </span>
      </div>

      <div style={{ fontSize: 12.5, color: "#5f6b7a", marginBottom: 12, lineHeight: 1.9 }}>
        读取 <code>data/input</code> 与 <code>data/output</code> 下的 xlsx / csv 文件。
        {kind === "similar" && "补录表用「相似问法1」「相似问法2」多列存放，列数不固定会自动识别。"}
      </div>

      <Space wrap size={12} style={{ marginBottom: 12 }}>
        <Select
          style={{ width: 360 }}
          placeholder="选择要导入的文件"
          loading={loadingFiles}
          value={filePath}
          onChange={(v) => {
            setFilePath(v);
            setPreview(null);
          }}
          options={files.map((f) => ({
            value: f.path,
            label: `${f.name}（${f.sizeKB} KB · ${f.dir}）`,
          }))}
          notFoundContent="data/input 或 data/output 下没有表格文件"
        />
        {preview && preview.sheetNames.length > 0 && (
          <Select
            style={{ width: 200 }}
            value={preview.sheetName}
            onChange={(v) => void runPreview(v)}
            options={preview.sheetNames.map((s) => ({ value: s, label: s }))}
          />
        )}
        <Button type="primary" icon={<CloudUploadOutlined />} loading={previewing} onClick={() => void runPreview()}>
          预览
        </Button>
      </Space>

      {!preview && (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选择文件后点「预览」，确认数据无误再提交" />
      )}

      {preview && (
        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          {preview.warnings.map((w) => (
            <Alert key={w} type="warning" showIcon message={w} style={{ fontSize: 12.5 }} />
          ))}

          {preview.kind === "qa" ? (
            <Descriptions size="small" column={4} bordered>
              <Descriptions.Item label="总行数">{preview.totalRows}</Descriptions.Item>
              <Descriptions.Item label="可导入">{preview.validRows}</Descriptions.Item>
              <Descriptions.Item label="新增">{preview.newCount}</Descriptions.Item>
              <Descriptions.Item label="已存在">{preview.updateCount}</Descriptions.Item>
            </Descriptions>
          ) : (
            <Descriptions size="small" column={4} bordered>
              <Descriptions.Item label="总行数">{preview.totalRows}</Descriptions.Item>
              <Descriptions.Item label="可合并">{preview.validRows}</Descriptions.Item>
              <Descriptions.Item label="新增问法">{preview.newSimilarCount}</Descriptions.Item>
              <Descriptions.Item label="编号不存在">{preview.missingCount}</Descriptions.Item>
            </Descriptions>
          )}

          {preview.kind === "qa" && (
            <>
              <div style={{ fontSize: 12.5, color: "#5f6b7a" }}>
                分类分布：
                {preview.categoryDistribution.map((c) => (
                  <Tag key={c.category} style={{ marginInlineStart: 6 }}>
                    {c.category} {c.count}
                  </Tag>
                ))}
              </div>
              {preview.categoryMapping.length > 0 && (
                <div style={{ fontSize: 12.5, color: "#8f5a00" }}>
                  分类归并：
                  {preview.categoryMapping.map((m) => (
                    <span key={m.from} style={{ marginInlineStart: 6 }}>
                      {m.from} → {m.to}（{m.count} 条）
                    </span>
                  ))}
                </div>
              )}
            </>
          )}

          {preview.skipped.length > 0 && (
            <Alert
              type="error"
              showIcon
              message={`${preview.skipped.length} 行被跳过`}
              description={
                <div style={{ fontSize: 12, maxHeight: 120, overflow: "auto" }}>
                  {preview.skipped.slice(0, 20).map((s) => (
                    <div key={`${s.rowNo}-${s.reason}`}>
                      第 {s.rowNo} 行：{s.reason}
                    </div>
                  ))}
                </div>
              }
            />
          )}

          {preview.kind === "qa" ? (
            <Table rowKey="rowNo" size="small" columns={qaColumns} dataSource={preview.sample} pagination={false} />
          ) : (
            <Table
              rowKey="rowNo"
              size="small"
              columns={similarColumns}
              dataSource={preview.sample}
              pagination={false}
            />
          )}

          <div
            style={{
              display: "flex",
              gap: 16,
              alignItems: "center",
              flexWrap: "wrap",
              paddingTop: 8,
              borderTop: "1px solid #eef0f3",
            }}
          >
            {!isSimilar && (
              <>
                <Space size={8}>
                  <span style={{ fontSize: 12.5, color: "#5f6b7a" }}>冲突策略</span>
                  <Radio.Group value={strategy} onChange={(e) => setStrategy(e.target.value)} size="small">
                    <Radio.Button value="insert-only">仅新增</Radio.Button>
                    <Radio.Button value="upsert">更新覆盖</Radio.Button>
                  </Radio.Group>
                </Space>
                <Space size={8}>
                  <span style={{ fontSize: 12.5, color: "#5f6b7a" }}>导入后状态</span>
                  <Select
                    size="small"
                    style={{ width: 150 }}
                    value={status}
                    onChange={setStatus}
                    options={[
                      { value: "pending", label: "待审核（推荐）" },
                      { value: "draft", label: "草稿" },
                      { value: "published", label: "直接发布" },
                    ]}
                  />
                </Space>
              </>
            )}
            {isSimilar && (
              <span style={{ fontSize: 12.5, color: "#5f6b7a" }}>
                合并策略：追加到已有问法，不覆盖、不改动答案与审核状态
              </span>
            )}

            <Popconfirm
              title={isSimilar ? "确认合并问法？" : "确认导入？"}
              description={
                <div style={{ fontSize: 12.5, maxWidth: 300 }}>
                  {isSimilar
                    ? `将为 ${commitCount} 条 QA 追加 ${(preview as SimilarImportPreview).newSimilarCount} 条相似问法，立即生效于检索。`
                    : `将写入 ${commitCount} 条记录，${
                        status === "published"
                          ? "并直接进入检索范围。"
                          : status === "pending"
                            ? "状态为待审核，审核通过后才可被检索。"
                            : "状态为草稿，不会进入检索。"
                      }`}
                </div>
              }
              okText={isSimilar ? "确认合并" : "确认导入"}
              cancelText="取消"
              onConfirm={() => void doCommit()}
              disabled={commitCount === 0}
            >
              <Button type="primary" loading={committing} disabled={commitCount === 0}>
                {isSimilar ? `合并 ${commitCount} 条记录的问法` : `确认导入 ${commitCount} 条`}
              </Button>
            </Popconfirm>
          </div>
        </Space>
      )}
    </Card>
  );
}
