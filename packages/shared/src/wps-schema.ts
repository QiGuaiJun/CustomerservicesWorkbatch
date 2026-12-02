/**
 * WPS 多维表格的建表定义（单一来源）。
 *
 * 用途：
 * 1. 生成 WPS 创建数据表 API 的请求体（一键建表）
 * 2. 生成 CSV 导出列（与 WPS 表头保持一致）
 * 3. 校验本地字段与 WPS 字段是否漂移
 *
 * 注意：字段类型名称以 WPS 开放平台《多维表格参数说明》为准。
 * 若调用建表接口返回类型错误，只需修改下面的 WPS_FIELD_TYPE 映射，不影响其他代码。
 */

export const WPS_FIELD_TYPE = {
  text: "MultiLineText",
  number: "Number",
  select: "SingleSelect",
  checkbox: "Checkbox",
} as const;

export type WpsFieldKind = keyof typeof WPS_FIELD_TYPE;

export interface WpsField {
  /** 本地字段名，用于同步时取值 */
  key: string;
  /** WPS 表头名称 */
  name: string;
  kind: WpsFieldKind;
  required?: boolean;
  /** 单选字段的可选值 */
  options?: string[];
  /** 字段说明，建表时写入描述，便于业务方理解 */
  desc?: string;
}

export interface WpsSheet {
  /** PRD 中的表编号 */
  code: string;
  name: string;
  /** 对应的本地表名，null 表示当前阶段无本地表（纯台账） */
  localTable: string | null;
  /** 业务唯一编号所在字段名 */
  bizKey: string;
  /** 写入方向 */
  direction: "export" | "wps-only";
  desc: string;
  fields: WpsField[];
}

const AUDIT_FIELDS: WpsField[] = [
  { key: "created_at", name: "创建时间", kind: "text", desc: "格式 YYYY-MM-DD HH:mm:ss" },
  { key: "updated_at", name: "更新时间", kind: "text", desc: "格式 YYYY-MM-DD HH:mm:ss" },
];

export const WPS_SHEETS: WpsSheet[] = [
  {
    code: "T01",
    name: "客服人员表",
    localTable: "agent",
    bizKey: "agent_id",
    direction: "export",
    desc: "客服账号、角色、状态。由工作台维护，导出到 WPS 供查阅。",
    fields: [
      { key: "agent_id", name: "客服编号", kind: "text", required: true, desc: "如 A001" },
      { key: "agent_name", name: "姓名", kind: "text", required: true },
      { key: "role", name: "角色", kind: "select", options: ["客服", "管理人员"] },
      { key: "status", name: "状态", kind: "select", options: ["启用", "停用"] },
      ...AUDIT_FIELDS,
    ],
  },
  {
    code: "T02",
    name: "咨询记录表",
    localTable: "consultation",
    bizKey: "consultation_no",
    direction: "export",
    desc: "每次客户咨询一条记录，不合并同一客户的多次咨询。",
    fields: [
      { key: "consultation_no", name: "咨询编号", kind: "text", required: true, desc: "ZX+日期+序号" },
      { key: "consultation_time", name: "咨询时间", kind: "text", required: true },
      { key: "channel", name: "渠道", kind: "select", options: ["企业微信", "普通微信", "电话"] },
      { key: "customer_label", name: "客户标识", kind: "text", desc: "脱敏名称，如 陈**" },
      { key: "customer_contact_masked", name: "联系方式（脱敏）", kind: "text", desc: "手机号中间四位掩码" },
      { key: "question_text", name: "客户问题", kind: "text", required: true },
      { key: "agent_id", name: "负责客服", kind: "text" },
      { key: "matched_qa_ids", name: "匹配QA编号", kind: "text", desc: "多个用逗号分隔" },
      { key: "adopted_answer", name: "采用答案", kind: "text" },
      { key: "resolution_status", name: "处理状态", kind: "select", options: ["待处理", "已解决"] },
      { key: "resolved_at", name: "解决时间", kind: "text" },
      { key: "resolution_note", name: "处理备注", kind: "text" },
      ...AUDIT_FIELDS,
    ],
  },
  {
    code: "T03",
    name: "QA 知识表",
    localTable: "qa",
    bizKey: "qa_no",
    direction: "export",
    desc: "标准问答。只有审核通过的知识才会被工作台检索。",
    fields: [
      { key: "qa_no", name: "QA编号", kind: "text", required: true },
      { key: "question", name: "标准问题", kind: "text", required: true },
      { key: "similar_questions", name: "相似问法", kind: "text", desc: "每条一行，逐条建立检索单元" },
      { key: "answer", name: "标准答案", kind: "text", required: true },
      { key: "category", name: "知识分类", kind: "select", options: ["产品服用", "医药安全", "物流", "售后", "产品信息", "会员"] },
      { key: "related_product_no", name: "关联产品编号", kind: "text" },
      { key: "related_product_id", name: "关联有赞商品ID", kind: "text" },
      { key: "reference", name: "参考资料", kind: "text", desc: "说明书、文献或文件名" },
      { key: "scope", name: "适用范围", kind: "text" },
      { key: "caution", name: "注意事项", kind: "text", desc: "回复限制与风险提示" },
      { key: "valid_until", name: "有效期", kind: "text", desc: "便于定期复核" },
      { key: "created_by", name: "创建人", kind: "text" },
      { key: "review_status", name: "审核状态", kind: "select", options: ["草稿", "待审核", "通过", "驳回", "停用"] },
      ...AUDIT_FIELDS,
    ],
  },
  {
    code: "T04",
    name: "QA 匹配记录表",
    localTable: "qa_match",
    bizKey: "match_id",
    direction: "export",
    desc: "AI 检索与客服采用的痕迹，是 QA 采用率和知识盲区分析的数据来源。",
    fields: [
      { key: "match_id", name: "记录编号", kind: "text", required: true },
      { key: "consultation_no", name: "咨询编号", kind: "text" },
      { key: "qa_no", name: "QA编号", kind: "text", required: true },
      { key: "query_text", name: "客户问题", kind: "text" },
      { key: "match_score", name: "匹配分数", kind: "number" },
      { key: "matched_on", name: "命中位置", kind: "select", options: ["标准问题", "相似问法", "答案正文"] },
      { key: "adopted", name: "是否采用", kind: "checkbox" },
      { key: "created_at", name: "记录时间", kind: "text" },
    ],
  },
  {
    code: "T05",
    name: "商品信息表",
    localTable: "product",
    bizKey: "youzan_product_id",
    direction: "export",
    desc: "有赞商品基础信息，来自导出文件或人工维护，工作台只读。",
    fields: [
      { key: "youzan_product_id", name: "有赞商品ID", kind: "text", required: true },
      { key: "product_name", name: "商品名称", kind: "text", required: true },
      { key: "product_category", name: "商品分类", kind: "text" },
      { key: "spec", name: "规格", kind: "text" },
      { key: "price", name: "价格", kind: "number" },
      { key: "product_status", name: "上下架状态", kind: "select", options: ["在售", "下架"] },
      { key: "product_url", name: "商品链接", kind: "text", desc: "取自有赞，不自行拼接" },
      { key: "updated_at", name: "更新时间", kind: "text" },
    ],
  },
  {
    code: "T06",
    name: "商品推荐记录表",
    localTable: "recommendation",
    bizKey: "recommendation_no",
    direction: "export",
    desc: "推荐与发送情况。已复制、已发送、已购买三个状态独立，不互相推断。",
    fields: [
      { key: "recommendation_no", name: "推荐编号", kind: "text", required: true },
      { key: "consultation_no", name: "关联咨询编号", kind: "text" },
      { key: "youzan_product_id", name: "有赞商品ID", kind: "text" },
      { key: "product_name_snapshot", name: "商品名称快照", kind: "text", desc: "推荐时的名称，后续商品改名不影响" },
      { key: "product_spec_snapshot", name: "规格快照", kind: "text" },
      { key: "price_snapshot", name: "价格快照", kind: "number" },
      { key: "product_url", name: "商品链接", kind: "text" },
      { key: "agent_id", name: "推荐客服", kind: "text" },
      { key: "recommend_time", name: "推荐时间", kind: "text" },
      { key: "sent_status", name: "是否已发送", kind: "select", options: ["未发送", "已发送"] },
      { key: "send_channel", name: "发送渠道", kind: "select", options: ["企业微信", "普通微信", "电话", "其他"] },
      { key: "recommend_script", name: "推荐话术", kind: "text" },
      { key: "recommend_result", name: "推荐结果", kind: "select", options: ["未反馈", "有兴趣", "已购买", "其他"] },
    ],
  },
  {
    code: "T07",
    name: "知识分类表",
    localTable: "category",
    bizKey: "category_code",
    direction: "export",
    desc: "产品、医药、售后等分类，QA 与资料共用。",
    fields: [
      { key: "category_code", name: "分类编号", kind: "text", required: true },
      { key: "category_name", name: "分类名称", kind: "text", required: true },
      { key: "parent_code", name: "上级分类", kind: "text", desc: "空表示一级分类" },
      { key: "description", name: "说明", kind: "text" },
      { key: "sort_order", name: "排序", kind: "number" },
    ],
  },
  {
    code: "T08",
    name: "知识审核记录表",
    localTable: "review_log",
    bizKey: "review_id",
    direction: "export",
    desc: "QA 与资料的审核痕迹，保留操作人与意见。",
    fields: [
      { key: "review_id", name: "审核记录编号", kind: "text", required: true },
      { key: "biz_type", name: "业务类型", kind: "select", options: ["QA", "产品资料", "医药资料"] },
      { key: "biz_no", name: "业务编号", kind: "text", required: true },
      { key: "action", name: "审核动作", kind: "select", options: ["提交", "通过", "驳回", "停用"] },
      { key: "reason", name: "审核意见", kind: "text", desc: "驳回时必填" },
      { key: "operator", name: "操作人", kind: "text" },
      { key: "created_at", name: "操作时间", kind: "text" },
    ],
  },
  {
    code: "T09",
    name: "产品知识资料表",
    localTable: null,
    bizKey: "product_no",
    direction: "wps-only",
    desc: "结构化产品资料，保留原始说明书内容，不只存 AI 总结。当前阶段由人工在 WPS 维护。",
    fields: [
      { key: "product_no", name: "产品编号", kind: "text", required: true },
      { key: "youzan_product_id", name: "有赞商品ID", kind: "text" },
      { key: "product_name", name: "产品名称", kind: "text", required: true },
      { key: "product_category", name: "产品分类", kind: "text" },
      { key: "ingredients", name: "成分信息", kind: "text" },
      { key: "specification", name: "规格", kind: "text" },
      { key: "instructions", name: "使用说明", kind: "text" },
      { key: "precautions", name: "注意事项", kind: "text" },
      { key: "contraindications", name: "禁忌", kind: "text", desc: "仅记录资料明确记载的内容" },
      { key: "source_file", name: "原始资料文件", kind: "text" },
      { key: "version", name: "资料版本", kind: "text" },
      { key: "review_status", name: "审核状态", kind: "select", options: ["待审核", "通过", "驳回", "停用"] },
      { key: "updated_at", name: "更新时间", kind: "text" },
    ],
  },
  {
    code: "T10",
    name: "医药知识资料表",
    localTable: null,
    bizKey: "doc_no",
    direction: "wps-only",
    desc: "医学书籍、文献、说明书等资料索引。资料性质与证据等级必须可见，不能与说明书同等看待。",
    fields: [
      { key: "doc_no", name: "资料编号", kind: "text", required: true },
      { key: "doc_name", name: "资料名称", kind: "text", required: true },
      {
        key: "doc_type",
        name: "资料类型",
        kind: "select",
        options: ["药品说明书", "专业文献", "医学书籍", "疾病知识", "培训材料", "科普资料"],
      },
      {
        key: "evidence_level",
        name: "证据等级",
        kind: "select",
        options: ["正式说明书", "专业文献", "一般科普"],
        desc: "检索结果必须展示，不同等级不可等同引用",
      },
      { key: "chapter", name: "章节", kind: "text" },
      { key: "page_no", name: "页码", kind: "text" },
      { key: "content", name: "原文片段", kind: "text" },
      { key: "source_file", name: "原始资料文件", kind: "text" },
      { key: "version", name: "资料版本", kind: "text" },
      { key: "review_status", name: "审核状态", kind: "select", options: ["待审核", "通过", "驳回", "停用"] },
      { key: "updated_at", name: "更新时间", kind: "text" },
    ],
  },
];

export interface CreateSheetPayload {
  name: string;
  fields: Array<{ name: string; type: string; data?: Record<string, unknown> }>;
}

export const WPS_SHEET_BY_CODE: Record<string, WpsSheet> = Object.fromEntries(
  WPS_SHEETS.map((s) => [s.code, s]),
);

/**
 * 生成 WPS「创建数据表」接口的请求体。
 * 单选字段的 data 结构如与官方《多维表格参数说明》不一致，只需改这里。
 */
export function buildCreateSheetPayload(sheet: WpsSheet): CreateSheetPayload {
  return {
    name: sheet.name,
    fields: sheet.fields.map((field) => {
      const item: { name: string; type: string; data?: Record<string, unknown> } = {
        name: field.name,
        type: WPS_FIELD_TYPE[field.kind],
      };
      if (field.kind === "select" && field.options?.length) {
        item.data = { options: field.options.map((name) => ({ name })) };
      }
      return item;
    }),
  };
}

/** 建表计划概览，用于界面展示与自检 */
export function wpsPlanSummary(): Array<{ code: string; name: string; fields: number; direction: string }> {
  return WPS_SHEETS.map((s) => ({
    code: s.code,
    name: s.name,
    fields: s.fields.length,
    direction: s.direction === "export" ? "工作台导出" : "WPS 维护",
  }));
}


