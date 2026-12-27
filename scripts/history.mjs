// 往期稿子：查重用。leads.mjs（拉线索时标出来）、render.mjs（出图前拦住）、review.mjs（给评审对照）共用。
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { config, expand } from "./config.mjs";
import { norm } from "./page.mjs";

export const NEWS = ["product", "model", "policy", "other"];
// 自己的 issues/，加上设置里写的（例如几个人共用的文件夹）
export const issueDirs = (own = "issues") => [...new Set([path.resolve(own), ...[config.issues ?? []].flat().map(expand)])];

// 读出文件夹里的每一期，测试稿（-test.json）不算。返回 [{ tag, date, slot, data }]
export const loadIssues = async (dirs) => {
  const out = [];
  for (const dir of dirs)
    for (const f of (await readdir(dir).catch(() => [])).filter((f) => f.endsWith(".json") && !/-test\.json$/.test(f)).sort()) {
      const data = await readFile(path.join(dir, f), "utf8").then(JSON.parse).catch((e) => console.warn(`! 往期 ${f} 读不了，跳过：${e.message}`));
      if (data) out.push({ tag: f.replace(/\.json$/, ""), date: data.date, slot: data.slot ?? /-(am|pm)\.json$/.exec(f)?.[1] ?? null, data });
    }
  return out;
};

export const dayBefore = (ymd, n = 1) => new Date(Date.parse(`${ymd}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
// 2026-12-06 → 12/6
export const monthDay = (ymd) => ymd.split("-").slice(1).map(Number).join("/");

const title = (it) => String(it.short ?? it.headline ?? /\*\*(.+?)\*\*/.exec(it.text ?? "")?.[1] ?? it.text ?? "").replace(/\*\*|`|\n/g, "");

// 今天这期不能重复的：昨天那期（早报晚报都算），做晚报时加上今天的早报。
// file 是正在做的这期，它自己（和共用文件夹里的同名副本）不算。found 是 false 说明本机没有昨天那期，查不了重
export const yesterday = async (dirs, date, slot, file = "") => {
  const self = path.basename(file, ".json");
  const before = dayBefore(date);
  const past = (await loadIssues(dirs)).filter((p) => p.tag !== self && (p.date === before || (p.date === date && slot === "pm" && p.slot === "am")));
  const items = new Map(); // 同一期可能在自己的和共用的文件夹里各有一份，按链接去重
  for (const p of past)
    NEWS.flatMap((k) => p.data[k] ?? []).forEach((it, i) => {
      if (it.url && !items.has(it.url)) items.set(it.url, { tag: p.tag, n: String(i + 1).padStart(2, "0"), title: title(it), url: it.url });
    });
  return { before, found: past.some((p) => p.date === before), items: [...items.values()] };
};

// 同一个网页上的不同位置或不同参数（更新日志的 #锚点、?id=），不算同一条；utm 这类跟踪参数不管
const place = (u) => {
  try {
    const { hash, searchParams } = new URL(u);
    return hash + [...searchParams].filter(([k]) => !/^(utm_|ref$|source$|fbclid|gclid)/.test(k)).sort().join("&");
  } catch {
    return "";
  }
};
export const sameUrl = (a, b) => norm(a) === norm(b) && place(a) === place(b);
