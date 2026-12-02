import { nowText } from "@csw/shared";
import { hashPassword } from "../infra/password";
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

if (existing > 0 && !force) {
  ensurePasswords();
  console.log(`[seed] qa 表已有 ${existing} 条数据，跳过。如需重置：npm run seed -w @csw/server -- --force`);
  console.log(`[seed] 初始账号 A000（管理人员）/ A001~A003（客服），初始密码 ${INITIAL_PASSWORD}`);
  process.exit(0);
}

if (force) {
  db.exec(
    "DELETE FROM qa; DELETE FROM consultation; DELETE FROM qa_match; DELETE FROM review_log; DELETE FROM outbox; DELETE FROM sequence; DELETE FROM agent;",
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

const insertAgent = db.prepare(
  "INSERT INTO agent (id, name, role, status, password_hash, created_at) VALUES (?, ?, ?, 'active', ?, ?)",
);
const initialHash = hashPassword(INITIAL_PASSWORD);
for (const [id, name, role] of agents) insertAgent.run(id, name, role, initialHash, now);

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

console.log(`[seed] 完成：agent ${agents.length} 条，qa ${qas.length} 条，consultation ${consults.length} 条`);
console.log(`[seed] 初始账号 A000（管理人员）/ A001~A003（客服），初始密码 ${INITIAL_PASSWORD}`);
console.log(`[seed] db: ${dbPath}`);
