/**
 * CSV 生成。必须带 UTF-8 BOM，否则 WPS / Excel 打开中文会乱码。
 * 使用 CRLF 换行以兼容 Windows 版表格软件。
 */
export function toCsv(headers: string[], rows: string[][]): string {
  const escape = (value: string): string => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const lines = [headers, ...rows].map((cols) => cols.map((c) => escape(c ?? "")).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
