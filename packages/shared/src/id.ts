export const ID_PREFIX = {
  consultation: "ZX",
  qa: "QA",
  recommendation: "TJ",
  product: "PJ",
  doc: "WD",
} as const;

export type IdKind = keyof typeof ID_PREFIX;

/** 本地时区的 YYYYMMDD，避免 toISOString 的 UTC 偏移把凌晨的记录算到前一天 */
export function ymd(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

export function formatBizNo(kind: IdKind, seq: number, date: Date = new Date()): string {
  return `${ID_PREFIX[kind]}${ymd(date)}-${String(seq).padStart(4, "0")}`;
}

/** 人工可读时间戳，统一用本地时间，避免前端各时区解析差异 */
export function nowText(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mi = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${hh}:${mi}:${ss}`;
}
