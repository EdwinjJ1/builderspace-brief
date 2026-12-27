#!/usr/bin/env node
// BuilderSpace AI 日报：JSON → 三张图 PNG + 群配文
//
//   node scripts/render.mjs issues/2026-12-20.json            检查 + 出图
//   node scripts/render.mjs issues/2026-12-20.json --check    只检查，不出图
//   选项：--out <目录>（默认当前文件夹的 out/）  --scale <倍数>（默认 2，即 1500px 宽）  --keep-html（保留中间 HTML）
//
// 一期三张图，每张一个榜：
//   1 AI 产品（product），新闻下面是「热门榜」（ph = Product Hunt 前三，github = GitHub 热门前三），最后是「本周动手」
//   2 AI 模型（model）
//   3 政策和其他（上半 policy，下半 other）
// 每类第一条可以写成大卡片（headline / body / take），其余每条一行（text）。
// 编号三张接着排，群配文里的原文链接按编号对应。字段说明见 references/schema.md。
// **加粗** 标重点，`反引号` 包模型名和包名（不会被折行拆开），\n 是手动断行。

import { readFile, writeFile, mkdir, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { config, localHour } from "./config.mjs";
import { dayBefore, issueDirs, monthDay, sameUrl, yesterday } from "./history.mjs";
import { norm } from "./page.mjs";
import { verify } from "./verify.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATE = path.join(ROOT, "template");

// ---------- 参数 ----------
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const input = args.find((a, i) => !a.startsWith("--") && !["--out", "--scale", "--style", "--slot", "--config"].includes(args[i - 1]));
if (!input) {
  console.error("用法：node scripts/render.mjs <期刊.json> [--check] [--out out] [--scale 2] [--slot am|pm] [--style paper|night]");
  process.exit(2);
}
const outDir = path.resolve(opt("--out", "out")); // 当前工作文件夹，不写进 skill 目录
const scale = Number(opt("--scale", "2"));
// 早报 / 晚报：悉尼时间 14:00 前出的是早报（浅色 paper），之后是晚报（深色 night）。
// 默认按出图时的悉尼时间判断；期刊里写 "slot": "am" / "pm"，或命令行加 --slot am|pm 可以指定。
const STYLES = { paper: ["brand.css", "themes/paper.css"], night: ["brand.css"] };
const SLOTS = { am: { title: "AI 早报", style: "paper" }, pm: { title: "AI 晚报", style: "night" } };
const hour = localHour(); // 默认悉尼时间，可在 brief.config.json 里改

const data = JSON.parse(await readFile(input, "utf8"));
const slot = opt("--slot", data.slot ?? (hour < 14 ? "am" : "pm"));
if (!SLOTS[slot]) {
  console.error(`slot 只能是 am（早报）或 pm（晚报），现在是 ${slot}`);
  process.exit(2);
}
const style = opt("--style", SLOTS[slot].style);
if (!STYLES[style]) {
  console.error(`没有这个主题：${style}。可选：${Object.keys(STYLES).join(" / ")}`);
  process.exit(2);
}

// ---------- 小工具 ----------
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rich = (s) =>
  esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\n/g, "<br>");
const plain = (s) => String(s ?? "").replace(/\*\*|`|\n/g, "");
const pad = (n) => String(n).padStart(2, "0");
// 估算排版宽度：一个汉字算 1，英文数字算 0.55
const width = (s) => [...plain(s)].reduce((w, c) => w + (/[\u2E80-\u9FFF\uFF00-\uFFEF\u3000-\u303F]/.test(c) ? 1 : 0.55), 0);
const WEEK = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

// 四类新闻，三张图
const CATS = {
  product: { zh: "AI 产品", en: "Products", hint: "能直接用的 app、功能和工具" },
  model: { zh: "AI 模型", en: "Models", hint: "新模型、价格、开源权重、下线日期" },
  policy: { zh: "政策", en: "Policy", hint: "政府法规、公司的使用规则、学校的 AI 规定" },
  other: { zh: "其他", en: "More", hint: "安全事件、研究、行业动态" },
};
for (const [k, v] of Object.entries(data.categories ?? {})) if (CATS[k]) Object.assign(CATS[k], v);
const PAGES = [
  { key: "product", sections: ["product"] },
  { key: "model", sections: ["model"] },
  { key: "policy", sections: ["policy", "other"], title: "政策和其他", en: "Policy & more" },
];

// ---------- 检查 ----------
const errors = [];
const warns = [];
const BANNED = [
  "重磅", "炸裂", "震撼", "颠覆", "王炸", "史诗级", "遥遥领先", "杀疯了", "封神", "天花板", "yyds",
  "赋能", "闭环", "抓手", "底层逻辑", "五花八门", "意外地", "关注不迷路", "建议收藏", "一文读懂", "家人们",
  "值得注意的是", "总而言之", "不难看出", "让我们", "引发热议", "值得关注",
  // AI 腔：空泛的动员和形容，换成具体动作、具体结果
  "轻松", "解锁", "玩转", "效率翻倍", "快来", "赶紧", "做出来好用的", "一站式", "全方位", "助力", "开启", "体验一下", "试试看吧",
];
const EMOJI = /\p{Extended_Pictographic}/u;
const checkText = (where, s) => {
  const t = String(s ?? "");
  if ((t.match(/\*\*/g) ?? []).length % 2) errors.push(`${where}：** 没有成对`);
  if ((t.match(/`/g) ?? []).length % 2) errors.push(`${where}：` + "`" + ` 没有成对`);
  for (const w of BANNED) if (t.includes(w)) warns.push(`${where}：用了「${w}」，换成具体事实`);
  if (EMOJI.test(t)) warns.push(`${where}：有 emoji，正文不放 emoji`);
};

if (data.top || data.more) errors.push("这是旧版格式（top / more）。现在按类写：product / model / policy / other，见 references/schema.md");

const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data.date ?? "");
if (!m) errors.push("date 要写成 YYYY-MM-DD");
const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : new Date();

for (const k of Object.keys(CATS)) {
  if (data[k] !== undefined && !Array.isArray(data[k])) errors.push(`${k} 要是数组`);
}
const list = (k) => (Array.isArray(data[k]) ? data[k] : []);

// 热门榜：放在第一张图新闻下面，左 Product Hunt，右 GitHub。编号 P1–P3、G1–G3
const BOARDS = {
  ph: { title: "Product Hunt", tag: "P" },
  github: { title: "GitHub", tag: "G" },
};
const boardsTitle = data.boards_title ?? (data.edition === "weekend" ? "本周热门" : "今日热门");
const boards = Object.keys(BOARDS)
  .filter((k) => data[k] !== undefined)
  .map((k) => {
    const b = data[k] ?? {};
    if (!Array.isArray(b.items)) errors.push(`${k} 要写成 { "when": "…", "items": [ … ] }`);
    return { key: k, ...BOARDS[k], when: b.when ?? "", items: (Array.isArray(b.items) ? b.items : []).map((it, i) => ({ ...it, n: `${BOARDS[k].tag}${i + 1}` })) };
  })
  .filter((b) => b.items.length);

// 编号：三张图接着排
let counter = 0;
const pages = PAGES.map((p) => ({
  ...p,
  secs: p.sections.map((s) => ({ cat: s, items: list(s).map((it) => ({ ...it, cat: s, n: pad(++counter) })) })),
}))
  .map((p) => ({ ...p, secs: p.secs.filter((s) => s.items.length) }))
  .filter((p) => p.secs.length || (p.key === "product" && boards.length));
const all = pages.flatMap((p) => p.secs.flatMap((s) => s.items));
if (!all.length) errors.push("一条新闻都没有：至少要写 product / model / policy / other 其中一类");

const isCard = (it) => it.headline !== undefined || it.body !== undefined || it.take !== undefined;
const seenUrls = new Map();
const checkUrl = (where, url, n) => {
  if (!url) return errors.push(`${where}：缺 url`);
  if (!/^https?:\/\//.test(url)) errors.push(`${where}：url 要以 http 开头`);
  if (seenUrls.has(url)) warns.push(`${where}：和第 ${seenUrls.get(url)} 条用了同一个链接`);
  seenUrls.set(url, n);
};

for (const p of pages) {
  for (const s of p.secs) {
    s.items.forEach((it, i) => {
      const where = `第 ${it.n} 条（${CATS[s.cat].zh}）`;
      checkUrl(where, it.url, it.n);
      if (it.watch !== undefined && typeof it.watch !== "boolean") errors.push(`${where}：watch 只能写 true 或 false`);
      if (it.flag !== undefined && (typeof it.flag !== "string" || width(it.flag) > 4)) warns.push(`${where}：flag 写 2–4 个字，例如「下线」「安全」「新规」「截止」`);
      if (isCard(it) && i > 0) {
        errors.push(`${where}：只有每类第一条能写成大卡片，其余用 text 写一行`);
      } else if (isCard(it)) {
        for (const k of ["headline", "body", "take", "source", "date"]) if (!it[k]) errors.push(`${where}：大卡片缺 ${k}`);
        const hw = width(it.headline);
        if (hw > 44) warns.push(`${where}：标题太长（约 ${hw.toFixed(0)} 字宽，两行最多约 44）`);
        const bw = width(it.body);
        if (bw < 35) warns.push(`${where}：正文太短（约 ${bw.toFixed(0)} 字），至少要有一个具体数字或条件`);
        if (bw > 85) warns.push(`${where}：正文太长（约 ${bw.toFixed(0)} 字），压到 85 以内，三行读完`);
        const bolds = (String(it.body ?? "").match(/\*\*(.+?)\*\*/g) ?? []).length;
        if (bolds > 1) warns.push(`${where}：正文加粗 ${bolds} 处，最多 1 处`);
        if (it.take && width(it.take) > 26) warns.push(`${where}：「对你」超过一行（约 ${width(it.take).toFixed(0)}，最多 26，楷体比黑体宽）`);
        for (const k of ["headline", "body", "take"]) checkText(`${where} ${k}`, it[k]);
      } else {
        if (!it.text) errors.push(`${where}：缺 text`);
        if (!/^\*\*.+?\*\*/.test(it.text ?? "")) warns.push(`${where}：text 开头用 **加粗** 写清是什么（配文也拿它当标题）`);
        const tw = width(it.text); // 提醒标签和日期单独占一行，不算进正文
        if (tw > 66) warns.push(`${where}：超过两行（约 ${tw.toFixed(0)}，最多 66）`);
        checkText(where, it.text);
      }
    });
  }
  const n = p.secs.reduce((a, s) => a + s.items.length, 0);
  const name = p.title ?? CATS[p.key].zh;
  const withBoards = p.key === "product" && boards.length;
  if (withBoards && n > 3) warns.push(`「${name}」这张还有热门榜，新闻删到 3 条以内，不然图太长`);
  if (withBoards && !n) continue;
  if (n < 2 && !withBoards) warns.push(`「${name}」这张只有 ${n} 条：并到别的图，或者这期不发这张，不凑数`);
  if (n > 5) warns.push(`「${name}」这张有 ${n} 条，删到 5 条以内`);
  const cards = p.secs.filter((s) => isCard(s.items[0])).length;
  if (!cards) warns.push(`「${name}」这张没有大卡片：把最重要的一条写成 headline / body / take，放在第一个`);
  if (cards > 1) warns.push(`「${name}」这张有 ${cards} 张大卡片，图会太长，下半部分那条改成一行`);
}
if (all.length > 15) warns.push(`全期 ${all.length} 条，太多了，控制在 15 条以内`);
for (const b of boards) {
  if (b.items.length !== 3) warns.push(`${b.title}：榜单固定放前三，现在是 ${b.items.length} 条`);
  if (!b.when) warns.push(`${b.title}：没写 when（例如「12/19 日榜」「本周」）`);
  for (const it of b.items) {
    const where = `${it.n}（${b.title}）`;
    for (const k of ["name", "text"]) if (!it[k]) errors.push(`${where}：缺 ${k}`);
    if (!it.metric) warns.push(`${where}：没写 metric（票数或涨星，例如「617 票」「+5,515 ★」）`);
    checkUrl(where, it.url, it.n);
    if (width(it.text) > 36) warns.push(`${where}：介绍超过两行（约 ${width(it.text).toFixed(0)}，最多 36）`);
    checkText(where, it.text);
  }
}

// 日报只收昨天和今天的，而且不和昨天那期重复。周末版是一周回顾，不查这两条
if (data.edition !== "weekend" && m) {
  const days = [dayBefore(data.date), data.date].map(monthDay);
  const prev = await yesterday(issueDirs(), data.date, slot, input);
  if (!prev.found) warns.push(`没找到昨天（${prev.before}）那期，没法查重。昨天出过的话，把那期的 JSON 放进 issues/`);
  for (const it of all) {
    const where = `第 ${it.n} 条（${CATS[it.cat].zh}）`;
    const on = /^(\d{1,2})\/(\d{1,2})$/.exec(String(it.date ?? "").trim());
    if (!on) {
      if (it.date || !isCard(it)) errors.push(`${where}：date 要写发布日期（悉尼时间），例如 ${days[1]}`);
    } else if (!days.includes(`${+on[1]}/${+on[2]}`)) errors.push(`${where}：是 ${it.date} 的，日报只收昨天和今天（${days.join("、")}）的，换一条`);
    const dup = prev.items.find((p) => sameUrl(p.url, it.url));
    const near = prev.items.find((p) => norm(p.url) === norm(it.url));
    if (dup) errors.push(`${where}：和 ${dup.tag} 的 ${dup.n}「${dup.title}」是同一个链接，换一条。同一页上的另一件事，链接带上 #锚点`);
    else if (near) warns.push(`${where}：和 ${near.tag} 的 ${near.n}「${near.title}」在同一个网页，确认不是同一件事`);
  }
}

if (data.theme) {
  checkText("theme", data.theme);
  if (width(data.theme) > 40) warns.push(`theme 太长（约 ${width(data.theme).toFixed(0)}），配文第一句，40 字以内`);
}
if (data.build) {
  const b = data.build;
  if (!b.title || !b.steps?.length) errors.push("build 要有 title 和 steps");
  if ((b.steps ?? []).length > 3) warns.push("build 步骤超过 3 步，删到 3 步以内");
  if (!b.result) warns.push("build 没写 result：做完能看到什么（具体到屏幕上会出现什么）");
  if (!b.trap) warns.push("build 没写 trap：自己做的时候卡住的地方，或者最容易出错的一步");
  if (!b.tested) warns.push("build 没写 tested：信息员亲手做一遍，写上实测用时，例如 \"tested\": \"8 分钟\"");
  if (b.time && /分钟/.test(b.time) && b.tested && b.time !== b.tested) warns.push(`build 写的是 ${b.time}，实测是 ${b.tested}，图上按实测写`);
  if (b.cta) warns.push("build 的 cta 已停用，不再上图：动手卡不加收尾口号，跑通的样子和别踩就是结尾");
  checkText("build", [b.title, ...(b.need ?? []), ...(b.steps ?? []), b.result, b.trap].join(""));
}

// 原文依据核对（scripts/verify.mjs）：出图时是提醒，发官网时是错误。--no-verify 跳过（样刊、离线时）
let checked = "";
if (!flag("--no-verify")) {
  const v = await verify(data, { outDir });
  for (const p of v.problems) warns.push(`核对 ${p.n} ${p.title}：${p.msg}`);
  for (const m of v.manual) warns.push(`核对 ${m.n} ${m.title}：${m.why}`);
  checked = `，原文核对 ${v.total} 条里 ${v.problems.length + v.manual.length ? `${new Set([...v.problems, ...v.manual].map((x) => x.n)).size} 条有问题或要人看` : "全部通过"}`;
}
for (const e of errors) console.error("✗ " + e);
for (const w of warns) console.warn("! " + w);
if (errors.length) {
  console.error(`\n${errors.length} 个错误，没有出图。`);
  process.exit(1);
}
const summary = pages.map((p) => `${p.title ?? CATS[p.key].zh} ${p.secs.reduce((a, s) => a + s.items.length, 0)} 条`).join("，") + (boards.length ? `，热门榜 ${boards.map((b) => b.title).join(" + ")}` : "");
console.log(`检查完：${pages.length} 张图（${summary}），${warns.length} 条提醒${checked}。`);
if (flag("--check")) process.exit(0);

// ---------- 拼 HTML ----------
const dayLabel = `${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}`;
const title = data.title ?? SLOTS[slot].title;
const edition =
  data.edition === "weekend"
    ? `周末版${data.range ? ` ${data.range}` : ""}`
    : `${dayLabel} ${WEEK[d.getUTCDay()]}${data.issue ? ` · No.${pad(data.issue)}` : ""}`;
const sources = data.sources ?? [...new Set([...all.map((i) => i.source), ...boards.map((b) => (b.key === "ph" ? "Product Hunt" : "GitHub"))].filter(Boolean))];
const pageName = (p) => (p.secs.length > 1 ? p.title : CATS[p.secs[0]?.cat ?? p.key].zh);
const pageEn = (p) => (p.secs.length > 1 ? p.en : CATS[p.secs[0]?.cat ?? p.key].en);

// 提醒标签：写清楚是哪一类事，而不是笼统的「要当心」。flag 自己写（2–4 个字），没写就按有没有 due 推断
const flagLabel = (it) => it.flag ?? (it.due ? "截止" : "留意");
const flagHtml = (it) =>
  it.watch || it.flag || it.due
    ? `<span class="flag">${it.watch || it.flag ? `<b>${esc(flagLabel(it))}</b>` : ""}${it.due ? `<i${it.due_soft ? ' class="soft"' : ""}>${esc(it.due)}</i>` : ""}</span>`
    : "";

const cardHtml = (it) => `
      <article class="card">
        <div class="num${it.watch || it.flag ? " watch" : ""}">${it.n}</div>
        <div>
          <div class="card-top">${flagHtml(it)}<span class="meta mono">${esc(it.date)} · ${esc(it.source)}</span></div>
          <h3>${rich(it.headline)}</h3>
          <p>${rich(it.body)}</p>
          <div class="take"><span class="k">对你</span><span>${rich(it.take)}</span></div>
        </div>
      </article>`;

const rowHtml = (it) => `
          <li class="row${it.watch || it.flag ? " watch" : ""}"><span class="n">${it.n}</span><div>${flagHtml(it) ? `<div class="row-flag">${flagHtml(it)}</div>` : ""}<span class="row-text">${rich(it.text)}</span></div></li>`;

const secHtml = (s, multi) => {
  const [first, ...rest] = s.items;
  const rows = isCard(first) ? rest : s.items;
  return `
    <section class="sec">
      ${multi ? `<div class="sec-head"><h2>${esc(CATS[s.cat].zh)}</h2></div>` : ""}
      ${isCard(first) ? cardHtml(first) : ""}
      ${rows.length ? `<ul class="rows">${rows.map(rowHtml).join("")}
      </ul>` : ""}
    </section>`;
};

const boardsHtml = () => `
    <section class="sec charts">
      <div class="sec-head"><h2>${esc(boardsTitle)}</h2></div>
      <div class="boards">${boards.map((b) => `
        <div class="board ${b.key}">
          <div class="board-head"><b>${esc(b.title)}</b></div>
          <ol>${b.items.map((it) => {
            // GitHub 图上只写仓库名，owner/repo 全名放在配文的链接里
            const name = b.key === "github" ? it.name.split("/").pop() : it.name;
            return `
            <li><span class="rk">${it.n}</span><div>
              <div class="bn"><span class="nm"><b>${esc(name)}</b></span>${it.metric ? `<span class="metric">${esc(it.metric)}</span>` : ""}</div>
              <p>${rich(it.text)}</p>
            </div></li>`;
          }).join("")}
          </ol>
        </div>`).join("")}
      </div>
    </section>`;

const buildLabel = data.edition === "weekend" ? "本周动手" : "今天动手";
const buildHtml = (b) => `
    <aside class="build"><img class="mark" src="assets/mark.png" alt="">
      <div class="k mono">${buildLabel}${b.tested || b.time ? ` · 实测 ${esc(b.tested ?? b.time)}` : ""}</div>
      <h4>${rich(b.title)}</h4>
      ${b.need?.length ? `<div class="need">${b.need.map((x) => `<span>${rich(x)}</span>`).join("")}</div>` : ""}
      <ol>${b.steps.map((x) => `<li><span>${rich(x)}</span></li>`).join("")}</ol>
      ${b.result || b.trap ? `<dl class="notes">${b.result ? `<div><dt>跑通的样子</dt><dd>${rich(b.result)}</dd></div>` : ""}${b.trap ? `<div><dt>别踩</dt><dd>${rich(b.trap)}</dd></div>` : ""}</dl>` : ""}
    </aside>`;

const fullFoot = `
    <footer class="foot">
      <p><b>来源</b>${sources.map((x) => `<span class="src">${esc(x)}</span>`).join(" · ")}${data.leads ? `　<b>线索</b>${esc(data.leads)}` : ""}</p>
      <div class="foot-end"><img class="logo on-light" src="assets/logo-light-plain.png" alt="UNSW BuilderSpace Society"><img class="logo on-dark" src="assets/logo-dark-plain.png" alt="UNSW BuilderSpace Society"><span class="site">builderspace.dev</span></div>
    </footer>`;

const buildPage = (() => { const m = pages.findIndex((p) => p.key === "model"); return m >= 0 ? m : 0; })();
const pageHtml = (p, i) => {
  const last = i === pages.length - 1;
  const steps = pages.map((_, j) => `<i${j === i ? ' class="on"' : ""}></i>`).join("");
  return `
  <main class="page" id="p${i + 1}">
    <header class="mast">
      <img class="mast-mark" src="assets/mark.png" alt="">
      <div class="mast-top"><img class="logo on-dark" src="assets/logo-dark-plain.png" alt="UNSW BuilderSpace"><img class="logo on-light" src="assets/logo-light-plain.png" alt="UNSW BuilderSpace"><span class="kicker">${esc(title)}<span class="sep">/</span><span class="mono">${esc(edition)}</span></span></div>
      <div class="dither" aria-hidden="true"></div>
      <div class="ghost" aria-hidden="true">${esc(pageEn(p))}</div>
      <div class="mast-main">
        <h1>${esc(pageName(p))}</h1>
        <div class="pager"><span class="cur">${i + 1}</span><span class="of">/${pages.length}</span></div>
      </div>
      <div class="steps">${steps}</div>
    </header>
    ${p.secs.map((s) => secHtml(s, p.secs.length > 1)).join("")}
    ${p.key === "product" && boards.length ? boardsHtml() : ""}
    ${i === buildPage && data.build ? buildHtml(data.build) : ""}
    ${last ? fullFoot : `<div class="end"></div>`}
  </main>`;
};

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<base href="${pathToFileURL(TEMPLATE + "/").href}">
${STYLES[style].map((f) => `<link rel="stylesheet" href="${f}">`).join("\n")}
<title>${esc(title)} ${dayLabel}</title></head>
<body class="style-${esc(style)}">${pages.map(pageHtml).join("\n")}
</body></html>`;

// ---------- 群配文 ----------
const label = (s) => plain((/\*\*(.+?)\*\*/.exec(s ?? "") ?? [])[1] ?? String(s ?? "").split(/[：:，,]/)[0]);
const lines = [`BuilderSpace ${title}｜${dayLabel} ${WEEK[d.getUTCDay()]}（${pages.length} 张图）`];
if (data.theme) lines.push(plain(data.theme));
lines.push("", "原文链接（编号和图里对应）：");
for (const p of pages) {
  for (const s of p.secs) {
    lines.push("", `【${CATS[s.cat].zh}】`);
    for (const it of s.items) {
      const name = isCard(it) ? plain(it.short ?? it.headline) : label(it.text);
      lines.push(`${it.n} ${it.due ? it.due + " " : ""}${name}`, it.url);
    }
  }
  if (p.key === "product") {
    for (const b of boards) {
      lines.push("", `【${b.title}${b.when ? ` · ${b.when}` : ""}】`);
      for (const it of b.items) lines.push(`${it.n} ${it.name}${it.metric ? `（${it.metric}）` : ""}`, it.url);
    }
  }
}

if (data.build) {
  const b = data.build;
  lines.push("", `【${buildLabel}】${plain(b.title)}${b.tested ? `（实测 ${b.tested}）` : ""}`);
  if (b.need?.length) lines.push(`需要：${b.need.map(plain).join("、")}`);
  b.steps.forEach((x, i) => lines.push(`${i + 1}. ${plain(x).replace("配文里", "下面")}`));
  if (b.copy) lines.push("", "复制这段：", b.copy);
  if (b.result) lines.push("", `跑通的样子：${plain(b.result)}`);
  if (b.trap) lines.push(`别踩：${plain(b.trap)}`);
}

// ---------- 输出 ----------
await mkdir(outDir, { recursive: true });
const base = path.join(outDir, `ai-brief-${data.date}-${slot}`);
await writeFile(`${base}.html`, html);
await writeFile(`${base}-配文.txt`, lines.join("\n") + "\n");

if (flag("--html-only")) {
  console.log(`HTML：${base}.html`);
  process.exit(0);
}

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error("没装 playwright。先在 skill 目录运行：npm install && npx playwright install chromium");
  process.exit(1);
}
const browser = await chromium.launch().catch((e) => {
  console.error(`浏览器打不开。先在 skill 目录运行：npx playwright install chromium\n${String(e.message).split("\n")[0]}`);
  process.exit(1);
});
const page = await browser.newPage({ viewport: { width: 750, height: 1200 }, deviceScaleFactor: scale });
await page.goto(pathToFileURL(`${base}.html`).href, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
const broken = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src));
if (broken.length) console.warn("! 有图片没加载出来：" + broken.join(", "));
// 排版检查：一段话最后一行只剩一两个字的，提醒改写或用 \n 手动断行
// 排版检查：按真实字体在浏览器里量，每个字段排成几行，超了直接报具体是哪一条
const layout = await page.evaluate(() => {
  const out = [];
  // 选择器 → [字段名, 最多几行]
  const rules = [
    [".card h3", "标题", 2],
    [".card p", "正文", 3],
    [".take > span:last-child", "「对你」", 1],
    [".row-text", "一行条", 2],
    [".board p", "热门榜介绍", 2],
    [".build h4", "动手标题", 1],
    [".build li", "动手步骤", 2],
    [".build dd", "跑通的样子 / 别踩", 2],
  ];
  const measure = (el) => {
    // 只量文字本身：用元素整块的边框会把多行盒子算成额外一行
    const rects = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim()) continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      rects.push(...[...r.getClientRects()].filter((x) => x.width > 0));
    }
    rects.sort((a, b) => a.top - b.top);
    const fs = parseFloat(getComputedStyle(el).fontSize);
    const lines = [];
    for (const x of rects) {
      const mid = (x.top + x.bottom) / 2;
      const l = lines.find((l) => Math.abs(l.mid - mid) < fs * 0.6);
      if (l) { l.left = Math.min(l.left, x.left); l.right = Math.max(l.right, x.right); }
      else lines.push({ mid, left: x.left, right: x.right });
    }
    return { lines, fs };
  };
  for (const [sel, name, max] of rules) {
    for (const el of document.querySelectorAll(sel)) {
      const { lines, fs } = measure(el);
      const box = el.closest(".card, .row, .board li, .build");
      const id = box?.querySelector(".num, .n, .rk")?.textContent?.trim() ?? "动手";
      const tail = el.textContent.trim().slice(-10);
      if (lines.length > max) out.push(`${id} ${name}排了 ${lines.length} 行（最多 ${max} 行）：「…${tail}」删几个字`);
      else if (lines.length >= 2) {
        const last = lines[lines.length - 1];
        if (last.right - last.left < fs * 2.6) out.push(`${id} ${name}最后一行只剩一两个字：「…${tail}」改写一下或用 \\n 断行`);
      }
    }
  }
  for (const p of document.querySelectorAll(".page")) {
    const h = p.getBoundingClientRect().height * 2;
    if (h > 3400) out.push(`第 ${p.id.slice(1)} 张高 ${Math.round(h)}px，超过一屏半（约 3400），删一两条`);
  }
  return out;
});
for (const o of layout) console.warn("! " + o);

const files = [];
for (let i = 0; i < pages.length; i++) {
  const file = `${base}-${i + 1}-${pages[i].key}.png`;
  const loc = page.locator(`#p${i + 1}`);
  await loc.screenshot({ path: file });
  const h = await loc.evaluate((el) => el.getBoundingClientRect().height);
  files.push(`${file}（${750 * scale} × ${Math.round(h * scale)}）`);
}
await browser.close();
if (!flag("--keep-html")) await unlink(`${base}.html`);

for (const f of files) console.log(`图：${f}`);
console.log(`配文：${base}-配文.txt`);

// 设了 site.auto_pr：出完图就在官网开（或更新）这一期的 PR，等审核人回复「审过了」。
// 只发工作文件夹 issues/（和设置里另加的往期文件夹）里的稿子，样刊和测试稿不发；--no-publish 跳过
const inIssues = issueDirs().some((d) => path.dirname(path.resolve(input)) === d);
if (config.site?.auto_pr && inIssues && !/-test\.json$/.test(input) && !flag("--no-publish")) {
  console.log("\n—— 发到官网等审核 ——");
  const pub = [path.join(ROOT, "scripts", "publish.mjs"), input, "--auto", "--slot", slot, "--out", outDir];
  if (opt("--config")) pub.push("--config", opt("--config"));
  const code = await new Promise((ok) => spawn(process.execPath, pub, { stdio: "inherit" }).on("close", ok));
  if (code) console.warn("! 图已经出好，但官网 PR 没开成，看上面的原因；改好后单独运行 scripts/publish.mjs");
}
