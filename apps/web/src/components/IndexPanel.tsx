import { useCallback, useEffect, useState } from "react";
import { Alert, App, Button, Card, Descriptions, Space, Tag } from "antd";
import { SyncOutlined } from "@ant-design/icons";
import { useAuth } from "@/features/auth/AuthContext";
import { api, type VectorIndexStatus } from "@/features/api/client";

export default function IndexPanel() {
  const { message } = App.useApp();
  const { agent } = useAuth();
  const canManage = agent?.role === "manager";

  const [status, setStatus] = useState<VectorIndexStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [building, setBuilding] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await api.indexStatus());
    } catch (err) {
      message.error(err instanceof Error ? err.message : "读取索引状态失败");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void load();
  }, [load]);

  const rebuild = async () => {
    setBuilding(true);
    try {
      const res = await api.rebuildIndex();
      setStatus(res.status);
      message.success(
        `索引重建完成：${res.qaCount} 条 QA / ${res.chunkCount} 个向量块，耗时 ${(res.durationMs / 1000).toFixed(1)} 秒`,
      );
    } catch (err) {
      message.error(err instanceof Error ? err.message : "重建失败");
    } finally {
      setBuilding(false);
    }
  };

  return (
    <Card
      size="small"
      title="语义检索索引"
      extra={
        canManage && (
          <Button size="small" type="primary" icon={<SyncOutlined />} loading={building} onClick={() => void rebuild()}>
            重建索引
          </Button>
        )
      }
    >
      <div style={{ fontSize: 12.5, color: "#5f6b7a", marginBottom: 12, lineHeight: 1.9 }}>
        索引把每条 QA 的「标准问题」和「每条相似问法」各转成一个向量，检索时取最高分。
        QA 新增、审核、停用或补录问法后，<b>需要重建索引</b>才会生效于语义检索。
      </div>

      {status?.stale && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message={`索引已过期：索引含 ${status.qaCount} 条，当前已发布 ${status.publishedCount} 条，请重建`}
        />
      )}

      {!status?.ready ? (
        <Alert
          type="info"
          showIcon
          message="尚未建立向量索引"
          description="当前检索使用关键词匹配。配置 purpose=embed 的向量模型后点「重建索引」即可启用语义检索。"
        />
      ) : (
        <Descriptions size="small" column={4}>
          <Descriptions.Item label="向量模型">
            <Tag color="blue">{status.model}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="向量块">{status.chunks}</Descriptions.Item>
          <Descriptions.Item label="覆盖 QA">{status.qaCount}</Descriptions.Item>
          <Descriptions.Item label="维度">{status.dim}</Descriptions.Item>
          <Descriptions.Item label="更新时间" span={2}>
            {status.updatedAt ?? "—"}
          </Descriptions.Item>
          <Descriptions.Item label="状态" span={2}>
            {status.stale ? <Tag color="warning">待重建</Tag> : <Tag color="success">已同步</Tag>}
          </Descriptions.Item>
        </Descriptions>
      )}

      <Space style={{ marginTop: 8 }}>
        <Button size="small" onClick={() => void load()} loading={loading}>
          刷新状态
        </Button>
      </Space>
    </Card>
  );
}
