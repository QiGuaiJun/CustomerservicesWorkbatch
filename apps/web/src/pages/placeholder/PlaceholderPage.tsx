import { Card, Empty, Tag } from "antd";

interface Props {
  title: string;
  milestone: string;
  desc: string;
}

export default function PlaceholderPage({ title, milestone, desc }: Props) {
  return (
    <Card size="small">
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={
          <div style={{ maxWidth: 460, margin: "0 auto", lineHeight: 1.8 }}>
            <div style={{ fontSize: 14, color: "#1f2329", marginBottom: 6 }}>
              {title}
              <Tag color="blue" style={{ marginLeft: 8 }}>
                {milestone} 交付
              </Tag>
            </div>
            <div style={{ fontSize: 13, color: "#5f6b7a" }}>{desc}</div>
          </div>
        }
      />
    </Card>
  );
}
