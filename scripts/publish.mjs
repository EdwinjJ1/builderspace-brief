#!/usr/bin/env node
// 把一期放上官网：在官网仓库开一个 PR，审核人在 PR 里回复「审过了」，检查通过后自动合并上线。
// 同一期只有一个 PR：稿子改了、重出图再跑一次，就更新那个 PR。设了 site.auto_pr，出图时会自动跑。
// 「动手」还没实测的，PR 开成草稿；填好 tested、重出图后自动转成待审。
//
// 用法：node scripts/publish.mjs issues/2026-12-21.json
//         --slot am|pm（默认读 JSON 的 slot，没写就看 out/ 里出过哪一版的图）
//         --out <目录>（图在哪，默认当前文件夹的 out/）
//         --no-images（只放文字，不放三张图）
//         --dry-run（照样复制、压图、检查、提交到临时副本，但不推送、不开 PR）
//         --auto（出图时自动调用：没变化就安静退出）
//         --config <文件>（默认当前文件夹的 brief.config.json）
//
// 官网仓库写在 brief.config.json 的 site 里，见 references/config.md。
// 不动官网仓库里你正在用的那份代码：每次从远端主分支新开一个临时副本（git worktree），做完就删。
// 本地只跑官网自己的早报测试；完整检查（lint、类型、构建）交给 PR 上的 CI。

import { execFile, spawn } from "node:child_process";
import { copyFile, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { config, expand } from "./config.mjs";
import { verify } from "./verify.mjs";
import { checkReview } from "./review.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const valued = ["--slot", "--out", "--config"];
const file = args.find((a, i) => !a.startsWith("--") && !valued.includes(args[i - 1]));
const dry = flag("--dry-run");

const fail = (msg) => {
  console.error("✗ " + msg);
  process.exit(1);
};
const run = promisify(execFile);
const git = (cwd, ...a) => run("git", ["-C", cwd, ...a], { maxBuffer: 64 << 20 }).then((r) => r.stdout.trim());
// 长步骤把输出直接给用户看
const live = (cmd, a, opts = {}) =>
  new Promise((ok, no) => {
    const p = spawn(cmd, a, { stdio: "inherit", ...opts });
    p.on("error", no);
    p.on("close", (code) => (code ? no(new Error(`${cmd} ${a.join(" ")} 退出码 ${code}`)) : ok()));
  });

if (!file) fail("要说明发哪一期，例如：node scripts/publish.mjs issues/2026-12-21.json");
if (/-test\.json$/.test(file)) fail("这是测试稿（-test.json），不发到官网");

// ---------- 设置 ----------
const site = config.site;
if (!site?.repo)
  fail(
    "还没设官网仓库。在工作文件夹的 brief.config.json 里写：\n" +
      '  "site": { "repo": "~/Developer/Bulidspace" }\n' +
      "  说明见 references/config.md。不发官网的话不用管这一步。",
  );
const repo = expand(site.repo);
const dir = site.dir ?? "src/content/briefs";
const base = site.branch ?? "main";
const remote = site.remote ?? "origin";
if (!(await stat(path.join(repo, ".git")).catch(() => null))) fail(`${repo} 不是 git 仓库，检查 brief.config.json 的 site.repo`);

// ---------- 这一期 ----------
const data = JSON.parse(await readFile(file, "utf8").catch((e) => fail(`读不了 ${file}：${e.message}`)));
if (!/^\d{4}-\d\d-\d\d$/.test(data.date ?? "")) fail(`${file} 里没有 date，或者不是 2026-12-21 这种格式`);
// 动手没实测：照样开 PR 给审核人先看，但开成草稿，审核人回复「审过了」也不会合并
const untested = Boolean(data.build && !data.build.tested);

const outDir = path.resolve(opt("--out", "out"));
const shots = (await readdir(outDir).catch(() => [])).filter((f) => f.startsWith(`ai-brief-${data.date}-`) && f.endsWith(".png"));
const slotsWithImages = [...new Set(shots.map((f) => f.slice(`ai-brief-${data.date}-`.length, -4).split("-")[0]))].filter((s) => s === "am" || s === "pm");
const slot = opt("--slot") ?? data.slot ?? (slotsWithImages.length === 1 ? slotsWithImages[0] : null);
if (slot !== "am" && slot !== "pm")
  fail(
    slotsWithImages.length > 1
      ? "out/ 里早报晚报的图都有，加 --slot am 或 --slot pm 说明发哪一版"
      : `out/ 里没有 ${data.date} 的图，不知道是早报还是晚报。先出图，或者加 --slot am / --slot pm`,
  );
if (data.slot && data.slot !== slot) fail(`JSON 里写的是 ${data.slot}，命令里是 ${slot}，两个要一致`);
const id = `${data.date}-${slot}`;
const label = `${data.date.slice(5).replace("-", "/")} ${slot === "am" ? "早报" : "晚报"}`;

// 先按模板的规矩检查一遍，有 ✗ 就停
console.log(`检查 ${file} …`);
await live(process.execPath, [path.join(ROOT, "scripts", "render.mjs"), file, "--check", "--slot", slot]).catch(() =>
  fail("上面有 ✗，改完再发"),
);

// 原文依据核对：机器能确定的问题必须先改掉；核不了的列进 PR 让审核人看
console.log("核对原文依据 …");
const checked = await verify(data, { outDir });
if (checked.problems.length) {
  for (const p of checked.problems) console.error(`✗ ${p.n} ${p.title}：${p.msg}`);
  fail(`原文核对有 ${checked.problems.length} 处问题，改完重出图再发`);
}
console.log(`  ${checked.total} 条都附了原文依据，${checked.total - new Set(checked.manual.map((m) => m.n)).size} 条机器核过${checked.manual.length ? `，${new Set(checked.manual.map((m) => m.n)).size} 条要人看` : ""}`);

// 自动评审（site.auto_review）：评审记录和这份稿子对得上、结论通过，才自动上线；不然 PR 先是草稿
const autoReview = Boolean(site.auto_review);
const rv = autoReview ? await checkReview(file, data, { outDir, slot }) : null;
if (autoReview) console.log(rv.ok ? `自动评审：通过，改了 ${(rv.review.fixed ?? []).length} 处` : `自动评审：${rv.why}。PR 先开成草稿`);
const draft = untested || (autoReview && !rv.ok);

// 三张图：要么三张都有、而且比稿子新，要么不放
let images = [];
if (!flag("--no-images")) {
  images = shots.filter((f) => f.startsWith(`ai-brief-${id}-`)).sort();
  const jsonTime = (await stat(file)).mtimeMs;
  if (images.length !== 3)
    fail(`out/ 里 ${id} 的图有 ${images.length} 张，官网要三张。先出图：node ${path.join(ROOT, "scripts", "render.mjs")} ${file} --slot ${slot}；只发文字就加 --no-images`);
  for (const f of images)
    if ((await stat(path.join(outDir, f))).mtimeMs < jsonTime) fail(`${f} 比稿子旧，稿子改过之后还没重出图。先重出一遍再发`);
}

// ---------- 官网仓库的临时副本 ----------
console.log(`\n从 ${remote}/${base} 拉最新的官网代码 …`);
await git(repo, "fetch", "--quiet", remote, base).catch((e) => fail(`拉不下来官网仓库：${e.stderr || e.message}`));
const tmp = await mkdtemp(path.join(os.tmpdir(), "brief-publish-"));
// 同一期固定一条分支，重发就覆盖它，PR 跟着更新。本地分支只在临时副本里用，用完删掉
const branch = `brief/${id}`;
const local = `brief-publish/${id}-${process.pid}`;
await git(repo, "worktree", "add", "--quiet", "-b", local, tmp, `${remote}/${base}`);
const cleanup = async () => {
  await git(repo, "worktree", "remove", "--force", tmp).catch(() => {});
  await git(repo, "branch", "-D", local).catch(() => {}); // 推上去的分支在远端，本地这条不用留
};

try {
  const dest = path.join(tmp, dir);
  if (!(await stat(dest).catch(() => null))) throw new Error(`官网仓库里没有 ${dir}，检查 brief.config.json 的 site.dir`);
  // 换一版图时，旧图先删掉（比如这期改成只发文字）
  for (const f of await readdir(dest)) if (f.startsWith(`ai-brief-${id}-`) && f.endsWith(".png")) await rm(path.join(dest, f));
  await copyFile(file, path.join(dest, `${id}.json`));

  if (images.length) {
    let sharp;
    try {
      ({ default: sharp } = await import("sharp"));
    } catch {
      throw new Error(`压图要用 sharp。到 ${ROOT} 运行 npm install`);
    }
    // 和官网现有的图一样：8 位调色板 PNG，一张两三百 KB
    for (const f of images) {
      const to = path.join(dest, f);
      await sharp(path.join(outDir, f)).png({ palette: true, quality: 90, effort: 10, compressionLevel: 9 }).toFile(to);
      const [a, b] = [(await stat(path.join(outDir, f))).size, (await stat(to)).size];
      console.log(`  ${f}：${Math.round(a / 1024)} KB → ${Math.round(b / 1024)} KB`);
    }
  }

  await git(tmp, "add", "-A", dir);
  const changed = (await git(tmp, "diff", "--cached", "--name-status")).split("\n").filter(Boolean);
  if (!changed.length) {
    console.log(`\n官网上的 ${id} 已经是这一版，不用再发。`);
    if (flag("--auto")) console.log("（官网 PR 不用更新）");
    await cleanup();
    process.exit(0);
  }
  const isNew = changed.some((l) => l.startsWith("A") && l.endsWith(`${id}.json`));
  console.log(`\n${isNew ? "新的一期" : "更新已经上线的一期"}：\n${changed.map((l) => "  " + l.replace("\t", " ")).join("\n")}`);

  // 官网自己的早报测试：文件名、日期、链接、编号、三张图
  console.log("\n跑官网的早报测试 …");
  try {
    await live("pnpm", ["install", "--frozen-lockfile", "--prefer-offline", "--silent"], { cwd: tmp });
  } catch (e) {
    throw new Error(`官网的依赖装不上（${e.code === "ENOENT" ? "没装 pnpm" : e.message}）。装好 pnpm 再试`);
  }
  await live("pnpm", ["exec", "vitest", "run", "src/lib/briefs.test.ts"], { cwd: tmp }).catch(() => {
    throw new Error("官网的早报测试没过，看上面哪一条失败");
  });

  const what = isNew ? "加一期" : "更新";
  await git(tmp, "commit", "--quiet", "-m", `AI 早报：${what} ${label}`);
  if (dry) {
    console.log(`\n试跑完成：检查都过了，没有推送，也没开 PR。去掉 --dry-run 就会正式开 PR。`);
    await cleanup();
    process.exit(0);
  }

  const env = { ...process.env };
  if (site.gh_user) {
    const tok = await run("gh", ["auth", "token", "--user", site.gh_user]).catch(() => null);
    if (tok) env.GH_TOKEN = tok.stdout.trim();
    else console.warn(`! gh 里没有登录 ${site.gh_user}，用 gh 当前的账号开 PR`);
  }
  const gh = (...a) =>
    run("gh", a, { cwd: tmp, env }).then((r) => r.stdout.trim(), (e) => Promise.reject(new Error((e.stderr || e.message).trim())));
  const open = JSON.parse(
    await gh("pr", "list", "--head", branch, "--state", "open", "--json", "number,url,isDraft").catch((e) => {
      throw new Error(`用 gh 查不了官网的 PR：${e.message}\n  先装好 gh 并登录（gh auth login）`);
    }),
  )[0];

  console.log(`\n推送 ${branch} …`);
  // 这条分支只放这一期，每次都从最新主分支重做，所以直接覆盖
  await live("git", ["-C", tmp, "push", "--quiet", "--force", remote, `HEAD:refs/heads/${branch}`]).catch(() => {
    throw new Error("推送失败。确认你对官网仓库有写权限，没有就找技术负责人");
  });

  const counts = ["product", "model", "policy", "other"].map((k) => (data[k] ?? []).length);
  const reviewer = site.reviewer;
  // 机器核不了的几条（原文抓不到、原文没写日期），列出原文链接让审核人点开对照
  const reviewSection = (r) => {
    if (!r.ok) return ["## 自动评审", "", `还没通过：${r.why}。评审通过、重新发布后，这里会更新并自动上线。`, ""];
    const v = r.review;
    const q = (s) => String(s ?? "").replace(/\n/g, " ");
    return [
      "## 自动评审：通过",
      "",
      "评审是一个没参与写稿的 AI，对照原文逐条看过。下面是它找到并改掉的地方，想学写早报的可以看看。",
      "",
      ...(v.fixed?.length
        ? v.fixed.flatMap((f) => [`**${f.n}** ${q(f.why)}`, `- 原来：${q(f.before)}`, `- 改成：${q(f.after)}`, `- 原文：${q(f.source)}`, ""])
        : ["这期没有要改的地方。", ""]),
      ...(v.lessons?.length ? ["**这期最容易写错的**", "", ...v.lessons.map((l) => `- ${q(l)}`), ""] : []),
      ...(v.items?.some((x) => x.manual) ? ["**机器核不了、评审亲自确认的**", "", ...v.items.filter((x) => x.manual).map((x) => `- ${x.n}：${q(x.manual)}`), ""] : []),
    ];
  };
  const toCheck = checked.manual.map((m) => `- [ ] ${m.n} ${m.title}：${m.why}。${m.url}`);
  const body = [
    `${isNew ? "新的一期" : "更新"}：${label}${data.edition === "weekend" ? `（周末版 ${data.range ?? ""}）` : ""}`,
    "",
    `- 新闻 ${counts.reduce((a, b) => a + b, 0)} 条：产品 ${counts[0]}、模型 ${counts[1]}、政策 ${counts[2]}、其他 ${counts[3]}`,
    `- 三张图：${images.length ? "有，已压缩" : "没放"}`,
    `- 动手：${!data.build ? "没有" : untested ? "**还没实测**，所以是草稿。照着做一遍、填好 tested、重出图，这里会自动更新并转成待审" : `有，实测 ${data.build.tested}`}`,
    ...(autoReview ? [`- 上线方式：自动评审${rv.ok ? "已通过，会自动回复「审过了」上线" : "还没通过"}；人工也可以随时在这里回复「审过了」或提意见`] : []),
    "",
    ...(autoReview ? reviewSection(rv) : []),
    autoReview ? "## 想自己再看一眼的话" : "## 审核",
    "",
    "预览：下面 Vercel 评论里的链接，打开后进 `/learn/ai-brief/" + id + "`。三张图在本 PR 的文件里。",
    "",
    `机器已核对：${checked.total} 条都附了原文原句，图上的数字、价格、日期都能在原句里找到，「开源」「免费」「所有」这类词有原文支撑，媒体报道都写了「据」。`,
    "",
    ...(toCheck.length ? ["要你对照原文看的：", "", ...toCheck, ""] : []),
    "机器看不出来、请你看的：",
    "",
    "- [ ] 有没有漏掉重要条件（套餐、地区、年龄、许可证限制、预览版）",
    "- [ ] 标题和「对你」有没有说过头",
    "- [ ] 动手有人做过，实测用时属实",
    "- [ ] 没有成员名字、没确认的合作方、作业代写相关内容",
    "",
    `没问题就在这里回复 **审过了**${reviewer ? `（只认 @${reviewer}）` : ""}，检查通过后自动合并，几分钟后上线。要改就直接说哪里不对，改完重出图会更新这个 PR。`,
    "",
    "发布前已过：早报模板的检查、官网的早报测试。lint、类型和构建看 CI。",
    "",
    "由 builderspace-brief 的 scripts/publish.mjs 生成。",
  ].join("\n");
  const bodyFile = path.join(tmp, "..", `brief-pr-${id}-${process.pid}.md`);
  await writeFile(bodyFile, body);
  const title = `AI 早报：${what} ${label}`;
  let url;
  try {
    if (open) {
      await gh("pr", "edit", String(open.number), "--title", title, "--body-file", bodyFile);
      if (open.isDraft && !draft) await gh("pr", "ready", String(open.number));
      if (!open.isDraft && draft) await gh("pr", "ready", String(open.number), "--undo");
      url = open.url;
      console.log(`\n更新了原来的 PR：${url}`);
    } else {
      const extra = [...(draft ? ["--draft"] : [])];
      url = await gh("pr", "create", "--base", base, "--head", branch, "--title", title, "--body-file", bodyFile, ...extra);
      console.log(`\n开了 PR：${url}`);
      // 指派给审核人，GitHub 会通知；开 PR 的就是审核人自己时，GitHub 不让请自己审，只指派
      if (reviewer) {
        await gh("pr", "edit", url, "--add-assignee", reviewer).catch((e) => console.warn(`! 没能指派给 ${reviewer}：${e.message}`));
        const me = await gh("api", "user", "--jq", ".login").catch(() => "");
        if (me.toLowerCase() !== reviewer.toLowerCase())
          await gh("pr", "edit", url, "--add-reviewer", reviewer).catch((e) => console.warn(`! 没能请 ${reviewer} 审：${e.message}`));
      }
    }
  } catch (e) {
    throw new Error(`分支推上去了，但 PR 没弄好：${e.message}\n  可以到 GitHub 上手动给 ${branch} 开 PR`);
  } finally {
    await rm(bodyFile, { force: true });
  }
  // 自动评审通过：用发布账号回复「审过了」，官网的 brief-approve 等检查通过后合并（分支、目录、提交的护栏都在那边）
  if (autoReview && rv.ok && !untested) {
    await gh("pr", "comment", url, "--body", `审过了（自动评审通过，改了 ${(rv.review.fixed ?? []).length} 处，评审记录见 PR 说明）`).then(
      () => console.log("自动评审通过，已回复「审过了」：检查通过后自动合并上线。"),
      (e) => console.warn(`! 没能回复「审过了」：${e.message}。到 PR 里手动回复一句就会上线`),
    );
  } else
    console.log(
      untested
        ? "动手还没实测，PR 是草稿。实测后填好 tested、重出图，就会转成待审。"
        : autoReview
          ? "等自动评审通过后重新发布，就会自动上线。"
          : `等审核人在 PR 里回复「审过了」，检查通过后自动合并上线。`,
    );
  await cleanup();
} catch (e) {
  await cleanup();
  fail(e.message);
}
