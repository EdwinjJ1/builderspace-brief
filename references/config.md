# 自己的设置 `brief.config.json`

不写也能用，默认是 UNSW BuilderSpace 的设置。想改的话，在**自己的工作文件夹**里放一个 `brief.config.json`（和 `issues/`、`out/` 同级），不用动 skill 目录，以后 `git pull` 更新模板也不会冲突。

```json
{
  "timezone": "Australia/Melbourne",
  "site": { "repo": "~/Developer/club-site", "auto_pr": true, "auto_review": true, "reviewer": "club-lead" },
  "issues": ["~/OneDrive/AI日报/issues"],
  "sources": {
    "off": ["UNSW 学生页：作业里怎么用 AI", "UNSW 教学页：考核里的 AI"],
    "add": {
      "rss": [{ "name": "本校新闻", "url": "https://example.edu/news/rss.xml", "tag": "政策", "filter": "\\bAI\\b", "max": 5 }],
      "watch": [{ "name": "本校 AI 规定", "url": "https://example.edu/ai-policy" }]
    }
  }
}
```

| 字段 | 说明 |
|---|---|
| `timezone` | 日期、时间窗口和早报 / 晚报都按这个时区算，默认 `Australia/Sydney` |
| `issues` | 另外的往期文件夹，可以写几个。**几个人轮流做时**，把共用文件夹（OneDrive、iCloud、Google Drive 都行）写在这里，别人用过的新闻也会标〔已用〕，和昨天查重也靠它。每期发完把 JSON 放进去，不然第二天查不了重 |
| `site` | 发到官网用，不发官网就不写，见下 |
| `sources.off` | 不要的源，名字照抄 `scripts/sources.json` 里的 `name` |
| `sources.add` | 加自己的源，格式和 `scripts/sources.json` 一样，可以写 `rss`、`sitemap`、`list`、`watch`、`ghLatest` |

`rss` 最省事，先找网站有没有 RSS。没有的话：`sitemap` 看网站地图里最近更新的页面，`watch` 盯一个没有日期的规定页，正文变了才提醒。

## 发到官网 `site`

写了 `"auto_pr": true`，出完图就自动在官网开这一期的 PR，指派给审核人；审核人在 PR 里回复「审过了」，检查通过后自动合并上线。没写就手动运行 `node <skill 目录>/scripts/publish.mjs issues/2026-12-21.json`，先加 `--dry-run` 试一遍，只检查、不推送。

| 字段 | 说明 |
|---|---|
| `repo` | 本机官网仓库的位置，必填 |
| `dir` | 每期放在哪，默认 `src/content/briefs` |
| `branch` / `remote` | 从哪条分支开 PR，默认 `origin` 的 `main` |
| `auto_pr` | `true`：出图后自动开 PR。只发工作文件夹 `issues/` 里的稿子，样刊和测试稿不发；出图时加 `--no-publish` 跳过 |
| `auto_review` | `true`：不等人审。独立 AI 评审签好、结论通过，就用发布账号回复「审过了」自动上线；PR 里附评审记录。官网的自动合并只认写在工作流里的账号，发布账号（`gh_user`）要是它 |
| `reviewer` | 审核人的 GitHub 用户名：PR 指派给他，别人开的 PR 也会请他审 |
| `gh_user` | `gh` 登录了几个 GitHub 账号时，用哪个开 PR |

它会做这些：

- 先按模板检查一遍，再核对每条的原文依据（`proof`），有问题就不发；测试稿不发
- 同一期只开一个 PR：改稿后重出图，更新的是原来那个
- 「动手」没写 `tested` 的，PR 开成草稿，审核人回复也不会合并；填好实测、重出图，自动转成待审
- PR 里列出带数字和只有媒体报道的条目，附原文链接，审核人点开对照
- 三张图要齐，而且比稿子新，压成两三百 KB；只发文字加 `--no-images`
- 从远端主分支开一个临时副本，不碰你正在用的那份官网代码，做完就删
- 跑官网自己的早报测试；lint、类型和构建交给 PR 上的 CI
- 已经上线的一期再发一次，就是更新那一期

要对官网仓库有写权限，还要装好 `pnpm` 和 `gh`。「审过了」自动合并靠官网仓库的 `.github/workflows/brief-approve.yml`，里面写死了只认谁的回复，换审核人要改那个文件。

Product Hunt 的 token 不写在这里，设成环境变量 `PRODUCT_HUNT_TOKEN`，免得不小心发出去。

别的社团用：关掉 UNSW 和澳洲的源，换成自己的；`template/assets/` 里的 logo 和吉祥物不在 MIT 许可内，要换成自己的，页脚网址在 `scripts/render.mjs` 里改。
