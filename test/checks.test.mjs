// 核对和查重的规则。运行：npm test（不联网，几秒钟）
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { sameUrl } from "../scripts/history.mjs";
import { original } from "../scripts/page.mjs";
import { verify } from "../scripts/verify.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILLER = "Filler text about nothing in particular. ".repeat(20);
let tmp;
before(async () => (tmp = await mkdtemp(path.join(os.tmpdir(), "brief-test-"))));
after(() => rm(tmp, { recursive: true, force: true }));
const fresh = () => mkdtemp(path.join(tmp, "t-"));
const node = (cwd, ...args) => new Promise((ok) => execFile(process.execPath, args, { cwd }, (e, out, err) => ok({ code: e?.code ?? 0, out, err })));
// 存一份原文，hours 是多久以前抓的
const save = async (outDir, name, url, text, hours = 0) => {
  const file = path.join(outDir, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `标题\n${url}\n\n${text}`);
  const at = new Date(Date.now() - hours * 36e5);
  await utimes(file, at, at);
};

describe("数字和用词核对", () => {
  const url = "https://example.com/a";
  const check = async (text, proof, more = {}, page = proof, date = "2026-12-27") => {
    const outDir = await fresh();
    await save(outDir, "src-2026-12-27/01.txt", url, page);
    return verify({ date, product: [{ url, text, proof: [proof], ...more }] }, { outDir, fetchMissing: false });
  };
  for (const [text, proof] of [
    ["融资 1 亿美元", "raised 100 million dollars"],
    ["上下文 100 万 tokens", "a 1M token context"],
    ["参数 30B", "a 30-billion-parameter dense model"],
    ["参数 3.6 万亿", "a 3.6T parameter model"],
    ["参数 3.6T", "3.6 trillion parameters"],
    ["融资 1.1 亿", "raised $108 million"],
    ["涨了 108M", "108.2M users"],
    ["55MW", "a 55-megawatt facility"],
    ["高 5 米", "about 5 m tall"],
    ["2.5 万人", "25,000 people"],
    ["输入 1.50 美元", "$1.50 per million input tokens"],
    ["客服 24/7 在线", "support is available 24/7. Dec 20, 2026"],
  ])
    it(`通过：${text} ← ${proof}`, async () => assert.deepEqual((await check(text, proof)).problems, []));
  for (const [text, proof] of [
    ["融资 100 亿美元", "raised 100 million dollars"],
    ["参数 30M", "30B parameters"],
    ["上下文 1M", "500,000 tokens"],
    ["用户 1 亿", "140 million users"],
    ["来了 5 万人", "5 people joined"],
    ["输入 1.60 美元", "$1.50 per million input tokens"],
    ["已开源", "weights under a custom license"],
  ])
    it(`拦住：${text} ← ${proof}`, async () => assert.equal((await check(text, proof)).problems.length, 1));

  it("发布日期按悉尼时间写，原文是前一天也对", async () => {
    const r = await check("上线", "now available to everyone", { date: "12/26" }, "now available to everyone. December 25, 2026");
    assert.deepEqual([r.problems, r.manual], [[], []]);
  });
  it("3/1 的前一天，平年是 2/28", async () => {
    const r = await check("上线", "now available to everyone", { date: "3/1" }, "now available to everyone. February 28, 2027", "2027-03-01");
    assert.deepEqual([r.problems, r.manual], [[], []]);
  });
  it("网页标注的发布时间对不上，拦住", async () => {
    const r = await check("上线", "now available to everyone", { date: "12/26" }, "网页标注的发布时间：2026-12-18\nnow available to everyone");
    assert.match(r.problems[0].msg, /网页标注的是 2026-12-18/);
  });
  it("一行条找不到发布日期，交给人看", async () => {
    const r = await check("上线", "now available to everyone", { date: "12/26" }, "now available to everyone. March 3, 2026");
    assert.deepEqual([r.problems.length, r.manual.length], [0, 1]);
  });
});

describe("原文缓存", () => {
  const LINE = "gpt-5 will be shut down on January 30, 2027.";
  let srv, base, hits, down;
  before(async () => {
    srv = http.createServer((req, res) => {
      hits++;
      if (down) res.statusCode = 500;
      res.end(req.url === "/dated" ? `<html><head><meta property="article:published_time" content="2026-12-25T18:00:00Z"></head><body><p>${FILLER}</p></body></html>` : `<html><body><p>${LINE}</p><p>${FILLER}</p></body></html>`);
    });
    await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${srv.address().port}`;
  });
  after(() => srv.close());
  const run = async (files, isDown = false) => {
    const outDir = await fresh();
    for (const [name, text, hours] of files) await save(outDir, name, `${base}/a`, text, hours);
    [hits, down] = [0, isDown];
    const r = await verify({ product: [{ url: `${base}/a`, text: "1/30 下线", proof: [LINE] }] }, { outDir });
    return [r.problems.length, r.manual.length, hits];
  };
  it("超过一天的重新抓", async () => assert.deepEqual(await run([["src-check/a.txt", FILLER, 48]]), [0, 0, 1]));
  it("存过几份的用最新的，不重抓", async () => assert.deepEqual(await run([["src-check/a.txt", FILLER, 3], ["src-2026-12-27/01.txt", LINE, 1]]), [0, 0, 0]));
  it("引句对不上时抓最新的再判", async () => assert.deepEqual(await run([["src-2026-12-27/01.txt", FILLER, 1]]), [0, 0, 1]));
  it("旧的过期、网站又打不开，交给人看", async () => assert.deepEqual(await run([["src-check/a.txt", LINE, 48]], true), [0, 1, 1]));
  it("网页标注的时间换成悉尼时间", async () => {
    down = false;
    assert.match(await original({ url: `${base}/dated` }), /^网页标注的发布时间：2026-12-25 18:00:00Z，悉尼时间 2026-12-26 05:00\n/);
  });
});

describe("日报只收昨天和今天，不和昨天重复", () => {
  const at = (x) => `https://example.com/${x}`;
  const row = (x, date) => ({ url: at(x), text: "**标题**：内容", ...(date ? { date } : {}) });
  const issue = (date, slot, ...product) => ({ date, ...(slot ? { slot } : {}), product });
  const YEST = { "2026-12-26-am": issue("2026-12-26", "am", row("old", "12/26"), row("log#a", "12/26")) };
  const check = async (data, past, { name = `${data.date}-am`, slot = "am" } = {}) => {
    const dir = await fresh();
    await mkdir(path.join(dir, "issues"));
    for (const [f, d] of Object.entries({ ...past, [name]: data })) await writeFile(path.join(dir, "issues", `${f}.json`), JSON.stringify(d));
    const { err } = await node(dir, path.join(ROOT, "scripts", "render.mjs"), `issues/${name}.json`, "--check", "--no-verify", "--slot", slot);
    const lines = err.split("\n");
    return { errors: lines.filter((l) => l.startsWith("✗")), warns: lines.filter((l) => /没找到昨天|同一个网页/.test(l)) };
  };
  const D = "2026-12-27";
  const cases = [
    ["昨天和今天的都收", issue(D, "am", row(1, "12/26"), row(2, "12/27")), YEST, 0, 0],
    ["前天的拦住", issue(D, "am", row(1, "12/25"), row(2, "12/27")), YEST, 1, 0],
    ["明天的拦住", issue(D, "am", row(1, "12/28"), row(2, "12/27")), YEST, 1, 0],
    ["没写日期的拦住", issue(D, "am", row(1), row(2, "12/27")), YEST, 1, 0],
    ["和昨天同一个链接的拦住", issue(D, "am", row("old?utm_source=x", "12/26"), row(2, "12/27")), YEST, 1, 0],
    ["同一页的不同锚点只提醒", issue(D, "am", row("log#b", "12/27"), row(2, "12/27")), YEST, 0, 1],
    ["没有昨天那期就提醒", issue(D, "am", row(1, "12/26"), row(2, "12/27")), {}, 0, 1],
    ["周末版不查", { ...issue(D, "am", row("old"), row(2, "12/22")), edition: "weekend" }, YEST, 0, 0],
    ["周一不放宽", issue("2026-12-28", "am", row(1, "12/26"), row(2, "12/28")), { "2026-12-27-am": issue(D, "am", row(9, "12/27")) }, 1, 0],
    ["跨年", issue("2027-01-01", "am", row(1, "12/31"), row(2, "1/1")), { "2026-12-31-am": issue("2026-12-31", "am", row(9, "12/31")) }, 0, 0],
    ["晚报和当天早报重复的拦住", issue(D, "pm", row("m", "12/27"), row(2, "12/27")), { ...YEST, "2026-12-27-am": issue(D, "am", row("m", "12/27")) }, 1, 0, { name: "2026-12-27-pm", slot: "pm" }],
    ["-am 的稿子下午出图，不和自己重复", issue(D, null, row(1, "12/26"), row(2, "12/27")), YEST, 0, 0, { slot: "pm" }],
  ];
  for (const [name, data, past, errors, warns, opts] of cases)
    it(name, async () => {
      const r = await check(data, past, opts);
      assert.equal(r.errors.length, errors, r.errors.join("\n"));
      assert.equal(r.warns.length, warns, r.warns.join("\n"));
    });
  it("链接比较：跟踪参数不管，id 参数要管", () => {
    assert.ok(sameUrl("https://www.a.com/x/?utm_source=b", "http://a.com/x"));
    assert.ok(!sameUrl("https://a.com/forum?id=1", "https://a.com/forum?id=2"));
  });
});

it("skill 目录是软链接时，评审提示词照样打印，带上昨天写过的", async () => {
  const dir = await fresh();
  await symlink(ROOT, path.join(dir, "skill"), "junction");
  await mkdir(path.join(dir, "issues"));
  const one = (date, day, text) => JSON.stringify({ date, slot: "am", product: [{ url: "http://127.0.0.1:9/x", text, date: day }] });
  await writeFile(path.join(dir, "issues", "2026-12-26-am.json"), one("2026-12-26", "12/26", "**昨天的事**：x"));
  await writeFile(path.join(dir, "issues", "2026-12-27-am.json"), one("2026-12-27", "12/27", "**今天的事**：x"));
  const { out } = await node(dir, "skill/scripts/review.mjs", "prompt", "issues/2026-12-27-am.json", "--slot", "am");
  assert.match(out, /只收 12\/26 和 12\/27/);
  assert.match(out, /昨天那期写过：\n {3}- 昨天的事/);
});
