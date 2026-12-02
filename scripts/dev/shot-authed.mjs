/**
 * 用途：在已有登录态下截取页面，用于验收需要登录的界面。
 * 做法：启动 Edge headless 并开启 CDP，通过 Network.setCookie 注入会话 Cookie，再截图。
 * 运行：node scripts/dev/shot-authed.mjs <url> <输出文件> [--cookie=csw_session=xxx]
 * 说明：不传 --cookie 时会自动用 A000 / Csw@2026 登录一次换取会话。
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const [, , url, outFile, ...rest] = process.argv;
if (!url || !outFile) {
  console.error("用法: node scripts/dev/shot-authed.mjs <url> <输出文件> [--cookie=...]");
  process.exit(1);
}

const apiPort = process.env.API_PORT ?? "5181";
const debugPort = 9333;
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function getCookie() {
  const flag = rest.find((a) => a.startsWith("--cookie="));
  if (flag) return flag.slice("--cookie=".length);

  const res = await fetch(`http://127.0.0.1:${apiPort}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "A000", password: "Csw@2026" }),
  });
  if (!res.ok) throw new Error(`登录失败: ${res.status}`);
  const raw = res.headers.getSetCookie?.() ?? [];
  const target = raw.find((c) => c.startsWith("csw_session="));
  if (!target) throw new Error("未拿到会话 Cookie");
  return target.split(";")[0];
}

const child = spawn(
  EDGE,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${process.env.TEMP ?? "."}\\csw-shot-profile`,
    "--window-size=1440,1100",
    "about:blank",
  ],
  { stdio: "ignore" },
);

let ws;
try {
  let targetInfo = null;
  for (let i = 0; i < 40; i += 1) {
    try {
      const list = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json());
      targetInfo = list.find((t) => t.type === "page");
      if (targetInfo?.webSocketDebuggerUrl) break;
    } catch {
      // CDP 还没起来
    }
    await delay(250);
  }
  if (!targetInfo?.webSocketDebuggerUrl) throw new Error("CDP 端口未就绪");

  ws = new WebSocket(targetInfo.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let msgId = 0;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const data = JSON.parse(event.data);
    if (data.id && pending.has(data.id)) {
      pending.get(data.id)(data.result ?? {});
      pending.delete(data.id);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = (msgId += 1);
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send("Network.enable");
  await send("Page.enable");

  const cookie = await getCookie();
  const [name, value] = cookie.split("=");
  await send("Network.setCookie", {
    name,
    value,
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
  });

  await send("Page.navigate", { url });
  await delay(3500);

  const evalFlag = rest.find((a) => a.startsWith("--eval="));
  if (evalFlag) {
    await send("Runtime.evaluate", {
      expression: evalFlag.slice("--eval=".length),
      awaitPromise: true,
    });
    await delay(1200);
  }

  const shot = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(outFile, Buffer.from(shot.data, "base64"));
  console.log(`saved ${outFile}`);
} finally {
  ws?.close();
  child.kill();
}
