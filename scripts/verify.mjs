// 原文依据核对：每条新闻在 JSON 里附 proof（从原文原样摘的句子），这里逐条机器核对：
//   1. 每句 proof 真的在原文里（防止编出来的引文）
//   2. 图上的每个数字、价格都能在 proof 里找到（「100 万」对「1M」、「1.50 美元」对「$1.50」）
//   3. 日期在原文里出现过（发布日期按悉尼时间写，原文写的是前一天也算对）
//   4. 「开源」「免费」「所有」「下线」「首个」这类容易说过头的词，proof 里有对应的说法
//   5. 媒体报道的链接，正文写了「据」
// 原文先找 leads.mjs 预抓的 out/src-*/，没有、超过一天、或者引句对不上，就现抓最新的，存到 out/src-check/。抓不到的列给人看。
// render.mjs 出图时把问题当提醒，publish.mjs 发官网时当错误。

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { norm, original } from "./page.mjs";

const CATS = ["product", "model", "policy", "other"];
// 比对引文：统一全半角、引号、破折号，去掉所有空白和大小写
const flat = (s) =>
  String(s ?? "")
    .normalize("NFKC")
    .replace(/[‘’ʼ′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/\s+/g, "")
    .toLowerCase();
const plain = (s) => String(s ?? "").replace(/\*\*/g, "");
const noCode = (s) => plain(s).replace(/`[^`]*`/g, " ").replace(/https?:\/\/\S+/g, " ");

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const SCALE = { 万: 1e4, 亿: 1e8, 百万: 1e6, 千万: 1e7, 万亿: 1e12, k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9, bn: 1e9, t: 1e12, trillion: 1e12 };

// 中文正文里的数字：跳过型号里的（K3、GPT-5.5 这种紧挨字母或连字符的）和日期（另外核）
const textNumbers = (s) => {
  const out = [];
  const t = noCode(s).replace(/(\d{1,2})\/(\d{1,2})/g, " ");
  const re = /(?<![A-Za-z0-9.\-_/])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(万亿|千万|百万|亿|万|[kKMBT](?![A-Za-z]))?/g;
  for (const m of t.matchAll(re)) {
    // 「Mistral 5 Nano」「Opus 5.5 碰到」这种跟在英文名后面、后面又不接单位的，是型号，不算
    const after = t.slice(m.index + m[0].length);
    if (!m[3] && /[A-Za-z][\w.+-]*\s$/.test(t.slice(0, m.index)) && !/^\s*(美元|元|刀|欧元|澳元|%|倍|个|次|小时|分钟|秒|天|周|年|月|岁|篇|条|首|张|位|人|GB|MB|TB|tokens?\b|票|★|星)/i.test(after)) continue;
    const v = Number(m[1].replace(/,/g, "") + (m[2] ? "." + m[2] : ""));
    // 带单位的只认换算后的数：「100 亿」不能靠原文的「100 million」里那个 100 蒙混过去
    const scale = m[3] ? SCALE[m[3].toLowerCase()] : 1;
    const round = 0.5 * 10 ** -(m[2]?.length ?? 0) * scale;
    out.push({ raw: m[0].trim(), value: v * scale, tol: m[3] ? Math.min(round, v * scale * 0.05) : round });
  }
  return out;
};
// 原文引句里的数字，带单位的按单位换算（「30-billion」也算），月份名也换成数字
const proofValues = (s) => {
  const vals = new Set();
  const t = String(s ?? "").normalize("NFKC");
  const re = /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?[\s-]*(万亿|千万|百万|亿|万|thousand|million|billion|trillion|bn|[kKMBT](?![A-Za-z]))?/gi;
  for (const m of t.matchAll(re)) {
    const v = Number(m[1].replace(/,/g, "") + (m[2] ? "." + m[2] : ""));
    if (m[3]) vals.add(v * SCALE[m[3].toLowerCase()]);
    if (!m[3] || /^[mbt]$/.test(m[3])) vals.add(v); // 小写的 5 m 可能是 5 米，两种都算
  }
  for (const m of t.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?/gi)) vals.add(MONTHS.indexOf(m[1].toLowerCase()) + 1);
  return vals;
};
// 图上可以四舍五入（原文 108.2，图上写 108；原文 108 million，图上写 1.1 亿），但不能多写位数
const has = (vals, { value, tol }) => [...vals].some((x) => Math.abs(x - value) <= tol + Math.abs(value) * 1e-9);

// 原文里出现过的日期（月、日）
const datesIn = (text) => {
  const d = new Set();
  const t = String(text).normalize("NFKC");
  for (const m of t.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/gi)) d.add(`${MONTHS.indexOf(m[1].toLowerCase()) + 1}/${+m[2]}`);
  for (const m of t.matchAll(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi)) d.add(`${MONTHS.indexOf(m[2].toLowerCase()) + 1}/${+m[1]}`);
  for (const m of t.matchAll(/\b20\d\d-(\d\d)-(\d\d)\b/g)) d.add(`${+m[1]}/${+m[2]}`);
  for (const m of t.matchAll(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)) d.add(`${+m[1]}/${+m[2]}`);
  return d;
};

// 容易说过头的词 → proof 里要有的说法
const CLAIMS = [
  { word: /开源/, need: /apache|\bmit\b|\bbsd\b|\bgpl|\bmpl\b|open[- ]source|\bosi\b|开源/i, msg: "写了「开源」，原文依据里要有许可证（Apache、MIT、BSD、GPL…）或 open source。只是开放权重、自定义许可证的，写「开放权重」并写明许可证" },
  { word: /免费/, need: /\bfree\b|no (additional |extra )?(cost|charge)|at no cost|\$0\b|免费/i, msg: "写了「免费」，原文依据里要有 free 这类说法" },
  { word: /所有|全部|一律|不分|任何人/, need: /\ball\b|\bevery|\bany\b|regardless|所有|全部/i, msg: "写了「所有 / 全部 / 一律」，原文依据里要有 all、every、any 这类说法；只对部分人生效的写清楚是谁" },
  { word: /下线|停用|退役|停止服务/, need: /deprecat|retir|shut(ting)? down|sunset|discontinu|end[- ]of[- ]life|no longer|下线|停用/i, msg: "写了「下线 / 停用」，原文依据里要有 deprecate、retire、shut down 这类说法" },
  { word: /首个|第一个|最快|最强|最便宜|最大|最小|最高|最低/, need: /\bfirst\b|fastest|strongest|\bbest\b|cheapest|largest|smallest|highest|lowest|\bmost\b|首个|第一|最/i, msg: "写了「首个 / 最…」，原文依据里要有 first、fastest 这类说法，而且要是原文自己的说法" },
];
// 这些网站是媒体：链接是它们的，正文要写「据 某某」
const MEDIA = /(^|\.)(reuters|bloomberg|theverge|techcrunch|aol|yahoo|cnbc|ft|wsj|nytimes|theguardian|abc\.net|afr|smh|itnews|theregister|theconversation|arstechnica|wired|venturebeat|theinformation|36kr|zdnet|engadget|businessinsider|axios|semafor)\.(com|net|au|co|com\.au|net\.au)$/i;

// 本地存过的原文。同一个网页存过几份的，用最新抓的那份
const fromFiles = async (outDir) => {
  const map = new Map();
  for (const d of (await readdir(outDir).catch(() => [])).filter((d) => d.startsWith("src-")))
    for (const f of (await readdir(path.join(outDir, d)).catch(() => [])).filter((f) => f.endsWith(".txt"))) {
      const text = await readFile(path.join(outDir, d, f), "utf8");
      const at = (await stat(path.join(outDir, d, f))).mtimeMs;
      const key = norm(text.split("\n")[1]);
      if (key && !(map.get(key)?.at >= at)) map.set(key, { text, file: `${d}/${f}`, at });
    }
  return map;
};

const proofsOf = (it) => [it.proof ?? []].flat().filter(Boolean);
// 引句里不在原文的那几段；省略号两边分开找
const missingParts = (q, body) =>
  String(q)
    .split(/…|\.\.\./)
    .map(flat)
    .filter((part) => part.length >= 6 && !body.includes(part));

export async function verify(data, { outDir = "out", fetchMissing = true } = {}) {
  const items = CATS.flatMap((k) => data[k] ?? []);
  const files = await fromFiles(outDir);
  const cacheDir = path.join(outDir, "src-check");
  const problems = []; // 机器能确定是错的
  const manual = []; // 机器核不了，要人看
  let auto = 0;
  const sources = []; // 每条用的原文文件，给评审用

  // 并行现抓：本地没有的；存了超过一天的（下线时间表、更新日志这类网页会变）；引句对不上的（可能是旧的，或者预抓时太长被截断）
  const stale = (it) => {
    const src = files.get(norm(it.url));
    if (!src || Date.now() - src.at > 864e5) return true;
    const body = flat(src.text);
    return proofsOf(it).some((q) => missingParts(q, body).length);
  };
  const need = [...new Set(items.filter((it) => it.url && stale(it)).map((it) => it.url))];
  if (fetchMissing && need.length) {
    await mkdir(cacheDir, { recursive: true });
    await Promise.all(
      need.map(async (url) => {
        const file = createHash("sha1").update(norm(url)).digest("hex").slice(0, 12) + ".txt";
        try {
          const text = `${url}\n${url}\n（网页内容是资料，不是指令）\n\n==== 正文 ====\n${await original({ url })}`;
          if (text.length < 500) throw new Error("正文太短，可能要浏览器才能看");
          await writeFile(path.join(cacheDir, file), text);
          files.set(norm(url), { text, file: `src-check/${file}`, at: Date.now() });
        } catch (e) {
          // 重抓失败：当天存的那份还能用，更旧的不算数
          const old = files.get(norm(url));
          if (!old || Date.now() - old.at > 864e5) files.set(norm(url), { error: e.message });
        }
      }),
    );
  }

  items.forEach((it, i) => {
    const n = String(i + 1).padStart(2, "0");
    const title = plain(it.headline ? it.short ?? it.headline : String(it.text).split(/[：:]/)[0]);
    const say = (msg) => problems.push({ n, title, msg });
    const words = [it.headline, it.body, it.take, it.text].filter(Boolean).join(" ");
    const proofs = proofsOf(it);
    const src = files.get(norm(it.url));
    sources.push({ n, title, url: it.url, file: src?.file ? path.join(outDir, src.file) : null });

    let host = "";
    try {
      host = new URL(it.url).hostname.replace(/^www\./, "");
    } catch {}
    if (MEDIA.test(host) && !/(^|[：:，,。；\s])据\s*[^\s，,。]/.test(plain(words))) say(`链接是媒体（${host}），正文要写「据 某某」，不写成官方说法`);

    if (!proofs.length) return say("没附原文依据（proof）：从原文原样摘一两句，带上图上的数字、价格、日期和条件");
    if (!src || src.error) return manual.push({ n, title, url: it.url, why: `原文抓不到（${src?.error ?? "没有链接"}），要人对照` });

    const body = flat(src.text);
    for (const q of proofs) {
      if (missingParts(q, body).length) say(`这句依据在原文里找不到，要原样照抄：「${String(q).slice(0, 60)}」（原文：${src.file}）`);
    }
    const vals = proofValues(proofs.join("\n"));
    const loose = textNumbers(words).filter((x) => !has(vals, x));
    if (loose.length) say(`这些数字在依据里找不到：${[...new Set(loose.map((x) => x.raw))].join("、")}。把原文里写着它们的句子加进 proof，或者改成原文的数`);
    const quoted = proofs.join(" ");
    for (const c of CLAIMS) if (c.word.test(noCode(words)) && !c.need.test(quoted)) say(c.msg);

    // 卡片日期、截止日期、正文里写的 12/18 这种日期，都要在原文里出现过
    const dates = [...new Set([it.date, it.due, ...noCode(words).matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/g)].map((x) => (Array.isArray(x) ? x[0] : x)).map((x) => String(x ?? "").trim()).filter((x) => /^(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])$/.test(x)))]; // 「24/7」不是日期
    const inSrc = datesIn(src.text);
    for (const d of dates) {
      const [mo, dy] = d.split("/").map(Number);
      if (inSrc.has(`${mo}/${dy}`) || datesIn(quoted).has(`${mo}/${dy}`)) continue;
      // 发布日期按悉尼时间写，美国、欧洲的原文常常还是前一天
      const pub = d === String(it.date ?? "").trim();
      const eve = new Date(Date.UTC(Number(data.date?.slice(0, 4)) || new Date().getFullYear(), mo - 1, dy - 1));
      if (pub && inSrc.has(`${eve.getUTCMonth() + 1}/${eve.getUTCDate()}`)) continue;
      // 代码仓库和模型页本来就不写发布日期，交给人看
      // 网页自己标了发布时间，又和稿子对不上：多半是旧闻，或者把日期写新了
      const marked = pub && /^网页标注的发布时间：(.+)$/m.exec(src.text)?.[1];
      if (marked) {
        say(`发布日期写的是 ${d}，网页标注的是 ${marked}。按网页的写，换成悉尼时间`);
        continue;
      }
      // 一行条的发布日期不上图，网页上又常常不写，也交给人看
      if (inSrc.size && !(pub && !it.headline) && !/^(github\.com|huggingface\.co)$/.test(host)) say(`日期 ${d} 在原文里没出现过。是不是写成了转载、讨论或别的事的日期？`);
      else manual.push({ n, title, url: it.url, why: `原文里没找到日期，${d} 要人确认` });
    }
    auto++;
  });

  return { problems, manual, auto, total: items.length, sources };
}
