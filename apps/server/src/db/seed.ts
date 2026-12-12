import { nowText } from "@csw/shared";
import { hashPassword } from "../infra/password";
import { chunkDocumentText } from "../infra/parse/doc-parser";
import { db, dbPath } from "./client";
import { migrate } from "./migrate";

migrate();

const INITIAL_PASSWORD = "Csw@2026";

/** 旧库升级后 agent 没有密码，这里补齐；新库由下面的 insert 直接写入 */
function ensurePasswords(): void {
  const rows = db
    .prepare("SELECT id FROM agent WHERE password_hash IS NULL OR password_hash = ''")
    .all() as unknown as Array<{ id: string }>;
  if (rows.length === 0) return;
  const hash = hashPassword(INITIAL_PASSWORD);
  const update = db.prepare("UPDATE agent SET password_hash = ? WHERE id = ?");
  for (const row of rows) update.run(hash, row.id);
  console.log(`[seed] 已为 ${rows.length} 个账号设置初始密码`);
}

const force = process.argv.includes("--force");
const existing = (db.prepare("SELECT COUNT(*) AS c FROM qa").get() as { c: number }).c;

interface SeedProduct {
  id: string;
  name: string;
  category: string;
  spec: string;
  price: number;
  status: "on_sale" | "off_sale";
  url: string;
  highlights: string;
}

const seedProducts: SeedProduct[] = [
  {
    id: "YZ-10001",
    name: "柠檬酸钙维生素D3咀嚼片",
    category: "钙铁锌营养",
    spec: "60片/瓶（约30天量）",
    price: 98,
    status: "on_sale",
    url: "https://shop.example.youzan.com/v2/goods/yz10001",
    highlights: "有机柠檬酸钙温和不刺激肠胃，搭配维生素D3促进吸收，随餐或餐后服用更佳",
  },
  {
    id: "YZ-10002",
    name: "复合维生素矿物质片（成人型）",
    category: "综合营养",
    spec: "90片/瓶",
    price: 128,
    status: "on_sale",
    url: "https://shop.example.youzan.com/v2/goods/yz10002",
    highlights: "日常膳食营养补充，每日1片，覆盖多种B族与基础矿物质",
  },
  {
    id: "YZ-10003",
    name: "高活性益生菌固体饮料",
    category: "肠胃调理",
    spec: "2g×30袋/盒",
    price: 158,
    status: "on_sale",
    url: "https://shop.example.youzan.com/v2/goods/yz10003",
    highlights: "独立小袋包装便携防潮，温水（不超过40℃）冲服或直接入口",
  },
  {
    id: "YZ-10004",
    name: "叶黄素酯蓝莓咀嚼片",
    category: "护眼营养",
    spec: "60片/瓶",
    price: 89,
    status: "on_sale",
    url: "https://shop.example.youzan.com/v2/goods/yz10004",
    highlights: "蓝莓果味易咀嚼，适合长期看屏幕的上班族与学生日常营养补充",
  },
  {
    id: "YZ-10005",
    name: "鱼油软胶囊（旧包装）",
    category: "心脑营养",
    spec: "60粒/瓶",
    price: 168,
    status: "off_sale",
    url: "https://shop.example.youzan.com/v2/goods/yz10005",
    highlights: "已升级新包装，本旧版规格已下架",
  },
];

function ensureSampleProducts(): void {
  const existingProducts = (db.prepare("SELECT COUNT(*) AS c FROM product").get() as { c: number }).c;
  if (existingProducts > 0 && !force) return;
  const nowTs = nowText();
  const insertProduct = db.prepare(
    `INSERT OR REPLACE INTO product
      (youzan_product_id, product_name, product_category, spec, price, product_status, product_url, image_url, highlights, created_at, updated_at, sync_state)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'exported')`,
  );
  for (const p of seedProducts) {
    insertProduct.run(p.id, p.name, p.category, p.spec, p.price, p.status, p.url, p.highlights, nowTs, nowTs);
  }
  // 将钙片相关示例 QA 绑定到示例钙片商品，方便演示问答页右侧关联商品
  db.prepare("UPDATE qa SET related_product_id = 'YZ-10001' WHERE id = 'QA20261120-0001' AND (related_product_id IS NULL OR related_product_id = '')").run();
  console.log(`[seed] 已写入示例商品 ${seedProducts.length} 条`);
}

function ensureSampleKnowledge(): void {
  const existingP = (db.prepare("SELECT COUNT(*) AS c FROM product_doc").get() as { c: number }).c;
  const existingM = (db.prepare("SELECT COUNT(*) AS c FROM medical_doc").get() as { c: number }).c;
  if (existingP > 0 && existingM > 0 && !force) return;

  const nowTs = nowText();

  if (existingP === 0 || force) {
    const pDocs = [
      {
        no: "PJ20261201-0001",
        yzId: "YZ-10001",
        name: "柠檬酸钙维生素D3咀嚼片",
        cat: "钙铁锌营养",
        ingredients: "每片含柠檬酸钙（以钙计）300mg、维生素D3 5μg（200IU）。",
        spec: "60片/瓶，1.2g/片",
        instructions: "成人每日1~2片，随餐或餐后咀嚼服用，避免与高草酸食物大量同食。",
        precautions: "本品不能代替药物；不宜超过推荐量或与同类营养素补充剂同时食用。",
        contraindications: "高钙血症、高尿酸血症伴肾结石史人群禁用。",
        version: "v2.1",
      },
      {
        no: "PJ20261201-0002",
        yzId: "YZ-10003",
        name: "高活性益生菌固体饮料",
        cat: "肠胃调理",
        ingredients: "动物双歧杆菌乳亚种、鼠李糖乳酪杆菌、低聚果糖。",
        spec: "2g×30袋/盒",
        instructions: "每日1~2袋，建议使用不超过40℃的温开水冲服或直接入口。",
        precautions: "切勿用沸水冲泡以免菌株失活；如正在服用抗生素，建议间隔2小时以上。",
        contraindications: "免疫功能严重低下人群或重症胰腺炎患者请在医师指导下使用。",
        version: "v1.0",
      },
    ];
    const insP = db.prepare(
      `INSERT OR REPLACE INTO product_doc
        (product_no, youzan_product_id, product_name, product_category, ingredients, specification,
         instructions, precautions, contraindications, source_file, source_text, version, review_status,
         created_at, updated_at, sync_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '', ?, 'published', ?, ?, 'exported')`,
    );
    const insChunk = db.prepare(
      `INSERT INTO doc_chunk (doc_no, doc_kind, chunk_index, section_path, page_no, content, doc_name, doc_type, evidence_level, version)
       VALUES (?, 'product', ?, ?, ?, ?, ?, '产品资料', NULL, ?)`,
    );
    for (const p of pDocs) {
      insP.run(p.no, p.yzId, p.name, p.cat, p.ingredients, p.spec, p.instructions, p.precautions, p.contraindications, p.version, nowTs, nowTs);
      db.prepare("DELETE FROM doc_chunk WHERE doc_no = ? AND doc_kind = 'product'").run(p.no);
      const body = `【成分信息】\n${p.ingredients}\n\n【使用说明】\n${p.instructions}\n\n【注意事项】\n${p.precautions}\n\n【禁忌】\n${p.contraindications}`;
      for (const ch of chunkDocumentText(body)) {
        insChunk.run(p.no, ch.chunkIndex, ch.sectionPath, ch.pageNo, ch.content, p.name, p.version);
      }
    }
  }

  if (existingM === 0 || force) {
    const mDocs = [
      {
        no: "WD20261201-0001",
        name: "柠檬酸钙维生素D3片官方说明书（2026修订版）",
        type: "药品说明书",
        level: "高（官方说明书/临床指南）",
        version: "v2.1",
        text: [
          "【适应症与功能】用于妊娠和哺乳期妇女、更年期妇女、老年人、儿童等的钙补充剂，并帮助防治骨质疏松症。",
          "【用法用量】口服或咀嚼。成人一次1片，一日1~2次，随餐或餐后服用吸收更佳。\f",
          "【禁忌】高钙血症、高尿酸血症、含钙肾结石或有肾结石病史者禁用。",
          "【注意事项】1. 心肾功能不全者慎用。2. 如服用过量或出现严重不良反应，应立即就医。3. 与洋地黄类药物或噻嗪类利尿药合用时需遵医嘱监测血钙。",
          "【药物相互作用】本品不宜与铁剂、四环素类抗生素同时服用，建议间隔2小时以上。",
        ].join("\n"),
      },
      {
        no: "WD20261201-0002",
        name: "中国居民膳食营养素参考摄入量：钙与维生素D篇",
        type: "专业文献",
        level: "中（专业文献/教材）",
        version: "2023版",
        text: [
          "# 一、成人与孕期钙推荐摄入量",
          "一般成年人每日推荐钙摄入量（RNI）为800mg，50岁及以上中老年人群及孕中晚期、乳母为1000mg，可耐受最高摄入量（UL）为2000mg。\f",
          "# 二、维生素D协同吸收机制",
          "维生素D3可促进小肠黏膜钙结合蛋白合成，提高钙离子吸收率。日常日照不足人群可结合血清25(OH)D水平在医师指导下补充。",
        ].join("\n"),
      },
      {
        no: "WD20261201-0003",
        name: "常见慢性病用药与营养补充剂相互作用速查手册",
        type: "医学书籍",
        level: "中（专业文献/教材）",
        version: "第3版",
        text: [
          "第一章 降压药与矿物质补充",
          "钙通道阻滞剂（如氨氯地平、硝苯地平）一般可与常规剂量膳食钙同服，但大剂量补钙可能影响部分降压方案评估，建议告知主治医师并监测血压。\f",
          "第二章 益生菌与抗生素间隔原则",
          "活菌制剂与口服广谱抗生素同服可能导致益生菌失活，临床通常建议错开2小时以上服用。",
        ].join("\n"),
      },
      {
        no: "WD20261201-0004",
        name: "孕产期营养补充常见问题科普指南",
        type: "科普资料",
        level: "低（科普/培训材料）",
        version: "v1.2",
        text: [
          "【科普提示】本资料仅供健康知识参考，不能替代产检医生面诊意见。",
          "【孕期补钙常见疑问】孕早期如饮食均衡通常无需额外大剂量补钙；孕中晚期胎儿骨骼发育加快，可在产检医生评估后选择温和易吸收的钙剂，并注意观察是否出现便秘等不适。",
        ].join("\n"),
      },
    ];
    const insM = db.prepare(
      `INSERT OR REPLACE INTO medical_doc
        (doc_no, doc_name, doc_type, evidence_level, version, source_file, raw_text, has_text_layer,
         review_status, chunk_count, created_at, updated_at, sync_state)
       VALUES (?, ?, ?, ?, ?, NULL, ?, 1, 'published', ?, ?, ?, 'exported')`,
    );
    const insChunk = db.prepare(
      `INSERT INTO doc_chunk (doc_no, doc_kind, chunk_index, section_path, page_no, content, doc_name, doc_type, evidence_level, version)
       VALUES (?, 'medical', ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const m of mDocs) {
      const chunks = chunkDocumentText(m.text);
      insM.run(m.no, m.name, m.type, m.level, m.version, m.text, chunks.length, nowTs, nowTs);
      db.prepare("DELETE FROM doc_chunk WHERE doc_no = ? AND doc_kind = 'medical'").run(m.no);
      for (const ch of chunks) {
        insChunk.run(m.no, ch.chunkIndex, ch.sectionPath, ch.pageNo, ch.content, m.name, m.type, m.level, m.version);
      }
    }
  }
  console.log("[seed] 已写入产品资料与医药图书馆示例馆藏");
}

if (existing > 0 && !force) {
  ensurePasswords();
  ensureSampleProducts();
  ensureSampleKnowledge();
  console.log(`[seed] qa 表已有 ${existing} 条数据，跳过。如需重置：npm run seed -w @csw/server -- --force`);
  console.log(`[seed] 初始账号 A000（管理人员）/ A001~A003（客服），初始密码 ${INITIAL_PASSWORD}`);
  process.exit(0);
}

if (force) {
  db.exec(
    "DELETE FROM qa; DELETE FROM consultation; DELETE FROM qa_match; DELETE FROM review_log; DELETE FROM outbox; DELETE FROM sequence; DELETE FROM agent; DELETE FROM product; DELETE FROM recommendation;",
  );
  console.log("[seed] 已清空既有数据");
}

const now = nowText();

const agents: Array<[string, string, string]> = [
  ["A000", "王管理", "manager"],
  ["A001", "小李", "agent"],
  ["A002", "小王", "agent"],
  ["A003", "小张", "agent"],
];

// username 与工号同值：v10 迁移补列后人员管理接口按该列查询，插入时不写会留 NULL
const insertAgent = db.prepare(
  "INSERT INTO agent (id, username, name, role, status, password_hash, created_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
);
const initialHash = hashPassword(INITIAL_PASSWORD);
for (const [id, name, role] of agents) insertAgent.run(id, id, name, role, initialHash, now);

interface SeedQa {
  id: string;
  question: string;
  similar: string[];
  answer: string;
  category: string;
  status: "draft" | "pending" | "published";
  caution: string | null;
  medical: 0 | 1;
  used: number;
  updatedAt: string;
}

const qas: SeedQa[] = [
  {
    id: "QA20261120-0001",
    question: "钙片每天吃多少、什么时候吃合适",
    similar: ["钙片怎么吃", "钙片一天吃几片", "钙片饭前还是饭后吃"],
    answer:
      "建议按产品说明书标注的推荐量服用，随餐或餐后服用更利于吸收。不同规格产品的单片含量不同，请以手中产品包装上的说明为准；如需长期服用，请先咨询医师或药师。",
    category: "产品服用",
    status: "published",
    caution: "不得给出超出说明书的加量建议",
    medical: 1,
    used: 128,
    updatedAt: "2026-11-20 10:12:00",
  },
  {
    id: "QA20261118-0002",
    question: "孕妇可以吃吗",
    similar: ["怀孕能吃吗", "孕期能不能吃", "备孕可以吃吗"],
    answer:
      "孕期营养补充需由产检医生结合个人情况评估，不建议自行添加。请先确认产品说明书中的适用人群与禁忌说明，并将产品成分告知医生后再决定是否服用。",
    category: "医药安全",
    status: "published",
    caution: "不得承诺安全性",
    medical: 1,
    used: 96,
    updatedAt: "2026-11-18 16:40:00",
  },
  {
    id: "QA20261115-0003",
    question: "下单后多久发货",
    similar: ["什么时候发货", "几天能到", "发货时间是多久"],
    answer:
      "工作日 16:00 前完成付款的订单当日发出，16:00 后顺延至次日。默认快递时效为 2～3 天，偏远地区以快递实际派送为准。节假日发货时间会在店铺公告中说明。",
    category: "物流",
    status: "published",
    caution: null,
    medical: 0,
    used: 342,
    updatedAt: "2026-11-15 09:05:00",
  },
  {
    id: "QA20261112-0004",
    question: "支持七天无理由退货吗",
    similar: ["可以退货吗", "怎么退货", "退货流程是什么"],
    answer:
      "未拆封商品支持 7 天无理由退货，需保持包装完整、赠品齐全。食品及已拆封的入口类商品因卫生原因不支持无理由退货。质量问题请在签收后 48 小时内联系客服并提供照片。",
    category: "售后",
    status: "published",
    caution: null,
    medical: 0,
    used: 215,
    updatedAt: "2026-11-12 14:22:00",
  },
  {
    id: "QA20261110-0005",
    question: "产品主要成分是什么",
    similar: ["成分表", "含有什么成分", "配方是什么"],
    answer:
      "产品成分以包装标签与说明书的配料表为准，不同批次可能存在细微差异。如对特定成分过敏，请在下单前核对完整配料表并咨询客服。",
    category: "产品信息",
    status: "published",
    caution: null,
    medical: 0,
    used: 87,
    updatedAt: "2026-11-10 11:30:00",
  },
  {
    id: "QA20261108-0006",
    question: "保质期多久、怎么保存",
    similar: ["保质期", "过期了还能吃吗", "怎么存放"],
    answer:
      "未开封状态下保质期 24 个月，开封后建议 3 个月内用完。请置于阴凉干燥处、避免阳光直射，开封后请拧紧瓶盖防止受潮。已过保质期的产品请勿继续食用。",
    category: "产品信息",
    status: "published",
    caution: null,
    medical: 0,
    used: 143,
    updatedAt: "2026-11-08 15:48:00",
  },
  {
    id: "QA20261105-0007",
    question: "儿童可以吃吗、用量多少",
    similar: ["小孩能吃吗", "儿童用量", "几岁可以吃"],
    answer:
      "儿童用量需根据年龄与体重由医生或药师确定，不建议按成人量减半自行推算。请先查看说明书中关于儿童服用的说明，并咨询专业人员后再使用。",
    category: "医药安全",
    status: "published",
    caution: "不得给出具体儿童剂量",
    medical: 1,
    used: 74,
    updatedAt: "2026-11-05 13:15:00",
  },
  {
    id: "QA20261102-0008",
    question: "长期服用有没有副作用",
    similar: ["长期吃有副作用吗", "能不能一直吃", "有没有依赖性"],
    answer:
      "长期服用的安全性请以产品说明书和医师意见为准。如服用期间出现不适，请立即停用并就医。是否适合长期服用需结合个人健康状况评估，不建议自行延长服用周期。",
    category: "医药安全",
    status: "published",
    caution: null,
    medical: 1,
    used: 41,
    updatedAt: "2026-11-02 17:02:00",
  },
  {
    id: "QA20261028-0009",
    question: "会员积分怎么使用",
    similar: ["积分怎么兑换", "积分规则"],
    answer:
      "积分可在下单结算时抵扣，100 积分抵 1 元，单笔订单最多抵扣订单金额的 20%。积分自获得之日起 12 个月内有效。",
    category: "会员",
    status: "draft",
    caution: null,
    medical: 0,
    used: 12,
    updatedAt: "2026-10-28 10:00:00",
  },
  {
    id: "QA20261025-0010",
    question: "可以和其它药一起吃吗",
    similar: ["能同时吃别的药吗", "药物相互作用"],
    answer:
      "是否存在相互作用需由医师或药师根据具体用药方案判断。请提供正在使用的全部药品名称、剂量与服用时间，咨询专业人员后再决定。",
    category: "医药安全",
    status: "published",
    caution: "不得判断能否同服",
    medical: 1,
    used: 58,
    updatedAt: "2026-10-25 09:40:00",
  },
  {
    id: "QA20261201-0011",
    question: "可以开发票吗",
    similar: ["怎么开发票", "需要发票", "能开专票吗"],
    answer:
      "支持开具电子普通发票，下单时在备注中填写抬头与税号，发货后 3 个工作日内开具并发送至预留邮箱。",
    category: "售后",
    status: "pending",
    caution: "待审核，不进入检索",
    medical: 0,
    used: 3,
    updatedAt: "2026-12-01 15:20:00",
  },
];

const insertQa = db.prepare(
  `INSERT INTO qa (id, question, similar, answer, category, status, caution, is_medical, used_count, created_by, created_at, updated_at, sync_state)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'A001', ?, ?, 'synced')`,
);

for (const qa of qas) {
  insertQa.run(
    qa.id,
    qa.question,
    JSON.stringify(qa.similar),
    qa.answer,
    qa.category,
    qa.status,
    qa.caution,
    qa.medical,
    qa.used,
    qa.updatedAt,
    qa.updatedAt,
  );
}

interface SeedConsult {
  no: string;
  question: string;
  channel: "wecom" | "wechat" | "phone";
  agentId: string;
  customerLabel: string;
  status: "pending" | "resolved";
  createdAt: string;
}

const consults: SeedConsult[] = [
  { no: "ZX20261202-0018", question: "钙片什么时候吃吸收最好", channel: "wecom", agentId: "A001", customerLabel: "陈**", status: "pending", createdAt: "2026-12-02 13:42:00" },
  { no: "ZX20261202-0017", question: "昨天下的单什么时候发货", channel: "wechat", agentId: "A002", customerLabel: "李**", status: "resolved", createdAt: "2026-12-02 12:18:00" },
  { no: "ZX20261202-0016", question: "拆封了还能退吗", channel: "phone", agentId: "A001", customerLabel: "张**", status: "resolved", createdAt: "2026-12-02 11:05:00" },
  { no: "ZX20261202-0015", question: "孕妇可以吃这个吗", channel: "wecom", agentId: "A003", customerLabel: "王**", status: "pending", createdAt: "2026-12-02 10:27:00" },
  { no: "ZX20261202-0014", question: "保质期是多久", channel: "wechat", agentId: "A002", customerLabel: "刘**", status: "resolved", createdAt: "2026-12-02 09:51:00" },
  { no: "ZX20261202-0013", question: "能和降压药一起吃吗", channel: "wecom", agentId: "A003", customerLabel: "赵**", status: "pending", createdAt: "2026-12-02 09:16:00" },
];

const insertConsult = db.prepare(
  `INSERT INTO consultation (no, question, channel, customer_label, agent_id, matched_qa_ids, adopted_answer, resolution_status, resolved_at, resolution_note, created_at, updated_at, sync_state)
   VALUES (?, ?, ?, ?, ?, '[]', NULL, ?, ?, NULL, ?, ?, 'synced')`,
);

for (const c of consults) {
  insertConsult.run(
    c.no,
    c.question,
    c.channel,
    c.customerLabel,
    c.agentId,
    c.status,
    c.status === "resolved" ? c.createdAt : null,
    c.createdAt,
    c.createdAt,
  );
}

db.prepare(
  `INSERT INTO sequence (prefix, date, last_no) VALUES ('consultation', '20261202', 18)
   ON CONFLICT(prefix, date) DO UPDATE SET last_no = 18`,
).run();

ensureSampleProducts();
ensureSampleKnowledge();

console.log(`[seed] 完成：agent ${agents.length} 条，qa ${qas.length} 条，consultation ${consults.length} 条，product ${seedProducts.length} 条`);
console.log(`[seed] 初始账号 A000（管理人员）/ A001~A003（客服），初始密码 ${INITIAL_PASSWORD}`);
console.log(`[seed] db: ${dbPath}`);
