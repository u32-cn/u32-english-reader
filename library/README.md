# 资料库规范（en-reader library v1 / v2）

资料库就是**一份 JSON 索引文件的可访问网址**。前端只认这个网址，不关心它放在 GitHub、对象存储还是本机目录。

本目录 `library.json` 是可直接参考的完整示例。

## 结构

三级固定：**系列 → 书 → 文章**。阅读器的浏览窗口在它前面再加一层「资料库」，构成四级树，因此一个库内部不必再写库名层级。

```json
{
  "name": "U32示例资料库",
  "description": "可选，一句话说明",
  "series": [
    {
      "name": "每日新闻",
      "books": [
        {
          "name": "2026年11月",
          "articles": [
            { "title": "Small Robots, Big Farms", "level": "B1", "file": "articles/small-robots-big-farms.json" }
          ]
        }
      ]
    }
  ]
}
```

## 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `name` | 否 | 资料库名称，缺省显示「未命名资料库」 |
| `description` | 否 | 一句话说明，仅作文档用途 |
| `series` | **是** | 非空数组，系列层 |
| `series[].name` | **是** | 系列名 |
| `series[].books` | 否 | 书层数组，缺省视为该系列无书 |
| `books[].name` | **是** | 书名 |
| `books[].articles` | 否 | 文章层数组 |
| `articles[].title` | 否 | 文章标题，缺省用 `file` 原样显示 |
| `articles[].level` | 否 | 难度标签，如 `A2` `B1` `B2`，只用于展示 |
| `articles[].file` | **是** | 文章 JSON 的路径，相对索引文件所在 URL 解析 |

## v2：分层索引

文章很多时不要把三级全写进一个 `library.json`。v2 只保留系列列表，每级各自存自己的列表，展开时按需 fetch。

```json
{
  "name": "U32官方资料库",
  "version": 2,
  "series": [
    {
      "name": "中国古典名著",
      "index": "library/chinese-classics/index.json",
      "bookCount": 1,
      "articleCount": 108
    }
  ]
}
```

- 系列索引（`series[].index` 指向）：`{ "name": "…", "books": [ { "name": "…", "index": "journey-to-the-west/index.json", "articleCount": 108 } ] }`
- 书索引（`books[].index` 指向）：`{ "name": "…", "articles": [ { "title": "…", "level": "A2", "file": "ep001.json" } ] }`
- `index` / `file` 都相对**所在索引文件**解析；`bookCount` / `articleCount` 只用于展示数量，建议由脚本生成。
- 浏览器展开系列/书时才读取下一层；搜索时会拉取所有索引（不拉正文）。v1 全量索引仍完全兼容。

## title 命名规范

`title` 是唯一显示给读者的名字，编号必须写在 `title` 里，不能只靠文件名。

| 文章类型 | 格式 | 例子 |
|---|---|---|
| 课程 | `L<课号>-<名称>`，连字符两侧不留空格 | `L1-私人谈话（A private conversation）` |
| 新闻 | `<YYYYMMDD> <名称>`，日期与名称之间一个空格 | `20261206 Nvidia Is Late With a Key Report` |
| 普通文章（自身无编号） | `<系列序>.<书序>.<文章序> <名称>`，三级均从 1 起 | `1.2.1 The Lost Umbrella` |
| 作品自带章号/回目 | `第<章号>章 <名称>`，沿用作品原来的数字写法 | `第一章 石猴出世` |

规则：

1. 课号、章号一律取源编号，不重排、不补空；NCE 第一册是跳号，就照原号 `L1` `L3` `L5`…
2. 多级序号对应索引里的位置：系列第几 → 书第几 → 文章第几，都从 1 起算。
3. **同一部作品内数字写法必须统一**，不得中文数字与阿拉伯数字混用；西游记统一中文数字（第一章 … 第一百零八章）。
4. 同日多条新闻日期相同，靠索引顺序区分，`title` 不再加额外序号。
5. 规范只约束索引里的 `title`，正文 JSON 的 `title` 保持原样。

## 三条硬规则

1. **文章格式沿用 [schema.md](../schema.md)**：索引只描述目录结构，不描述文章内容，工具不改写文章。
2. **`file` 相对索引文件解析**：`library.json` 在 `https://x.com/lib/library.json`，`file: "a/b.json"` 即 `https://x.com/lib/a/b.json`；也允许写绝对 URL。
3. **索引与文章都必须可跨域读取**：网页直接 fetch，服务器需返回 `Access-Control-Allow-Origin: *`。GitHub raw、GitHub Pages、对象存储都满足。

## 工具侧的校验行为

- 索引：根节点必须是对象，`series` 必须是非空数组，系列与书必须有 `name`；缺 `file` 的条目直接跳过，不报错。
- 文章：载入时校验 `sentences` 非空、每句有 `en`，与手动载入同一套规则。
- 索引读取失败（404 / 跨域 / 非 JSON）会在弹窗内与右上提示中说明原因，不会静默空白。

## 最小可跑示例

```json
{
  "name": "我的库",
  "series": [
    { "name": "短篇", "books": [ { "name": "第一册", "articles": [ { "title": "Demo", "file": "demo.json" } ] } ] }
  ]
}
```
