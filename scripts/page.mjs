// 抓网页、网页转纯文字、抓一条新闻的原文。leads.mjs（预抓候选原文）和 verify.mjs（核对依据）共用。
import { TZ_LABEL, localStamp } from "./config.mjs";

export const UA = "builderspace-brief/4.0";

// 比较两个链接是不是同一个网页用
export const norm = (u) => String(u ?? "").replace(/(news\.ycombinator\.com\/item)\?id=/, "$1/").replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/^https?:\/\/(www\.)?/, "").toLowerCase();

export const get = async (url, headers = {}, tries = 2) => {
  let last;
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, {
      headers: { "Accept-Encoding": "gzip, deflate, br", "User-Agent": UA, ...headers },
      signal: AbortSignal.timeout(15000),
    }).catch((e) => ({ ok: false, status: e.name }));
    if (res.ok) return res.text();
    last = res.status;
    if (res.status === 429) throw new Error("限流了，过一会儿再试");
    if (i < tries - 1) await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`拉不到（${last}）`);
};

export const decode = (s) =>
  String(s ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    // 先解实体再去标签：不少 RSS 把 HTML 转义后塞进摘要
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ")
    .replace(/&#(x?)([0-9a-f]+);/gi, (m, x, n) => { const c = parseInt(n, x ? 16 : 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m; })
    .replace(/<[a-z/!][^>]*>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

// 网页 → 纯文字。有 <main> 就只取正文，去掉导航和页脚
export const pageText = (html) => {
  const strip = (h) =>
    h
      .replace(/<(script|style|svg|nav|footer|noscript|header)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(p|li|h\d|tr|br|div|section)\b[^>]*>/gi, "\n")
      .split("\n").map(decode).filter(Boolean).join("\n");
  const main = /<main\b[^>]*>([\s\S]*)<\/main>/i.exec(html)?.[1];
  const t = main ? strip(main) : "";
  return t.length > 600 ? t : strip(html);
};

// 网页自己标的发布时间（meta 或 JSON-LD）。正文里常常不写日期，或者在被去掉的页头里
const published = (html) => {
  const raw = (/<meta[^>]+(?:article:published_time|datePublished)[^>]*>/i.exec(html)?.[0].match(/content=["']([^"']+)/)?.[1] ?? /\\?"datePublished\\?"\s*:\s*\\?"([^"\\]+)/.exec(html)?.[1])?.trim();
  const d = new Date(raw ?? NaN);
  if (isNaN(d)) return "";
  // 只有日期、或者时间是 00:00 占位的，不换算
  const exact = /T\d\d:\d\d/.test(raw) && !/T00:00(:00(\.0+)?)?(Z|\+00:?00)?$/.test(raw);
  return `网页标注的发布时间：${raw.replace(/(\d)T(\d)/, "$1 $2")}${exact ? `，${TZ_LABEL} ${localStamp(d)}` : ""}\n`;
};

export const original = async ({ url }) => {
  const u = new URL(url);
  const one = (x) => get(x, { "User-Agent": `Mozilla/5.0 (compatible; ${UA})` }, 1);
  if (/(^|\.)(x|twitter)\.com$/.test(u.hostname)) throw new Error("X 要登录，自己打开");
  const [a, b, c] = u.pathname.split("/").filter(Boolean);
  if (u.hostname === "news.ycombinator.com") {
    const j = JSON.parse(await one(`https://hn.algolia.com/api/v1/items/${u.searchParams.get("id")}`));
    return [j.title, pageText(j.text ?? ""), ...(j.children ?? []).slice(0, 15).map((x) => `[评论 ${x.author}] ${decode(x.text)}`)].join("\n\n");
  }
  if (u.hostname === "huggingface.co" && b && !c && a !== "blog") {
    const lic = await one(`https://huggingface.co/${a}/${b}/raw/main/LICENSE`).catch(() => one(`https://huggingface.co/${a}/${b}/raw/main/LICENSE.md`)).catch(() => "");
    return (await one(`https://huggingface.co/${a}/${b}/raw/main/README.md`)) + (lic ? `\n\n######## LICENSE ########\n${lic}` : "");
  }
  if (u.hostname === "github.com" && b && !c) return one(`https://raw.githubusercontent.com/${a}/${b}/HEAD/README.md`);
  const html = await one(url);
  return published(html) + pageText(html);
};
