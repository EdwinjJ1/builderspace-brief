# BuilderSpace AI 早报 / 晚报

把当天的 AI 新闻做成三张手机图和一段群配文。UNSW BuilderSpace Society 在用，别的社团也能拿去用。

| AI 产品 | AI 模型 | 政策和其他 |
|---|---|---|
| ![](examples/ai-brief-2026-12-20-am-1-product.png) | ![](examples/ai-brief-2026-12-20-am-2-model.png) | ![](examples/ai-brief-2026-12-20-am-3-policy.png) |

悉尼时间 14:00 前出浅色早报（上图），之后出深色晚报（[晚报样刊](examples/ai-brief-2026-12-20-pm-1-product.png)）。

## 三步上手

### 1. 装（只做一次）

要先装好 [Node.js](https://nodejs.org) 20 或更新版本。

用 Claude Code：

```bash
git clone https://github.com/EdwinjJ1/builderspace-brief ~/.claude/skills/builderspace-brief
```

```bash
cd ~/.claude/skills/builderspace-brief && npm install && npx playwright install chromium
```

用 Codex 的，把上面两处路径换成 `~/.agents/skills/builderspace-brief`。

### 2. 出一期

新建一个文件夹放每期的东西，在里面打开 Claude Code，说：

> 做今天的 AI 日报

周末说「做这周的 AI 日报」。

AI 会自己完成这些：
- 拉昨天和今天的新闻，避开昨天写过的，打开原文核对、挑选、写稿
- 出图，机器逐条对照原文核对数字、日期和用词
- 另一个没参与写稿的 AI 再评审一遍，按原文改掉说过头、漏条件的地方

做完它会告诉你图和配文在哪：都在这个文件夹的 `out/` 里。

### 3. 发群

三张图按 1、2、3 连着发，紧接着贴配文。

就这样。下面是可选的。

## 出完图自动上官网（可选）

在你放每期的文件夹里新建 `brief.config.json`：

```json
{
  "site": {
    "repo": "~/Developer/你的官网仓库",
    "auto_pr": true,
    "auto_review": true,
    "reviewer": "你的 GitHub 用户名"
  }
}
```

之后每次出图：

1. 自动在官网仓库开一个这期的 PR，指派给你
2. 机器核对和 AI 评审都通过，就自动回复「审过了」，检查通过后合并上线
3. 没通过、评审后又改过稿、「动手」还没亲手试过：PR 停在草稿，不上线

PR 说明里附评审记录：改了什么、原文怎么说、这期最容易写错的地方。想学的时候翻一翻，不看也不耽误上线。

不想自动上线，就去掉 `auto_review`，自己在 PR 里回复「审过了」。

需要的东西：
- 电脑上的 `gh` 登录了能推官网仓库的账号
- 官网仓库有「回复审过了就合并」的工作流。BuilderSpace 的在官网仓库的 `.github/workflows/brief-approve.yml`，照抄时把里面的 `BobLee-tech` 换成你的账号

所有设置项见 [references/config.md](references/config.md)。

## 不用 AI，自己写

1. 拉线索：

```bash
node ~/.claude/skills/builderspace-brief/scripts/leads.mjs
```

打开 `out/leads-日期.md` 挑新闻。原文已经抓好放在 `out/src-日期/` 里。

2. 把 [examples/2026-12-20.json](examples/2026-12-20.json) 复制到 `issues/`，改成当天日期，照着填。每条附上原文里的一两句话（`proof`），机器靠它核对。
3. 出图：

```bash
node ~/.claude/skills/builderspace-brief/scripts/render.mjs issues/2026-12-21.json
```

怎么写看 [references/writing.md](references/writing.md)，字段看 [references/schema.md](references/schema.md)。

## 出图报错了

- `✗`：必须改，改完再出一次图
- `!`：尽量改
- 「核对 …找不到」：图上的数字、日期在你附的原文句子里找不到。照原文改稿，别去改引句
- 想只检查不出图：命令后面加 `--check`
- 想指定早报或晚报：加 `--slot am` 或 `--slot pm`

## 文件

| 路径 | 是什么 |
|---|---|
| `信息员上手.md` | 给信息员的每期做法 |
| `SKILL.md` | 给 AI 的完整流程 |
| `references/` | 怎么选、怎么写、去哪找、字段、设计、设置、评审记录 |
| `scripts/leads.mjs` | 拉新闻线索，顺手把原文抓下来 |
| `scripts/render.mjs` | 检查、出图、写配文 |
| `scripts/history.mjs` | 读往期，和昨天那期查重 |
| `scripts/verify.mjs` | 对照原文核对数字、日期和用词 |
| `scripts/review.mjs` | 独立 AI 评审：生成评审提示词，给评审结果签名 |
| `scripts/publish.mjs` | 在官网仓库开这一期的 PR |
| `template/` | 图的样式、logo、字体 |
| `examples/` | 一期完整样刊 |

## 规矩

- 每个数字都要能在原文里找到。别家早报只当线索，自己找原文、自己写
- 日报只收昨天和今天的，不和昨天那期重复；一周回顾用周末版
- 每张 2–5 条，一期最多 15 条。凑不够就少发一张
- 不写成员名字，不放 emoji 和炒作词

## 许可

代码和文档用 MIT，欢迎拿去改。两个例外：

- `template/assets/` 里的 logo 和吉祥物属于 UNSW BuilderSpace Society，拿去用请换成自己的
- 字体都是 SIL OFL 1.1，见 `template/assets/FONTS.md`

改模板、补信息源、修脚本，直接提 issue 或 PR。
