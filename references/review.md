# 评审记录 `out/review-日期-am.json`

由独立评审（没参与写稿的子代理）写，`scripts/review.mjs sign` 签名。设了 `site.auto_review` 时，它决定这期能不能自动上线。

```json
{
  "verdict": "pass",
  "items": [
    { "n": "01", "checked": "对照了价格那句和地区那句" },
    { "n": "09", "checked": "对照了拦截范围那句", "manual": "打开原网页，页头写着 Dec 18, 2026" }
  ],
  "fixed": [
    { "n": "03", "before": "免费版也能开", "after": "测试版，免费版也能开", "source": "Quick write is rolling out in beta on Free, Pro, Max, and Ultra plans.", "why": "原文是测试版" }
  ],
  "open": [],
  "lessons": ["功能「上线」先看原文是不是 beta 或 preview"],
  "issue_sha256": "签名时自动写",
  "signed_at": "签名时自动写"
}
```

| 字段 | 说明 |
|---|---|
| `verdict` | `pass` 或 `fail`。`open` 里还有问题就只能写 `fail` |
| `items` | 每条一个，`checked` 写对照了原文哪几句；机器核不了的（原文抓不到、没写日期）要写 `manual`：怎么确认的 |
| `fixed` | 评审直接改掉的：原来、改成、原文原句、为什么。会贴进官网 PR，当学习材料 |
| `open` | 没解决的问题 |
| `lessons` | 一到三句：这期最容易写错的地方 |
| `issue_sha256` | 稿子的指纹。签名之后稿子再改，就对不上，要重新评审 |

评审只按原文改稿，不改文风。评审之后写稿的人不要再改稿；要改就重新评审。
