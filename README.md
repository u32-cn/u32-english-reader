# U32 · 英语阅读器

把一个 JSON 变成可逐句朗读、逐词查义的英语阅读页。JSON 由你用 AI 生成，工具本身不解析、不改写文章。

启动：浏览器打开线上网页 http://u32-english-reader.u32.cn/ ；本地/离线部署时双击 `index.html` 同样可用，无需安装、无需联网。

<a href="assets/help/8.jpg" target="_blank" rel="noopener"><img src="assets/help/8.jpg" width="640" alt="阅读页与音色列表示例"></a>

## 特点

- **只用浏览器**：无后端、无构建；Markdown 渲染依赖已内置本地，不请求外网，线上网页直接用，本地部署双击 `index.html` 就能用
- **逐句朗读**：Web Speech 朗读整句，朗读时逐词高亮
- **逐句音频**：JSON 里带 `audio` 时直接播该句 mp3（语速可调、变速不重播），没有或播放失败自动回退系统语音；「有音频时用音频朗读」默认开启，可关
- **读音替换**：JSON 里可写 `pronunciation` 表，把人名地名换成英文读音拼写再朗读（如 `wukong → "woo kong"`），正文显示不变，高亮位置不受影响
- **听力遮挡**：顶栏「遮挡」用磨玻璃盖住英文，译文不受影响，状态自动记住；遮挡时点单个单词仍可发音（只出声，不弹词卡、不暴露拼写）
- **音色与语速可调**：顶栏「音色」里选系统英语语音、拖动语速（0.5×–2.0×），设置自动记住
- **点词即读**：点单词立即发音，同时出词卡，含上下文义项、词性、音标、重听按钮
- **逐句解析**：顶栏「解析」把 JSON 里的 `explanation` 按 Markdown 渲染预览；无该字段时按钮置灰
- **逐句画面**：顶栏「画面」显示 JSON 里的 `shot` 视频截图，点击可看原图；无该字段时按钮置灰
- **没收录也不崩**：词表里没有的词仍可点击发音，只提示无释义
- **自带生成引导**：顶部「载入」面板里有可直接复制的 AI 提示词、字段说明和示例
- **常开日志**：浏览器控制台默认输出 `[LIGHT]` 日志，覆盖状态恢复、音色选择、快捷键与错误
- **三种载入方式**：选择文件、拖拽 `.json`、粘贴 JSON 文本
- **资料库**：点「载入」直接进浏览窗口，四级目录「资料库 → 系列 → 书 → 文章」，可过滤；窗口内另有「手动导入 JSON」与「资料库管理」两个按钮。资料库就是一份 `library.json` 索引的网址，支持 v1 全量索引与 v2 分层索引（规范见 [library/README.md](library/README.md)）
- **自动续读**：记住最近载入的文章和每篇的阅读进度，刷新或重开浏览器自动恢复；粘贴/本地文件保存 JSON 快照（超过 200000 字符不保存）

## 使用

1. 打开阅读器：线上网页 http://u32-english-reader.u32.cn/ ，或本地双击 `index.html`。
2. 点顶部「载入」→ 直接进入浏览窗口，展开书点文章，按「载入」或双击开始阅读。
3. 想读自己的文章：窗口左下「手动导入 JSON」，粘贴 JSON 或选文件。
4. 没有 JSON：在「手动导入 JSON」里展开「没有 JSON？用 AI 生成」，复制提示词发给任意 AI，拿到 JSON 再粘回来。

也可以直接把 `.json` 文件拖到页面上。

> 资料库靠 fetch 读取索引，浏览器不允许 `file://` 页面 fetch 本地文件。**双击 `index.html` 时资料库不可用**（其余功能正常）；要用资料库请走线上网页，或本地起个服务：`python -m http.server 8000` 后访问 `http://localhost:8000/`。

快捷键：`←` `→` 翻句，`↑` `↓` 调语速（每次 0.1×，带状态提示），`空格` 朗读本句（焦点不在单词、按钮或输入框时），`Esc` 关闭词卡/面板。鼠标滚轮和手机上下滑动也能翻句，规则是「先滚后翻」：正文没滚完时先滚正文，滚到句尾（或句首）后再继续滚一轮才翻句，一次只翻一句；同一次拖动到底后继续拖也能直接翻（手机上 56px）。弹窗、音色面板、词卡、解析区内滚动不翻句。

资料库里的文章支持跨篇：末句按 `→` 载入下一篇（第 1 句），首句按 `←` 回到上一篇（也从第 1 句开始）；底部一行控件的最左、最右各有一个切篇图标按钮（`|◀` / `▶|`），随时切篇。到库首/库尾只提示不动作。滚轮和上下滑动到末句/首句继续滚同样会跨篇（与按钮一致）；手机上左右滑动也能切篇（左滑下一篇、右滑上一篇）。每次切篇以及到达库首/库尾时会播放小米 MiMo 预生成的短提示音（「上一篇」「下一篇」「第一篇」「最后一篇」），不走浏览器 Web Speech。示例、粘贴和本地文件载入的文章没有库位置，到首末句同样只提示。

提示音已打包在 `assets/voice/`，正常使用不需要联网。要换音色或文案，设置环境变量 `MIMO_API_KEY` 后运行 `tools/gen-notice-voice.ps1` 重新生成；key 只在本机使用，不会写进前端。

## 数据格式

见 [schema.md](schema.md)。最小结构：

```json
{
  "title": "文章标题",
  "sentences": [
    { "en": "English sentence.", "zh": "中文翻译。", "words": { "english": { "zh": "英文的", "pos": "adj.", "ipa": "/ˈɪŋɡlɪʃ/" } } }
  ]
}
```

`sentences[].explanation` 可选，内容任意；阅读器按 Markdown 渲染预览，不要求固定小节。

`sentences[].shot` 可选，填本句视频截图 URL；相对路径按文章 JSON 所在地址解析，资料库跨域文章也能正确取图；无该字段时「画面」按钮置灰。

`sentences[].audio` 可选，填本句朗读音频 URL；同样按文章 JSON 地址解析。有音频且「有音频时用音频朗读」开着时直接播音频，关闭或播放失败回退系统语音。规格：一句一个 mp3，单声道 22.05 kHz / 32 kbps，首尾裁静音，放文章 JSON 同级的 `audio/<文章名>/<三位序号>.mp3`，平均约 19 KB/句。

**截图规格**：宽度推荐 **320 px**（视频帧通常 320×150），上限 **512 px**；JPEG `-q:v 8`；一句一帧、取句中时刻、**裁掉烧录字幕条**；图片放文章 JSON 同级的 `shots/<集名>/<三位序号>.jpg`。阅读器按原始像素显示，不放大，超过 512 才缩小。详见 `schema.md` 的「截图（shot）规范」。

`examples/demo.json` 是完整示例，`assets/demo.js` 是页面内置的同一份数据。

## 目录

```
index.html          页面
help.html           帮助中心（快速上手 / 功能 / 快捷键 / 离线语音 / FAQ / 数据格式）
assets/reader.css   样式
assets/app.js       交互逻辑
assets/voice/       小米 MiMo 预生成的切篇提示音（4 条 mp3，约 15KB）
tools/gen-notice-voice.ps1  重新生成提示音的脚本（需 MIMO_API_KEY）
assets/demo.js      内置示例数据
assets/vendor/      本地 Markdown 渲染依赖（marked + DOMPurify）
assets/help/        帮助页面配图（统一 JPG）
examples/demo.json  示例数据（JSON 文件形式）
library/            内置示例资料库（library.json 索引 + articles/ 文章）
library/README.md   资料库规范
schema.md           数据格式规范 + AI 提示词
llms.txt            给 AI 的站点入口
```

## 浏览器要求

Chrome / Edge / Safari 较新版本。语音合成依赖系统语音包；如果没声音，检查系统是否安装了英语语音。

## 朗读很慢？换离线语音

音色列表里带 `Online / Online (Natural)` 的语音走在线合成，网络慢时首字延迟明显。选名字里**没有 Online** 的本地音色即可离线朗读：

- `Microsoft Mark - English (United States) · en-US`（男声，推荐）
- `Microsoft Zira - English (United States) · en-US`（女声）
- `Microsoft David - English (United States) · en-US`

完整步骤、避坑与断网验证见 [帮助页面](help.html)。

### 音色列表对照

<a href="assets/help/8.jpg" target="_blank" rel="noopener"><img src="assets/help/8.jpg" width="640" alt="音色下拉列表，红框标出本地离线音色 Mark、Zira、David"></a>

红框内是本地音色；下面带 `Online (Natural)` 的是在线语音，别选。点击图片查看原图。

### 从零安装英语语音（装一次即可）

1. 打开 `设置 → 时间和语言 → 语言和区域`。

   <a href="assets/help/3.jpg" target="_blank" rel="noopener"><img src="assets/help/3.jpg" width="360" alt="语言和区域页面，当前只有简体中文"></a>

2. 点「添加语言」→ 搜 `English` → 选 `English (United States)` → 下一步。

   <a href="assets/help/4.jpg" target="_blank" rel="noopener"><img src="assets/help/4.jpg" width="360" alt="添加语言窗口，选中 English United States"></a>

3. 勾 **语言包** + **文本到语音**；语音识别、手写不需要可取消，别勾「设为显示语言」。

   <a href="assets/help/5.jpg" target="_blank" rel="noopener"><img src="assets/help/5.jpg" width="360" alt="安装语言功能窗口，勾选语言包和文本到语音"></a>

4. 点「安装」，等进度走完；然后关闭并重新打开 Chrome / Edge，再打开页面「音色」列表。

   <a href="assets/help/6.jpg" target="_blank" rel="noopener"><img src="assets/help/6.jpg" width="360" alt="语言安装进度页面，语言包和文本转语音正在下载"></a>

点击任意图片可在新标签页查看原图。

验证：选中 `Microsoft Mark` → 断网 → 刷新页面 → 按 `空格` 能朗读，说明离线生效。

## License

MIT
