(function () {
  "use strict";

  /* 折叠类样式只在 html.js 下生效：脚本没跑起来时顶栏退回换行布局，按钮不会全部失联 */
  document.documentElement.classList.add("js");

  /* ---------- 给 AI 的提示词（与 schema.md 保持一致） ---------- */
  var PROMPT = [
    "你是一个英语学习数据生成器。把下面的英文文章转换成严格 JSON，只输出 JSON，不要任何解释，不要 Markdown 代码块围栏。",
    "",
    "输出结构：",
    "{",
    '  "title": "文章标题",',
    '  "pronunciation": { "wukong": "woo kong" },',
    '  "sentences": [',
    "    {",
    '      "en": "原句，必须与原文完全一致",',
    '      "zh": "该句的自然中文翻译",',
    '      "words": {',
    '        "word": { "zh": "该词在本句中的义项", "pos": "n.", "ipa": "/wɜːrd/" }',
    "      },",
    '      "explanation": "本句解析文本，支持 Markdown；阅读器按 Markdown 渲染预览",',
    '      "shot": "shots/ep001/001.jpg"',
    "    }",
    "  ]",
    "}",
    "",
    "要求：",
    "1. 按原文句子切分，一句一个对象，不合并不拆分，标点保留在 en 里。",
    "2. en 与原文逐字一致，不改写、不润色、不改大小写。",
    "3. zh 是整句流畅中文，不要逐词硬译。",
    "4. words 的键是句中出现的原词形（小写）。值里：",
    "   - zh：该词在此句语境中的义项（不是字典首义），中文，简洁；",
    "   - pos：词性缩写 n. / v. / adj. / adv. / prep. / pron. / conj. / art. / num. / int.；",
    "   - ipa：美式音标，用 / / 包裹；没有把握就省略该字段，不要编造。",
    "5. 覆盖句中所有单词，包括冠词、介词、连词，给最简释义。",
    "6. 人名、地名保留原样，在 zh 里注明。",
    "7. 同一句里同一个词只保留一个键。",
    "8. explanation 是可选字符串，内容自由组织，不要求固定小节；支持 Markdown 语法，阅读器按 Markdown 渲染预览。",
    "9. shot 是可选字符串，填本句视频截图 URL；没有就整项省略，不要编造。相对路径按文章 JSON 所在地址解析。截图宽度推荐 320px、上限 512px，一句一帧取句中时刻，必须裁掉烧录字幕条。",
    "10. pronunciation 是可选对象，只在有中文人名、地名等专名时输出：键是正文里的原写法，值是英文读音拼写（用英语字母模拟中文发音，如 wukong → \"woo kong\"、wujing → \"woo-jing\"），不要写拼音、音标或汉字；英文默认读法正确的词不要收录。",
    "",
    "文章：",
    "【在这里粘贴你的英文文章】"
  ].join("\n");

  var SAMPLE = [
    "{",
    '  "title": "A Short Example",',
    '  "sentences": [',
    "    {",
    '      "en": "The bakery opens early.",',
    '      "zh": "这家面包店开门很早。",',
    '      "words": {',
    '        "the": { "zh": "这（定冠词）", "pos": "art.", "ipa": "/ðə/" },',
    '        "bakery": { "zh": "面包店", "pos": "n.", "ipa": "/ˈbeɪkəri/" },',
    '        "opens": { "zh": "开门（第三人称单数）", "pos": "v.", "ipa": "/ˈoʊpənz/" },',
    '        "early": { "zh": "早", "pos": "adv.", "ipa": "/ˈɜːrli/" }',
    "      },",
    '      "explanation": "**重点词**：bakery 面包店；opens 开门。\\n**整句意思**：这家面包店开门很早。",',
    '      "shot": "examples/bakery.jpg"',
    "    }",
    "  ]",
    "}"
  ].join("\n");

  var STORE_KEY = "en-reader.state.v1";
  var ARTICLE_KEY = "en-reader.article.v1";
  var MAX_SNAPSHOT_CHARS = 200000;
  var WORD_RE = /[A-Za-z]+(?:['’\-][A-Za-z]+)*|\d+(?:[.,:]\d+)*/g;

  var LOG_ENABLED = true;
  var LOG_PREFIX = "[LIGHT]";
  var VOICE_RETRY_MAX = 30;
  var VOICE_RETRY_MS = 100;
  var voiceRetryCount = 0;
  var voiceRetryTimer = 0;

  /* ---------- 滚轮翻句：先滚正文，滚到边界再翻 ---------- */
  var WHEEL_THRESHOLD = 100;   // 到达边界后，再滚这么多才翻一句
  var WHEEL_COOLDOWN_MS = 250; // 翻句后冷却
  var WHEEL_IDLE_MS = 150;     // 事件间隔超过此值视为「新的一轮滚动」
  var wheelAccum = 0;          // 边界处累计的 delta（像素）
  var wheelLastEventAt = 0;
  var wheelLastFlipAt = 0;
  var wheelArmed = false;      // 只有在边界处「新一轮滚动」里才允许累计翻句

  /* ---------- 触摸滑动翻句：同一次拖动可先滚、到底后接着翻 ---------- */
  var TOUCH_MIN_DY = 56;       // 抵住边界后额外拖动的翻句阈值
  var TOUCH_COOLDOWN_MS = 250; // 与滚轮冷却保持一致
  var touchLastFlipAt = 0;
  var touchState = null;       // 当前手势：{ y, over, lastDir, lastTop, flipped, blocked }

  /* ---------- 触摸横向滑动：切换上一篇 / 下一篇 ---------- */
  var SWIPE_AXIS_MIN = 12;     // 判定手势方向（横/竖）的最小位移
  var HSWIPE_MIN_DX = 72;      // 横向滑动切篇阈值
  var touchLastArticleAt = 0;
  var TOUCH_ARTICLE_COOLDOWN_MS = 500;

  function log() {
    if (!LOG_ENABLED) return;
    var args = Array.prototype.slice.call(arguments);
    args.unshift(LOG_PREFIX);
    console.log.apply(console, args);
  }

  function logError() {
    if (!LOG_ENABLED) return;
    var args = Array.prototype.slice.call(arguments);
    args.unshift(LOG_PREFIX + " ERROR");
    console.error.apply(console, args);
  }

  var state = {
    idx: 0, showZh: false, showExplanation: false, showShot: false,
    auto: false, mask: false, data: null, voiceURI: "", rate: 1,
    preferAudio: true,
    articleKey: "demo", articleSource: null
  };
  var savedArticle = null;
  var progressMap = {};
  var persistPaused = false;
  var voice = null;
  var toastTimer = 0;
  var currentPron = {};   // 当前文章的读音替换表（库级 + 文章级合并）
  var pronRules = [];     // 已编译的替换规则，按 key 长度倒序
  var pronRows = [];      // 弹窗展示用：[{ key, say, from }]
  var lastAnimIdx = -1;   // 上一次播放翻句动画时的句序号
  var lastRenderKey = ""; // 上一次渲染的「文章 + 句序号」，用来判断是否需要打断播放
  var suppressAutoOnce = false; // 跨篇时先不自动读，等中文提示播完再读

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function renderMarkdown(text) {
    if (!text) return "";
    try {
      if (window.marked && window.DOMPurify) {
        return window.DOMPurify.sanitize(window.marked.parse(text, { breaks: true, gfm: true }));
      }
    } catch (err) {
      logError("markdown render failed:", err);
    }
    return esc(text).replace(/\n/g, "<br>");
  }

  /* ---------- 数据结构校验 ---------- */
  function normalize(raw, baseUrl) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("JSON 根节点必须是一个对象");
    }
    if (!Array.isArray(raw.sentences) || raw.sentences.length === 0) {
      throw new Error("缺少非空的 sentences 数组");
    }
    var base = null;
    if (typeof baseUrl === "string" && baseUrl) {
      try { base = new URL(baseUrl, location.href).href; } catch (e) { base = null; }
    }
    raw.sentences.forEach(function (s, i) {
      if (!s || typeof s.en !== "string" || !s.en.trim()) {
        throw new Error("第 " + (i + 1) + " 句缺少 en 字段");
      }
      if (typeof s.zh !== "string") s.zh = "";
      if (!s.words || typeof s.words !== "object" || Array.isArray(s.words)) s.words = {};
      if (typeof s.explanation !== "string") s.explanation = "";
      if (typeof s.shot === "string" && s.shot.trim()) {
        try {
          s.shot = base ? new URL(s.shot.trim(), base).href : new URL(s.shot.trim(), location.href).href;
        } catch (e) {
          logError("invalid shot URL at sentence " + (i + 1), s.shot, e);
          s.shot = "";
        }
      } else {
        s.shot = "";
      }
      if (typeof s.audio === "string" && s.audio.trim()) {
        try {
          s.audio = base ? new URL(s.audio.trim(), base).href : new URL(s.audio.trim(), location.href).href;
        } catch (e) {
          logError("invalid audio URL at sentence " + (i + 1), s.audio, e);
          s.audio = "";
        }
      } else {
        s.audio = "";
      }
    });
    return {
      title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : "Untitled",
      pronunciation: normalizePronTable(raw.pronunciation),
      sentences: raw.sentences
    };
  }

  /* ---------- 文章来源与进度 ---------- */
  function hashText(text) {
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function demoSource() {
    return { type: "demo", key: "demo", label: "示例文章" };
  }

  function makeUrlSource(url, label, extra) {
    var abs;
    try { abs = new URL(url, location.href).href; } catch (e) { abs = String(url); }
    var src = { type: "url", key: "url:" + abs, url: abs, label: label || "" };
    /* 资料库上下文：用「库 → 系列 → 书」定位邻篇，刷新后也不丢 */
    if (extra && typeof extra === "object") {
      if (typeof extra.libUrl === "string" && extra.libUrl) src.libUrl = extra.libUrl;
      if (typeof extra.libName === "string" && extra.libName) src.libName = extra.libName;
      if (Array.isArray(extra.chain)) {
        src.chain = extra.chain.filter(function (u) { return typeof u === "string" && u; });
      }
    }
    return src;
  }

  function makeSnapshotSource(text, label) {
    var src = { type: "snapshot", key: "snapshot:" + hashText(text), label: label || "" };
    if (text.length <= MAX_SNAPSHOT_CHARS) {
      src.text = text;
      src.baseUrl = location.href;
    }
    return src;
  }

  function normalizeSource(src) {
    if (!src || typeof src !== "object") return null;
    if (src.type === "demo") return demoSource();
    if (src.type === "url" && typeof src.url === "string" && src.url) {
      var abs;
      try { abs = new URL(src.url, location.href).href; } catch (e) { return null; }
      var out = {
        type: "url", key: "url:" + abs, url: abs,
        label: typeof src.label === "string" ? src.label : ""
      };
      /* 老数据没有这些字段：不补，行为退化为「不跨篇」 */
      if (typeof src.libUrl === "string" && src.libUrl) out.libUrl = src.libUrl;
      if (typeof src.libName === "string" && src.libName) out.libName = src.libName;
      if (Array.isArray(src.chain)) {
        out.chain = src.chain.filter(function (u) { return typeof u === "string" && u; });
      }
      return out;
    }
    if (src.type === "snapshot" && typeof src.key === "string" && src.key) {
      return {
        type: "snapshot", key: src.key,
        label: typeof src.label === "string" ? src.label : "",
        text: typeof src.text === "string" ? src.text : "",
        baseUrl: typeof src.baseUrl === "string" && src.baseUrl ? src.baseUrl : location.href
      };
    }
    return null;
  }

  function progressFor(key, total) {
    var n = progressMap[key];
    if (typeof n !== "number" || !isFinite(n) || n < 0) return 0;
    return Math.min(Math.floor(n), total - 1);
  }

  function setArticleData(obj, source, pos) {
    state.data = obj;
    state.articleSource = normalizeSource(source) || demoSource();
    state.articleKey = state.articleSource.key || "demo";
    applyPronState(obj.pronunciation);
    checkPronCoverage(obj);
    var total = obj.sentences.length;
    if (pos === "first") state.idx = 0;
    else if (pos === "last") state.idx = total - 1;
    else state.idx = progressFor(state.articleKey, total);
    log("setArticleData:", state.articleSource.type, state.articleKey, "idx", state.idx, "pos", pos || "resume");
    render();
    window.scrollTo(0, 0);   // 换篇后从顶部开始
  }

  /* ---------- 渲染 ---------- */
  function tokenize(text, dict) {
    var out = "";
    var last = 0;
    var m;
    WORD_RE.lastIndex = 0;
    while ((m = WORD_RE.exec(text)) !== null) {
      out += esc(text.slice(last, m.index));
      var raw = m[0];
      var key = raw.toLowerCase();
      var has = Object.prototype.hasOwnProperty.call(dict, key);
      out += '<span class="w' + (has ? " has-def" : "") +
        '" data-w="' + esc(key) + '" data-start="' + m.index +
        '" tabindex="0" role="button" aria-label="' + esc(raw) + '">' + esc(raw) + "</span>";
      last = m.index + raw.length;
    }
    out += esc(text.slice(last));
    return out;
  }

  function render() {
    var s = state.data.sentences[state.idx];
    /* 换句或换篇才打断上一句的音频/语音；单纯切译文、解析不打断正在播的音频 */
    var renderKey = state.articleKey + "|" + state.idx;
    if (renderKey !== lastRenderKey) {
      lastRenderKey = renderKey;
      stopPlayback();
    }
    log("render: idx", state.idx, "title", state.data.title,
      "showZh", state.showZh, "showExplanation", state.showExplanation,
      "showShot", state.showShot,
      "auto", state.auto, "mask", state.mask, "rate", state.rate);
    $("title").textContent = state.data.title;
    document.title = state.data.title + " · U32";
    $("sentence").innerHTML = tokenize(s.en, s.words);
    $("sentence").classList.toggle("masked", state.mask);
    /* 翻句淡入：只在句子真的换了时重放，切译文/解析不闪 */
    if (state.idx !== lastAnimIdx) {
      $("sentence").classList.remove("swap");
      void $("sentence").offsetWidth;
      $("sentence").classList.add("swap");
      lastAnimIdx = state.idx;
    }
    $("translation").textContent = s.zh || "";
    $("translation").hidden = !state.showZh || !s.zh;
    $("btn-zh").classList.toggle("active", state.showZh);
    $("shot").innerHTML = "";
    if (s.shot) {
      var img = document.createElement("img");
      img.src = s.shot;
      img.alt = (s.en ? s.en + " · " : "") + "本句视频截图";
      img.loading = "lazy";
      img.addEventListener("click", function () { window.open(s.shot, "_blank", "noopener"); });
      $("shot").appendChild(img);
    }
    $("shot").hidden = !state.showShot || !s.shot;
    $("btn-shot").classList.toggle("active", state.showShot && !!s.shot);
    $("btn-shot").disabled = !s.shot;
    $("btn-shot").setAttribute("aria-pressed", String(state.showShot && !!s.shot));
    $("explanation").innerHTML = renderMarkdown(s.explanation);
    $("explanation").hidden = !state.showExplanation || !s.explanation;
    $("btn-explanation").classList.toggle("active", state.showExplanation && !!s.explanation);
    $("btn-explanation").disabled = !s.explanation;
    $("btn-explanation").setAttribute("aria-pressed", String(state.showExplanation && !!s.explanation));
    $("btn-mask").classList.toggle("active", state.mask);
    $("btn-mask").setAttribute("aria-pressed", String(state.mask));
    $("btn-auto").classList.toggle("active", state.auto);
    $("progress").textContent = (state.idx + 1) + " / " + state.data.sentences.length;
    /* 首末句提示：点了会跨篇，别让用户以为没反应 */
    var atStart = state.idx === 0;
    var atEnd = state.idx === state.data.sentences.length - 1;
    $("btn-prev").title = atStart ? "上一篇" : "上一句";
    $("btn-prev").setAttribute("aria-label", atStart ? "上一篇" : "上一句");
    $("btn-next").title = atEnd ? "下一篇" : "下一句";
    $("btn-next").setAttribute("aria-label", atEnd ? "下一篇" : "下一句");
    syncMoreBadge();
    bindWords();
    closeCard();
    if (state.auto && !suppressAutoOnce) playSentence();
    persist();
  }

  function bindWords() {
    var nodes = $("sentence").querySelectorAll(".w");
    Array.prototype.forEach.call(nodes, function (el) {
      el.tabIndex = state.mask ? -1 : 0;
      if (state.mask) {
        // 遮挡时词卡会暴露拼写和释义，这里只发音，用来盲听单字
        el.addEventListener("click", function (e) {
          e.stopPropagation();
          log("masked click: speak word", JSON.stringify(el.textContent));
          speakTTS(el.textContent);
        });
        el.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            speakTTS(el.textContent);
          }
        });
        return;
      }
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        openCard(el);
      });
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openCard(el);
        }
      });
    });
  }

  /* ---------- 词卡 ---------- */
  function openCard(el) {
    log("openCard:", el.textContent, "key", el.getAttribute("data-w"));
    var key = el.getAttribute("data-w");
    var s = state.data.sentences[state.idx];
    var def = s.words[key];
    var card = $("wordcard");

    Array.prototype.forEach.call(document.querySelectorAll(".w.active"), function (n) {
      n.classList.remove("active");
    });
    el.classList.add("active");

    var html = '<div class="wc-head"><span class="wc-word">' + esc(el.textContent) +
      '</span><button class="wc-play" type="button" aria-label="朗读该词">▶</button></div>';
    if (def) {
      if (def.ipa) html += '<div class="wc-ipa">' + esc(def.ipa) + "</div>";
      html += '<div class="wc-def">' +
        (def.pos ? '<span class="wc-pos">' + esc(def.pos) + "</span>" : "") +
        esc(def.zh || "（无释义）") + "</div>";
    } else {
      html += '<div class="wc-miss">这个词没有释义数据，仍可点击发音。若需释义，请在 JSON 的 words 里补上。</div>';
    }

    card.innerHTML = html;
    card.hidden = false;
    place(card, el);
    speakTTS(el.textContent);

    card.querySelector(".wc-play").addEventListener("click", function (e) {
      e.stopPropagation();
      speakTTS(el.textContent);
    });
  }

  function place(card, el) {
    var r = el.getBoundingClientRect();
    card.style.left = "0px";
    card.style.top = "0px";
    var cw = card.offsetWidth;
    var ch = card.offsetHeight;
    var left = r.left + r.width / 2 - cw / 2;
    left = Math.max(10, Math.min(left, window.innerWidth - cw - 10));
    var top = r.bottom + 10;
    if (top + ch > window.innerHeight - 10) top = r.top - ch - 10;
    if (top < 10) top = r.bottom + 10;
    card.style.left = left + "px";
    card.style.top = top + "px";
  }

  function closeCard() {
    var card = $("wordcard");
    if (card) card.hidden = true;
    Array.prototype.forEach.call(document.querySelectorAll(".w.active"), function (n) {
      n.classList.remove("active");
    });
  }

  /* ---------- 朗读 ---------- */
  /* ---------- 读音替换（朗读专用，不改原文） ---------- */
  // 表结构：{ "原文": "英文读音拼写" }。原文按字面匹配（忽略大小写），必须整词命中。
  function normalizePronTable(tbl) {
    var out = {};
    if (!tbl || typeof tbl !== "object" || Array.isArray(tbl)) return out;
    Object.keys(tbl).forEach(function (k) {
      var v = tbl[k];
      if (typeof k === "string" && k.trim() && typeof v === "string" && v.trim()) {
        out[k.trim()] = v.trim();
      }
    });
    return out;
  }

  // 应用读音表：每篇文章自带完整表，直接生效
  function applyPronState(articlePron) {
    var a = normalizePronTable(articlePron);
    currentPron = a;
    pronRules = compilePron(currentPron);
    pronRows = Object.keys(currentPron).map(function (k) {
      return { key: k, say: currentPron[k] };
    });
    pronRows.sort(function (x, y) {
      return x.key.toLowerCase() < y.key.toLowerCase() ? -1 : 1;
    });
  }

  function compilePron(tbl) {
    var keys = Object.keys(tbl || {});
    keys.sort(function (a, b) { return b.length - a.length; });
    return keys.map(function (k) {
      return { key: k.toLowerCase(), say: tbl[k] };
    });
  }

  // 在 pos 处匹配整词：左右不能是字母或数字（撇号、连字符视为词内/词尾，可匹配）
  function matchPronAt(text, pos, key) {
    var len = key.length;
    if (pos + len > text.length) return 0;
    if (text.substr(pos, len).toLowerCase() !== key) return 0;
    var before = pos > 0 ? text.charAt(pos - 1) : "";
    var after = text.charAt(pos + len);
    if (/[A-Za-z0-9]/.test(before)) return 0;
    if (/[A-Za-z0-9]/.test(after)) return 0;
    return len;
  }

  // 生成朗读稿 + 替换区间映射（newStart/newEnd 是朗读稿偏移，origStart/origLen 是原文偏移）
  function buildSpeech(text) {
    if (!pronRules.length) return { text: text, map: [] };
    var out = "";
    var map = [];
    var i = 0;
    while (i < text.length) {
      var hit = null;
      for (var r = 0; r < pronRules.length; r++) {
        var len = matchPronAt(text, i, pronRules[r].key);
        if (len) { hit = { len: len, say: pronRules[r].say }; break; }
      }
      if (hit) {
        map.push({
          key: pronRules[r].key,
          newStart: out.length,
          newEnd: out.length + hit.say.length,
          origStart: i,
          origLen: hit.len
        });
        out += hit.say;
        i += hit.len;
      } else {
        out += text.charAt(i);
        i++;
      }
    }
    return { text: out, map: map };
  }

  // 把朗读稿里的字符偏移换算回原文偏移，供逐词高亮使用
  function mapCharIndex(n, map) {
    if (!map || !map.length) return n;
    var delta = 0;
    for (var i = 0; i < map.length; i++) {
      var m = map[i];
      if (n < m.newStart) break;
      if (n < m.newEnd) return m.origStart;
      delta += (m.newEnd - m.newStart) - m.origLen;
    }
    return n - delta;
  }

  // 载入后自检：文章级读音表的 key 必须真的出现在正文里，否则提示
  function checkPronCoverage(obj) {
    var tbl = obj && obj.pronunciation;
    if (!tbl) return;
    var keys = Object.keys(tbl);
    if (!keys.length) return;
    var body = (obj.sentences || []).map(function (s) { return s.en || ""; }).join("\n").toLowerCase();
    var miss = keys.filter(function (k) { return body.indexOf(k.toLowerCase()) < 0; });
    if (miss.length) {
      logError("pronunciation: 有 " + miss.length + " 个词未在正文出现：" + miss.join("、"));
    } else {
      log("pronunciation: " + keys.length + " 个替换词全部命中正文");
    }
  }

  function allEnglishVoices() {
    if (!("speechSynthesis" in window)) return [];
    return (window.speechSynthesis.getVoices() || []).filter(function (v) {
      return /^en([-_]|$)/i.test(v.lang || "");
    });
  }

  function resetVoiceRetry() {
    voiceRetryCount = 0;
    if (voiceRetryTimer) { clearTimeout(voiceRetryTimer); voiceRetryTimer = 0; }
  }

  function pickVoice() {
    var vs = allEnglishVoices();
    log("pickVoice: attempt", voiceRetryCount, "voices", vs.length, "saved", state.voiceURI || "(none)");
    if (!vs.length) {
      log("pickVoice: no English voices yet");
      return false;
    }
    if (state.voiceURI) {
      var saved = vs.filter(function (v) {
        return (v.voiceURI || v.name) === state.voiceURI;
      })[0];
      if (saved) {
        voice = saved;
        resetVoiceRetry();
        log("pickVoice: restored saved voice", saved.name, saved.lang);
        return true;
      }
      if (voiceRetryCount < VOICE_RETRY_MAX) {
        voiceRetryCount++;
        log("pickVoice: saved voice not loaded yet, retry", voiceRetryCount + "/" + VOICE_RETRY_MAX,
          "current:", vs.map(function (v) { return v.name + " · " + v.lang; }));
        if (voiceRetryTimer) clearTimeout(voiceRetryTimer);
        voiceRetryTimer = setTimeout(function () {
          voiceRetryTimer = 0;
          populateVoices();
        }, VOICE_RETRY_MS);
        return false;
      }
      log("pickVoice: saved voice still missing after retries, fallback", state.voiceURI);
    }
    voice = vs.filter(function (v) { return /^en[-_]US/i.test(v.lang); })[0] ||
      vs.filter(function (v) { return /^en[-_]GB/i.test(v.lang); })[0] ||
      vs[0];
    if (!voice) { log("pickVoice: no usable voice"); return false; }
    var previous = state.voiceURI;
    state.voiceURI = voice.voiceURI || voice.name;
    resetVoiceRetry();
    log("pickVoice: fallback voice", voice.name, voice.lang, "from", previous || "(none)");
    return true;
  }

  function populateVoices() {
    var sel = $("sel-voice");
    if (!sel) return;
    var vs = allEnglishVoices();
    log("populateVoices: start", vs.length, "English voice(s), saved:", state.voiceURI || "(none)");
    sel.innerHTML = "";
    if (!vs.length) {
      var o = document.createElement("option");
      o.value = "";
      o.textContent = "系统暂无英语语音";
      sel.appendChild(o);
      sel.disabled = true;
      log("populateVoices: no voices, select disabled");
      return;
    }
    sel.disabled = false;
    vs.forEach(function (v) {
      var opt = document.createElement("option");
      opt.value = v.voiceURI || v.name;
      opt.textContent = v.name + " · " + v.lang;
      sel.appendChild(opt);
    });
    pickVoice();
    if (voice) sel.value = voice.voiceURI || voice.name;
    else if (state.voiceURI) {
      var pending = document.createElement("option");
      pending.value = state.voiceURI;
      pending.textContent = "保存的音色（加载中…）";
      sel.insertBefore(pending, sel.firstChild);
      sel.value = state.voiceURI;
      log("populateVoices: showing pending saved voice", state.voiceURI);
    }
    log("populateVoices: done, selected:", sel.value || "(none)");
  }

  function renderRate() {
    var el = $("rate-val");
    if (el) el.textContent = state.rate.toFixed(1) + "×";
    var range = $("range-rate");
    if (range) range.value = String(state.rate);
  }

  /* ---------- 句音频 ----------
   * 一句一个 mp3（sentences[].audio）。开关开着且该句有音频时用 <audio> 播，
   * 否则回退浏览器语音（speakTTS）。音频没有词级时间戳，只做整句高亮。 */
  var audioEl = null;
  var audioToken = 0;        // 每次播放 +1，旧回调据此作废
  var brokenAudio = {};      // 「文章键:句序号」→ true，本会话内不再重试
  var audioUnlocked = false; // 移动端：首屏触摸时播过一段静音，元素才算被授权
  var audioUnlockTried = false;
  var silentUrl = "";
  var toastOnce = {};        // 回退提示只弹一次，手机上别反复打扰

  function getAudioEl() {
    if (audioEl) return audioEl;
    audioEl = new Audio();
    audioEl.preload = "auto";
    return audioEl;
  }

  /* 0.05 秒静音的 WAV，运行时拼出来，省得内嵌 base64 */
  function silentWav() {
    if (silentUrl) return silentUrl;
    var rate = 8000, n = rate * 0.05;
    var buf = new ArrayBuffer(44 + n);
    var v = new DataView(buf);
    function tag(off, s) { for (var i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); }
    tag(0, "RIFF"); v.setUint32(4, 36 + n, true); tag(8, "WAVE"); tag(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate, true);
    v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    tag(36, "data"); v.setUint32(40, n, true);
    var bytes = new Uint8Array(buf);
    for (var i = 44; i < 44 + n; i++) bytes[i] = 128;   // 8 bit 无符号，128 = 静音
    silentUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    return silentUrl;
  }

  /* iOS / Android：媒体必须在用户手势里起播一次才能后续自动播放。
     首次触摸时静音播一段静音，把同一个 <audio> 元素“解锁”。 */
  function unlockAudioOnce() {
    if (audioUnlocked || audioUnlockTried) return;
    audioUnlockTried = true;
    var el = getAudioEl();
    var token = audioToken;
    el.muted = true;
    el.src = silentWav();
    var p = el.play();
    if (!p || typeof p.then !== "function") return;
    p.then(function () {
      if (audioToken !== token) return;   // 期间已经播了真句子，别去打断
      audioUnlocked = true;
      log("audio: unlocked");
      try { el.pause(); el.currentTime = 0; } catch (e) {}
    }).catch(function (err) {
      logError("audio: unlock failed", err && err.name);
    }).then(function () {
      el.muted = false;
    });
  }

  function audioKey() { return state.articleKey + ":" + state.idx; }

  function stopAudio() {
    audioToken++;
    if (!audioEl) return;
    audioEl.onended = null;
    audioEl.onerror = null;
    try { audioEl.pause(); } catch (e) {}
    try { audioEl.currentTime = 0; } catch (e) {}
    var el = $("sentence");
    if (el) el.classList.remove("reading-audio");
  }

  function stopPlayback() {
    stopAudio();
    stopNotice();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    clearReading();
  }

  /* 语速改动时让正在播的音频立刻跟随，不重播 */
  function applyRate() {
    if (audioEl && !audioEl.paused) {
      audioEl.playbackRate = state.rate;
      log("audio: rate", state.rate);
    }
  }

  function playSentence() {
    var s = state.data && state.data.sentences[state.idx];
    if (!s) return;
    stopPlayback();
    if (!state.preferAudio || !s.audio || brokenAudio[audioKey()]) {
      log("play: tts", state.idx,
        !s.audio ? "(no audio)" : (!state.preferAudio ? "(audio off)" : "(audio broken)"));
      speakTTS(s.en);
      return;
    }
    var el = getAudioEl();
    var token = ++audioToken;
    var handled = false;
    function fallback(kind, msg) {
      if (handled || token !== audioToken) return;   // 错误与 play() 拒绝可能同时到，只回退一次
      handled = true;
      /* 被自动播放策略拦下不算该句损坏：用户点一下仍能播音频 */
      if (kind === "load") brokenAudio[audioKey()] = true;
      $("sentence").classList.remove("reading-audio");
      if (!toastOnce[kind]) { toastOnce[kind] = true; toast(msg); }
      speakTTS(s.en);
    }
    el.onended = function () {
      if (token !== audioToken) return;
      log("audio: end", state.idx);
      $("sentence").classList.remove("reading-audio");
      clearReading();
    };
    el.onerror = function () {
      if (token !== audioToken) return;
      logError("audio: error", s.audio);
      fallback("load", "音频加载失败，改用系统语音");
    };
    el.muted = false;
    el.src = s.audio;
    el.playbackRate = state.rate;
    $("sentence").classList.add("reading-audio");
    log("audio: play", state.idx, s.audio, "rate", state.rate);
    var p = el.play();
    if (p && typeof p.catch === "function") {
      p.catch(function (err) {
        if (token !== audioToken || handled) return;
        logError("audio: play blocked", err && err.name, s.audio);
        fallback(err && err.name === "NotAllowedError" ? "blocked" : "load",
          err && err.name === "NotAllowedError"
            ? "系统语音已接管；点「朗读本句」可继续用音频"
            : "音频无法播放，改用系统语音");
      });
    }
  }

  function speakTTS(text) {
    log("speak: start", JSON.stringify(text), "rate", state.rate,
      "voice", voice ? voice.name + " · " + voice.lang : "(system default)");
    if (!("speechSynthesis" in window)) {
      logError("speak: speechSynthesis unsupported");
      toast("当前浏览器不支持语音合成，请换用 Chrome / Edge");
      return;
    }
    if (!voice) log("speak: voice not ready, using system default");
    var speech = buildSpeech(text);
    if (speech.text !== text) {
      log("speak: pronunciation applied", JSON.stringify(text), "->", JSON.stringify(speech.text));
    }
    window.speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(speech.text);
    u.lang = "en-US";
    u.rate = state.rate;
    if (voice) u.voice = voice;
    u.onboundary = function (e) {
      if (e.name && e.name !== "word") return;
      var at = mapCharIndex(e.charIndex, speech.map);
      var spans = $("sentence").querySelectorAll(".w");
      var hit = null;
      Array.prototype.forEach.call(spans, function (sp) {
        sp.classList.remove("reading");
        if (+sp.getAttribute("data-start") <= at) hit = sp;
      });
      if (hit) hit.classList.add("reading");
    };
    u.onend = function () { log("speak: end", JSON.stringify(speech.text)); clearReading(); };
    u.onerror = function (e) { logError("speak: error", e, "text", JSON.stringify(speech.text)); clearReading(); };
    window.speechSynthesis.speak(u);
  }

  function clearReading() {
    Array.prototype.forEach.call($("sentence").querySelectorAll(".w"), function (sp) {
      sp.classList.remove("reading");
    });
  }

  /* ---------- 中文提示音（小米 MiMo 预生成，不走 Web Speech） ---------- */
  /* 四句固定提示，构建时生成；运行时只播本地 mp3，保证手机兼容和零延迟 */
  var NOTICE_SRC = {
    prev: "assets/voice/prev.mp3",
    next: "assets/voice/next.mp3",
    first: "assets/voice/first.mp3",
    last: "assets/voice/last.mp3"
  };
  var noticeEl = null;
  var noticeToken = 0;
  var noticeUnlockTried = false;

  function getNoticeEl() {
    if (noticeEl) return noticeEl;
    noticeEl = new Audio();
    noticeEl.preload = "auto";
    return noticeEl;
  }

  function stopNotice() {
    noticeToken++;
    if (!noticeEl) return;
    noticeEl.onended = null;
    noticeEl.onerror = null;
    try { noticeEl.pause(); noticeEl.currentTime = 0; } catch (e) {}
  }

  /* 手机首次手势时静音播一下，解锁同一个元素，之后异步播放不会被拦 */
  function unlockNoticeOnce() {
    if (noticeUnlockTried) return;
    noticeUnlockTried = true;
    var el = getNoticeEl();
    var token = noticeToken;
    el.muted = true;
    el.src = silentWav();
    var p = el.play();
    if (!p || typeof p.then !== "function") { el.muted = false; return; }
    p.then(function () {
      if (noticeToken !== token) return;
      try { el.pause(); el.currentTime = 0; } catch (e) {}
      log("notice audio: unlocked");
    }).catch(function (err) {
      logError("notice audio: unlock failed", err && err.name);
    }).then(function () {
      el.muted = false;
    });
  }

  function playNotice(kind, after) {
    var src = NOTICE_SRC[kind];
    if (!src) {
      if (typeof after === "function") after();
      return;
    }
    var el = getNoticeEl();
    var token = ++noticeToken;
    var done = false;
    var afterTimer = 0;
    function finish() {
      if (done) return;
      done = true;
      if (afterTimer) { clearTimeout(afterTimer); afterTimer = 0; }
      if (typeof after === "function") after();
    }
    el.onended = function () {
      if (token !== noticeToken) return;
      log("notice: end", kind);
      finish();
    };
    el.onerror = function () {
      if (token !== noticeToken) return;
      logError("notice: load error", src);
      finish();
    };
    /* 有的浏览器播完不回调 onended，兜底避免「自动」卡住 */
    if (typeof after === "function") afterTimer = setTimeout(finish, 6000);
    el.muted = false;
    try { el.currentTime = 0; } catch (e) {}
    el.src = src;
    log("notice: play", kind, src);
    var p = el.play();
    if (p && typeof p.catch === "function") {
      p.catch(function (err) {
        if (token !== noticeToken) return;
        logError("notice: play blocked", err && err.name, src);
        finish();
      });
    }
  }

  /* ---------- 导航 ---------- */
  function go(delta) {
    var total = state.data.sentences.length;
    var next = state.idx + delta;
    if (next >= 0 && next < total) {
      log("go:", delta, "from", state.idx, "to", next);
      state.idx = next;
      render();
      window.scrollTo(0, 0);   // 长句读过一半再翻句时，新句从顶部开始
      return;
    }
    if (delta > 0) nextArticle();
    else prevArticle();
  }

  /* ---------- 跨篇导航 ----------
   * 只在「当前文章所属资料库」内前后走：系列 → 书 → 文章。
   * 滚轮不经过 go() 的越界分支，仍然保持原生滚动，不会误跨篇。 */
  var crossBusy = false;

  function ensureSeries(lib, s) {
    if (!s.indexUrl) return Promise.resolve();
    return loadSeriesChildren(lib, s).then(function () {
      if (s.state === "error") throw new Error(s.err || "系列目录读取失败");
    });
  }

  function ensureBook(lib, b) {
    if (!b.indexUrl) return Promise.resolve();
    return loadBookChildren(lib, b).then(function () {
      if (b.state === "error") throw new Error(b.err || "书目录读取失败");
    });
  }

  function articleRef(lib, s, b, a) {
    var chain = [];
    if (s && s.indexUrl) chain.push(s.indexUrl);
    if (b && b.indexUrl) chain.push(b.indexUrl);
    return {
      title: a.title, level: a.level || "", url: a.url, chain: chain,
      path: lib.name + " › " + s.name + " › " + b.name,
      libUrl: resolveUrl(lib.url), libName: libLabel(lib)
    };
  }

  function firstArticleOfBook(lib, s, b) {
    return ensureBook(lib, b).then(function () {
      var arts = b.articles || [];
      return arts.length ? articleRef(lib, s, b, arts[0]) : null;
    });
  }

  function lastArticleOfBook(lib, s, b) {
    return ensureBook(lib, b).then(function () {
      var arts = b.articles || [];
      return arts.length ? articleRef(lib, s, b, arts[arts.length - 1]) : null;
    });
  }

  /* 在资料库里定位当前文章：先扫已加载数据，v2 再按保存的链补拉子索引 */
  function locateArticle(lib, idx, src) {
    var want = resolveUrl(src.url);
    var chain = src.chain || [];
    var sWant = chain[0] ? resolveUrl(chain[0]) : "";
    var bWant = chain[1] ? resolveUrl(chain[1]) : "";
    var si, bi, ai, i, j, k;

    for (i = 0; i < idx.series.length; i++) {
      var books = idx.series[i].books || [];
      for (j = 0; j < books.length; j++) {
        var arts = books[j].articles || [];
        for (k = 0; k < arts.length; k++) {
          if (arts[k] && resolveUrl(arts[k].url) === want) return Promise.resolve({ si: i, bi: j, ai: k });
        }
      }
    }
    if (!sWant) return Promise.resolve(null);

    si = -1;
    for (i = 0; i < idx.series.length; i++) {
      if (idx.series[i].indexUrl && resolveUrl(idx.series[i].indexUrl) === sWant) { si = i; break; }
    }
    if (si < 0) return Promise.resolve(null);

    var s = idx.series[si];
    return ensureSeries(lib, s).then(function () {
      bi = -1;
      for (j = 0; j < s.books.length; j++) {
        if (bWant && s.books[j].indexUrl && resolveUrl(s.books[j].indexUrl) === bWant) { bi = j; break; }
      }
      if (bi < 0) return null;
      var b = s.books[bi];
      return ensureBook(lib, b).then(function () {
        var list = b.articles || [];
        for (k = 0; k < list.length; k++) {
          if (resolveUrl(list[k].url) === want) return { si: si, bi: bi, ai: k };
        }
        return null;
      });
    });
  }

  function stepNext(lib, idx, pos) {
    var s = idx.series[pos.si];
    var b = s.books[pos.bi];
    var i;
    if (pos.ai + 1 < (b.articles || []).length) {
      return Promise.resolve({ article: articleRef(lib, s, b, b.articles[pos.ai + 1]) });
    }
    var seq = Promise.resolve(null);
    for (i = pos.bi + 1; i < s.books.length; i++) {
      seq = seq.then((function (book) {
        return function (got) {
          if (got) return got;
          return firstArticleOfBook(lib, s, book).then(function (a) {
            return a ? { article: a } : null;
          });
        };
      })(s.books[i]));
    }
    for (i = pos.si + 1; i < idx.series.length; i++) {
      seq = seq.then((function (series) {
        return function (got) {
          if (got) return got;
          return ensureSeries(lib, series).then(function () {
            if (!series.books.length) return null;
            return firstArticleOfBook(lib, series, series.books[0]).then(function (a) {
              return a ? { article: a } : null;
            });
          });
        };
      })(idx.series[i]));
    }
    return seq.then(function (got) { return got || { reason: "edge" }; });
  }

  function stepPrev(lib, idx, pos) {
    var s = idx.series[pos.si];
    var b = s.books[pos.bi];
    var i;
    if (pos.ai > 0) {
      return Promise.resolve({ article: articleRef(lib, s, b, b.articles[pos.ai - 1]) });
    }
    var seq = Promise.resolve(null);
    for (i = pos.bi - 1; i >= 0; i--) {
      seq = seq.then((function (book) {
        return function (got) {
          if (got) return got;
          return lastArticleOfBook(lib, s, book).then(function (a) {
            return a ? { article: a } : null;
          });
        };
      })(s.books[i]));
    }
    for (i = pos.si - 1; i >= 0; i--) {
      seq = seq.then((function (series) {
        return function (got) {
          if (got) return got;
          return ensureSeries(lib, series).then(function () {
            if (!series.books.length) return null;
            var last = series.books[series.books.length - 1];
            return lastArticleOfBook(lib, series, last).then(function (a) {
              return a ? { article: a } : null;
            });
          });
        };
      })(idx.series[i]));
    }
    return seq.then(function (got) { return got || { reason: "edge" }; });
  }

  function findNeighbor(dir) {
    var src = state.articleSource;
    if (!src || src.type !== "url" || !src.libUrl) return Promise.resolve({ reason: "nolib" });
    var want = resolveUrl(src.libUrl);
    var lib = null;
    for (var i = 0; i < libs.length; i++) {
      if (resolveUrl(libs[i].url) === want) { lib = libs[i]; break; }
    }
    if (!lib) return Promise.resolve({ reason: "lib-missing" });
    return fetchIndex(lib).then(function (idx) {
      return locateArticle(lib, idx, src).then(function (pos) {
        if (!pos) return { reason: "unlocatable" };
        return dir > 0 ? stepNext(lib, idx, pos) : stepPrev(lib, idx, pos);
      });
    }).catch(function (err) {
      logError("findNeighbor failed:", dir, err);
      return { reason: "index-error", error: err };
    });
  }

  function openAdjacent(ref, pos, dir) {
    if (!ref || !ref.url) { crossBusy = false; return; }
    toast(dir === "prev" ? "正在载入上一篇…" : "正在载入下一篇…");
    fetch(ref.url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (raw) {
      var parsed = normalize(raw, ref.url);
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      clearReading();
      suppressAutoOnce = true;
      setArticleData(parsed, makeUrlSource(ref.url, ref.title, {
        libUrl: ref.libUrl, libName: ref.libName, chain: ref.chain
      }), pos);
      suppressAutoOnce = false;
      closeAllModals();
      /* 资料库浏览窗的选中项跟着切到新文章 */
      syncBrowseSelection({
        title: parsed.title, level: ref.level, url: ref.url, path: ref.path,
        chain: ref.chain, libUrl: ref.libUrl, libName: ref.libName
      });
      var msg = (dir === "prev" ? "上一篇：" : "下一篇：") + parsed.title;
      toast(msg);
      stopPlayback();   // 先停掉自动模式刚起播的句子，别和提示音叠在一起
      playNotice(dir === "prev" ? "prev" : "next", state.auto ? playSentence : null);
      log("cross article:", dir, ref.url, "pos", pos);
    }).catch(function (err) {
      logError("cross article failed:", ref.url, err);
      toast("跳转失败：" + err.message);
    }).then(function () { crossBusy = false; });
  }

  function nextArticle() {
    if (crossBusy) return;
    crossBusy = true;   // 异步查找开始前就上锁，连点不会跳两篇
    var slow = setTimeout(function () { toast("正在读取目录…"); }, 400);
    findNeighbor(1).then(function (res) {
      clearTimeout(slow);
      if (res && res.article) { openAdjacent(res.article, "first", "next"); return; }
      var msg = "已是本资料库最后一篇";
      var atEdge = true;
      if (!res || res.reason === "nolib") {
        msg = "已是最后一句（独立载入的文章）";
        atEdge = false;
      } else if (res.reason === "lib-missing") {
        msg = "找不到所属资料库，无法跳转";
        atEdge = false;
      } else if (res.reason === "unlocatable") {
        msg = "无法定位当前文章，无法跳转";
        atEdge = false;
      } else if (res.reason === "index-error") {
        msg = "读取目录失败，无法跳转";
        atEdge = false;
      }
      toast(msg);
      if (atEdge) { stopPlayback(); playNotice("last"); }
      crossBusy = false;
    }).catch(function (err) {
      clearTimeout(slow);
      logError("nextArticle failed:", err);
      toast("跳转失败：" + err.message);
      crossBusy = false;
    });
  }

  function prevArticle() {
    if (crossBusy) return;
    crossBusy = true;
    var slow = setTimeout(function () { toast("正在读取目录…"); }, 400);
    findNeighbor(-1).then(function (res) {
      clearTimeout(slow);
      if (res && res.article) { openAdjacent(res.article, "first", "prev"); return; }
      var msg = "已是本资料库第一篇";
      var atEdge = true;
      if (!res || res.reason === "nolib") {
        msg = "已是第一句（独立载入的文章）";
        atEdge = false;
      } else if (res.reason === "lib-missing") {
        msg = "找不到所属资料库，无法跳转";
        atEdge = false;
      } else if (res.reason === "unlocatable") {
        msg = "无法定位当前文章，无法跳转";
        atEdge = false;
      } else if (res.reason === "index-error") {
        msg = "读取目录失败，无法跳转";
        atEdge = false;
      }
      toast(msg);
      if (atEdge) { stopPlayback(); playNotice("first"); }
      crossBusy = false;
    }).catch(function (err) {
      clearTimeout(slow);
      logError("prevArticle failed:", err);
      toast("跳转失败：" + err.message);
      crossBusy = false;
    });
  }

  /* ---------- 滚动边界 ---------- */
  function docScroller() {
    return document.scrollingElement || document.documentElement;
  }

  function atScrollTop() {
    return docScroller().scrollTop <= 0;
  }

  function atScrollBottom() {
    var el = docScroller();
    return el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
  }

  /* 句内可滚动容器（如解析区 overflow:auto）：起手在内层且还能朝该方向滚，就交给它 */
  function innerScrollerAt(el, dy) {
    for (var n = el; n && n !== document.body; n = n.parentElement) {
      var oy = getComputedStyle(n).overflowY;
      if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 1) {
        var room = dy > 0
          ? n.scrollHeight - n.clientHeight - n.scrollTop
          : n.scrollTop;
        if (room > 1) return true;
      }
    }
    return false;
  }

  /* ---------- 滚轮翻句：先滚正文，滚到边界再翻 ---------- */
  function wheelPixels(e) {
    var k = 1;
    if (e.deltaMode === 1) k = 16;             // 行 → 像素
    else if (e.deltaMode === 2) k = window.innerHeight; // 页 → 像素
    return { x: (e.deltaX || 0) * k, y: (e.deltaY || 0) * k };
  }

  function handleWheel(e) {
    var t = e.target;
    if (e.ctrlKey) return; // 缩放手势
    if (t && t.closest && (t.closest(".modal") || t.closest(".popover"))) return;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    if (anyModalOpen() || !$("voice-pop").hidden) return;

    var d = wheelPixels(e);
    if (!d.y || Math.abs(d.x) > Math.abs(d.y)) { wheelAccum = 0; wheelArmed = false; return; }
    if (t && t.closest && innerScrollerAt(t, d.y)) { wheelAccum = 0; wheelArmed = false; return; }

    var dir = d.y > 0 ? 1 : -1;
    var atEdge = dir > 0 ? atScrollBottom() : atScrollTop();

    // ① 正文还没滚完：不拦、不翻，原生滚动
    if (!atEdge) {
      wheelAccum = 0;
      wheelArmed = false;
      wheelLastEventAt = Date.now();
      return;
    }

    // ② 已在边界：只有「新的一轮滚动」才允许累计，避免触控板惯性尾巴误翻
    var now = Date.now();
    if (now - wheelLastEventAt > WHEEL_IDLE_MS) { wheelArmed = true; wheelAccum = 0; }
    wheelLastEventAt = now;

    e.preventDefault(); // 已在边界，不让页面/浏览器再接管这次滚动
    if (!wheelArmed) {
      log("wheel: at edge but same burst, scroll only", state.idx);
      return;
    }
    if (now - wheelLastFlipAt < WHEEL_COOLDOWN_MS) return;

    if ((wheelAccum > 0 && d.y < 0) || (wheelAccum < 0 && d.y > 0)) wheelAccum = 0;
    wheelAccum += d.y;
    if (Math.abs(wheelAccum) < WHEEL_THRESHOLD) return;

    var next = state.idx + dir;   // 越界时 go() 会去载入上/下一篇（crossBusy 防重入）
    wheelAccum = 0;
    wheelLastFlipAt = now;
    wheelArmed = false;
    log("wheel: at edge, flip", dir > 0 ? "next" : "prev", state.idx, "->", next,
      next < 0 || next >= state.data.sentences.length ? "(cross article)" : "",
      "deltaY", Math.round(d.y), "mode", e.deltaMode);
    go(dir);
  }

  /* ---------- 触摸滑动翻句 ---------- */
  function touchBlocked(el) {
    if (!el || !el.closest) return true;
    return !!el.closest("button,a,input,select,textarea,.modal,.popover,.wordcard,#tools,.topbar,.controls");
  }

  function onTouchStart(e) {
    if (e.touches.length !== 1) { touchState = null; return; }
    var t = e.touches[0];
    touchState = {
      x: t.clientX,
      y: t.clientY,
      x0: t.clientX,
      y0: t.clientY,
      axis: "",          // 本次手势锁定为 "x"（切篇）或 "y"（翻句/滚动）
      hover: 0,          // 横向累计位移（带符号）
      over: 0,
      lastDir: 0,
      lastTop: docScroller().scrollTop,
      flipped: false,
      blocked: touchBlocked(e.target) || anyModalOpen() || !$("voice-pop").hidden
    };
  }

  function onTouchMove(e) {
    var s = touchState;
    if (!s || s.blocked || s.flipped) return;
    if (e.touches.length !== 1) { touchState = null; return; }
    var x = e.touches[0].clientX;
    var y = e.touches[0].clientY;
    var dx = x - s.x;
    var dy = y - s.y;
    s.x = x;
    s.y = y;

    if (!s.axis) {
      if (Math.abs(x - s.x0) < SWIPE_AXIS_MIN && Math.abs(y - s.y0) < SWIPE_AXIS_MIN) return;
      s.axis = Math.abs(x - s.x0) > Math.abs(y - s.y0) ? "x" : "y";
    }

    /* 横向：左滑 = 下一篇，右滑 = 上一篇 */
    if (s.axis === "x") {
      s.hover += dx;
      if (Math.abs(s.hover) < HSWIPE_MIN_DX) return;
      var nowX = Date.now();
      if (nowX - touchLastArticleAt < TOUCH_ARTICLE_COOLDOWN_MS) return;
      var adir = s.hover < 0 ? 1 : -1;
      s.flipped = true;
      touchLastArticleAt = nowX;
      log("touch: horizontal swipe", adir > 0 ? "next article" : "prev article",
        "dx", Math.round(s.hover));
      if (adir > 0) nextArticle();
      else prevArticle();
      return;
    }

    if (Math.abs(dy) < 0.5) return;

    var dir = dy < 0 ? 1 : -1;               // 手指上移 = 下一句
    if (dir !== s.lastDir) { s.over = 0; s.lastDir = dir; }

    var top = docScroller().scrollTop;
    var atEdge = dir > 0 ? atScrollBottom() : atScrollTop();
    // 还有正文没看完，或这一帧正文仍在滚：清零，避免滚动途中提前攒够位移
    if (!atEdge || top !== s.lastTop) {
      s.over = 0;
      s.lastTop = top;
      return;
    }

    s.over += Math.abs(dy);
    if (s.over < TOUCH_MIN_DY) return;

    var now = Date.now();
    if (now - touchLastFlipAt < TOUCH_COOLDOWN_MS) return;

    var next = state.idx + dir;   // 越界时 go() 会去载入上/下一篇
    s.over = 0;
    s.flipped = true;
    touchLastFlipAt = now;
    log("touch: at edge, flip", dir > 0 ? "next" : "prev", state.idx, "->", next,
      next < 0 || next >= state.data.sentences.length ? "(cross article)" : "",
      "dy", Math.round(dy), "atBottom", atScrollBottom(), "atTop", atScrollTop());
    go(dir);
  }

  /* ---------- 载入数据 ---------- */
  function applyData(obj, sourceLabel, source) {
    log("applyData:", sourceLabel || "(none)", "title", obj.title, "sentences", obj.sentences.length);
    setArticleData(obj, source);
    var note = source && source.type === "snapshot" && !source.text
      ? "；内容较大，刷新后需重新载入" : "";
    toast("已载入「" + obj.title + "」，共 " + obj.sentences.length + " 句" +
      (sourceLabel ? "（" + sourceLabel + "）" : "") + note);
    closeAllModals();
  }

  function fillFromFile(file) {
    var fr = new FileReader();
    fr.onload = function () {
      $("paste-box").value = String(fr.result);
      toast("已读取 " + file.name + "，检查后点「载入」");
    };
    fr.onerror = function () { logError("file read failed:", file && file.name); toast("文件读取失败"); };
    fr.readAsText(file);
  }

  function loadFile(file) {
    if (!file) return;
    var fr = new FileReader();
    fr.onload = function () {
      var text = String(fr.result);
      var parsed;
      try {
        parsed = normalize(JSON.parse(text), location.href);
      } catch (err) {
        logError("load JSON failed:", err);
        toast("载入失败：" + err.message);
        return;
      }
      applyData(parsed, file.name, makeSnapshotSource(text, file.name));
    };
    fr.onerror = function () { logError("file read failed:", file && file.name); toast("文件读取失败"); };
    fr.readAsText(file);
  }

  function loadPasted() {
    var box = $("paste-box");
    var text = box.value.trim();
    if (!text) {
      toast("先把 JSON 粘贴到文本框里");
      return;
    }
    var parsed;
    try {
      parsed = normalize(JSON.parse(text), location.href);
    } catch (err) {
      logError("load pasted JSON failed:", err);
      toast("载入失败：" + err.message);
      return;
    }
    applyData(parsed, "粘贴", makeSnapshotSource(text, "粘贴"));
    box.value = "";
  }

  /* ---------- 资料库 ---------- */
  var LIB_STORE_KEY = "en-reader.libraries.v1";
  var LIB_HIDDEN_KEY = "en-reader.libraries.hidden.v1";
  var DEFAULT_LIB_URL = "library/library.json";
  var OFFICIAL_LIB_URL = "https://u32-english-reader-official-library.u32.cn/library.json";
  var DAILY_LIB_URL = "https://u32-english-reader-daily-news-library.u32.cn/library.json";
  var DEFAULT_LIBS = [
    { url: DEFAULT_LIB_URL, name: "默认资料库" },
    { url: OFFICIAL_LIB_URL, name: "U32官方资料库" },
    { url: DAILY_LIB_URL, name: "U32每日新闻库" }
  ];
  var LIB_BROWSE_KEY = "en-reader.libbrowse.v1";
  var libs = [];
  var libHidden = [];
  var libCache = {};
  var libFilter = "";
  var libSel = null;
  var libOpen = {};
  var panelFromBrowse = false;

  /* 浏览窗状态：展开项 / 选中项 / 滚动位置，持久化到 localStorage */
  var browseState = { sel: null, scrollTop: 0 };
  var revealSelScroll = false;  // 跨篇跳转后，下次打开浏览窗要把新的选中项滚进视野
  var desiredScroll = null;   // 树当前应处的 scrollTop；null = 不接管
  var anchorReq = null;       // 重渲染后要重新放回视野的行 { kind, label }
  var scrollSaveTimer = 0;
  var revealBusy = false;
  var validateSel = false;

  function resolveUrl(u) {
    try { return new URL(u, location.href).href; } catch (e) { return ""; }
  }

  /* 展开状态键：跟随「资料库 URL → 系列名 → 书名」，避免下标错位 */
  function libKeyOf(lib) {
    return "lib:" + resolveUrl(lib.url);
  }

  /* 同名兄弟节点用 ~2 / ~3 消歧 */
  function nodeKey(base, siblings, i) {
    var it = siblings && siblings[i];
    var name = it && typeof it.name === "string" ? it.name : String(i);
    var seen = 1;
    for (var k = 0; k < i; k++) {
      if (siblings[k] && siblings[k].name === name) seen++;
    }
    return base + "#n:" + name + (seen > 1 ? "~" + seen : "");
  }

  function loadBrowseState() {
    try {
      var raw = localStorage.getItem(LIB_BROWSE_KEY);
      if (!raw) { log("loadBrowseState: empty"); return; }
      var v = JSON.parse(raw);
      if (!v || typeof v !== "object") return;
      if (v.open && typeof v.open === "object") {
        Object.keys(v.open).forEach(function (k) {
          if (k && (v.open[k] === true || v.open[k] === false)) libOpen[k] = v.open[k];
        });
      }
      if (v.sel && typeof v.sel.url === "string" && v.sel.url) {
        browseState.sel = {
          title: typeof v.sel.title === "string" ? v.sel.title : "",
          level: typeof v.sel.level === "string" ? v.sel.level : "",
          url: v.sel.url,
          path: typeof v.sel.path === "string" ? v.sel.path : "",
          chain: Array.isArray(v.sel.chain) ? v.sel.chain.filter(function (u) {
            return typeof u === "string" && u;
          }) : [],
          libUrl: typeof v.sel.libUrl === "string" ? v.sel.libUrl : "",
          libName: typeof v.sel.libName === "string" ? v.sel.libName : ""
        };
      } else {
        browseState.sel = null;
      }
      browseState.scrollTop = (typeof v.scrollTop === "number" && isFinite(v.scrollTop) && v.scrollTop > 0)
        ? v.scrollTop : 0;
      log("loadBrowseState:", Object.keys(libOpen).length, "open node(s), sel:",
        browseState.sel ? browseState.sel.url : "(none)", "scrollTop:", browseState.scrollTop);
    } catch (e) { logError("loadBrowseState failed:", e); }
  }

  function saveBrowseState() {
    try {
      var box = $("lib-tree");
      var open = {};
      Object.keys(libOpen).forEach(function (k) {
        if (libOpen[k] === true || libOpen[k] === false) open[k] = libOpen[k];
      });
      var sel = libSel ? {
        title: libSel.title, level: libSel.level || "",
        url: libSel.url, path: libSel.path || "", chain: libSel.chain || [],
        libUrl: libSel.libUrl || "", libName: libSel.libName || ""
      } : browseState.sel;
      /* 以「意图位置」为准：折叠瞬间 DOM 会被钳位，别把钳位值存下来 */
      var top = desiredScroll !== null ? desiredScroll
        : (box && !$("lib-modal").hidden ? box.scrollTop : browseState.scrollTop);
      /* 位置不可能超过当前可滚动高度，越界值存下来会一直把树顶到底部 */
      if (box) {
        var maxTop = Math.max(0, box.scrollHeight - box.clientHeight);
        if (top > maxTop) top = maxTop;
      }
      browseState.sel = sel;
      browseState.scrollTop = top;
      localStorage.setItem(LIB_BROWSE_KEY, JSON.stringify({
        open: open, sel: sel, scrollTop: top
      }));
      log("saveBrowseState:", Object.keys(open).length, "open node(s), sel:",
        sel ? sel.url : "(none)", "scrollTop:", top);
    } catch (e) { logError("saveBrowseState failed:", e); }
  }

  /* 让树的 scrollTop 保持住：每次重渲染后回填，用户主动滚动时更新目标值 */
  function applyTreeScroll() {
    var box = $("lib-tree");
    if (!box || desiredScroll === null) return;
    /* 内容变矮（折叠 / 换窗口大小）后旧目标会越界，越界会被浏览器钳到最底部。
       这里先夹到合法区间并回写，避免一直把树顶在底部。 */
    var max = Math.max(0, box.scrollHeight - box.clientHeight);
    var target = Math.max(0, Math.min(desiredScroll, max));
    if (target !== desiredScroll) {
      log("applyTreeScroll: clamp", desiredScroll, "->", target, "max", max);
      desiredScroll = target;
    }
    if (Math.abs(box.scrollTop - target) < 1) return;
    box.scrollTop = target;
  }

  /* 跨篇后把浏览窗的选中项同步到新文章，下次打开资料库就是它 */
  function syncBrowseSelection(ref) {
    if (!ref || typeof ref.url !== "string" || !ref.url) return;
    browseState.sel = {
      title: typeof ref.title === "string" ? ref.title : "",
      level: typeof ref.level === "string" ? ref.level : "",
      url: ref.url,
      path: typeof ref.path === "string" ? ref.path : "",
      chain: Array.isArray(ref.chain) ? ref.chain.filter(function (u) {
        return typeof u === "string" && u;
      }) : [],
      libUrl: typeof ref.libUrl === "string" ? ref.libUrl : "",
      libName: typeof ref.libName === "string" ? ref.libName : ""
    };
    browseState.scrollTop = 0;
    revealSelScroll = true;
    saveBrowseState();
    log("syncBrowseSelection:", ref.title, ref.url);
  }

  /* 重渲染后把刚点的那一行重新放回视野，别让选中项跑到看不见的地方 */
  function keepAnchorVisible() {
    var req = anchorReq;
    anchorReq = null;
    if (!req) return;
    var box = $("lib-tree");
    if (!box) return;
    var hit = null;
    Array.prototype.forEach.call(box.querySelectorAll(".lib-item"), function (el) {
      if (hit || !el.classList.contains("lib-" + req.kind)) return;
      var lb = el.querySelector(".lib-label");
      if (lb && lb.textContent === req.label) hit = el;
    });
    if (!hit) return;
    var br = box.getBoundingClientRect();
    var r = hit.getBoundingClientRect();
    if (r.top >= br.top && r.bottom <= br.bottom) return;
    var max = Math.max(0, box.scrollHeight - box.clientHeight);
    var top = Math.max(0, Math.min(box.scrollTop + (r.top - br.top) - 8, max));
    box.scrollTop = top;
    desiredScroll = top;
    log("keepAnchorVisible:", req.kind, JSON.stringify(req.label), "-> scrollTop", top);
  }

  /* 跨篇后首次打开浏览窗：选中项所在行已展开，把它滚进视野 */
  function revealSelectionScroll() {
    if (!revealSelScroll) return;
    var box = $("lib-tree");
    if (!box) return;
    var hit = box.querySelector(".lib-item.selected");
    if (!hit) return;
    var br = box.getBoundingClientRect();
    var r = hit.getBoundingClientRect();
    if (r.top >= br.top && r.bottom <= br.bottom) { revealSelScroll = false; return; }
    var max = Math.max(0, box.scrollHeight - box.clientHeight);
    var top = Math.max(0, Math.min(box.scrollTop + (r.top - br.top) - 8, max));
    box.scrollTop = top;
    desiredScroll = top;
    revealSelScroll = false;
    log("revealSelectionScroll: -> scrollTop", top);
  }

  function anyModalOpen() {
    return ["lib-modal", "panel", "lib-manage-modal", "pron-modal"].some(function (id) {
      var el = $(id);
      return el && !el.hidden;
    });
  }

  function syncScrollLock() {
    document.body.style.overflow = anyModalOpen() ? "hidden" : "";
  }

  function loadLibs() {
    libHidden = [];
    try {
      var rawH = localStorage.getItem(LIB_HIDDEN_KEY);
      if (rawH) {
        var harr = JSON.parse(rawH);
        if (Array.isArray(harr)) {
          libHidden = harr.filter(function (u) { return typeof u === "string" && u; });
        }
      }
    } catch (e) { logError("loadLibs: bad hidden list", e); }

    libs = [];
    DEFAULT_LIBS.forEach(function (d) {
      var hidden = libHidden.some(function (u) {
        return resolveUrl(u) === resolveUrl(d.url);
      });
      if (hidden) { log("loadLibs: hidden default library", d.name); return; }
      libs.push({
        url: d.url, name: d.name, builtin: true,
        state: "idle", data: null, err: ""
      });
    });
    try {
      var raw = localStorage.getItem(LIB_STORE_KEY);
      if (raw) {
        var arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          arr.forEach(function (it) {
            if (!it || typeof it.url !== "string" || !it.url) return;
            var abs = resolveUrl(it.url);
            if (!abs || libs.some(function (l) { return resolveUrl(l.url) === abs; })) return;
            libs.push({
              url: it.url, name: typeof it.name === "string" && it.name ? it.name : it.url,
              state: "idle", data: null, err: ""
            });
          });
        }
      }
    } catch (e) { logError("loadLibs: bad localStorage", e); }
    log("loadLibs:", libs.length, "library(ies)");
  }

  function saveLibs() {
    try {
      var out = libs.filter(function (l) { return !l.builtin; }).map(function (l) {
        return { url: l.url, name: l.name };
      });
      localStorage.setItem(LIB_STORE_KEY, JSON.stringify(out));
      log("saveLibs:", out.length, "custom library(ies)");
    } catch (e) { logError("saveLibs failed:", e); }
  }

  function saveHidden() {
    try {
      localStorage.setItem(LIB_HIDDEN_KEY, JSON.stringify(libHidden));
      log("saveHidden:", libHidden.length, "hidden");
    } catch (e) { logError("saveHidden failed:", e); }
  }

  function removeLib(i) {
    var lib = libs[i];
    if (!lib) return;
    var name = libLabel(lib);
    if (lib.builtin) {
      var abs = resolveUrl(lib.url);
      if (libHidden.indexOf(abs) < 0) libHidden.push(abs);
      saveHidden();
    }
    libs.splice(i, 1);
    saveLibs();
    if (libSel && lib.data && libSel.url && lib.data.baseUrl && libSel.url.indexOf(lib.data.baseUrl) === 0) {
      libSel = null;
    }
    renderManageList();
    renderLibTree();
    renderLibMeta();
    toast("已移除资料库：" + name + (lib.builtin ? "（可在本页恢复）" : ""));
    log("removeLib:", name);
  }

  function restoreDefaultLib() {
    DEFAULT_LIBS.forEach(function (d) {
      var abs = resolveUrl(d.url);
      libHidden = libHidden.filter(function (u) { return resolveUrl(u) !== abs; });
      var exists = libs.some(function (l) { return resolveUrl(l.url) === abs; });
      if (!exists) {
        libs.push({
          url: d.url, name: d.name, builtin: true,
          state: "idle", data: null, err: ""
        });
      }
    });
    saveHidden();
    renderManageList();
    renderLibTree();
    prefetchLibs();
    toast("已恢复默认资料库");
    log("restoreDefaultLib");
  }

  var childIndexCache = {};

  function countValue(v) {
    return typeof v === "number" && isFinite(v) ? v : undefined;
  }

  function nodeCount(node) {
    if (!node) return 0;
    if (typeof node.count === "number") return node.count;
    if (Array.isArray(node.articles)) return node.articles.length;
    if (Array.isArray(node.books)) {
      return node.books.reduce(function (n, b) { return n + nodeCount(b); }, 0);
    }
    return 0;
  }

  function normalizeArticleList(raw, indexUrl) {
    return raw.filter(function (a) {
      return a && typeof a.file === "string" && a.file;
    }).map(function (a) {
      return {
        title: typeof a.title === "string" && a.title.trim() ? a.title.trim() : a.file,
        level: typeof a.level === "string" ? a.level : "",
        url: new URL(a.file, indexUrl).href
      };
    });
  }

  function normalizeChildIndex(raw, indexUrl, kind) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("子索引根节点必须是一个对象");
    }
    if (kind === "series") {
      if (!Array.isArray(raw.books)) throw new Error("系列索引缺少 books 数组");
      return {
        books: raw.books.map(function (b, j) {
          if (!b || typeof b.name !== "string" || !b.name.trim()) {
            throw new Error("系列索引第 " + (j + 1) + " 本书缺少 name");
          }
          if (typeof b.index !== "string" || !b.index) {
            throw new Error("书「" + b.name + "」缺少 index");
          }
          return {
            name: b.name.trim(),
            indexUrl: new URL(b.index, indexUrl).href,
            articles: [],
            count: countValue(b.articleCount),
            loaded: false,
            loading: false,
            state: "idle",
            err: ""
          };
        })
      };
    }
    if (!Array.isArray(raw.articles)) throw new Error("书索引缺少 articles 数组");
    return { articles: normalizeArticleList(raw.articles, indexUrl) };
  }

  var pendingIndexFetches = 0;

  function fetchChildIndex(url, kind) {
    if (childIndexCache[url]) return childIndexCache[url];
    pendingIndexFetches++;
    var p = fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (raw) {
      return normalizeChildIndex(raw, url, kind);
    });
    childIndexCache[url] = p;
    p.catch(function () { delete childIndexCache[url]; })
      .then(function () { pendingIndexFetches--; });
    return p;
  }

  function loadSeriesChildren(lib, s) {
    if (!s.indexUrl || s.loaded) return Promise.resolve();
    if (s.loading) return s.promise || Promise.resolve();
    s.loading = true;
    s.state = "loading";
    s.err = "";
    renderLibTree();
    var p = fetchChildIndex(s.indexUrl, "series").then(function (data) {
      s.books = data.books;
      s.loaded = true;
      s.state = "ok";
    }).catch(function (err) {
      s.state = "error";
      s.err = err.message;
      logError("series index failed:", s.indexUrl, err);
    }).then(function () {
      s.loading = false;
      renderLibTree();
    });
    s.promise = p;
    return p;
  }

  function loadBookChildren(lib, b) {
    if (!b.indexUrl || b.loaded) return Promise.resolve();
    if (b.loading) return b.promise || Promise.resolve();
    b.loading = true;
    b.state = "loading";
    b.err = "";
    renderLibTree();
    var p = fetchChildIndex(b.indexUrl, "book").then(function (data) {
      b.articles = data.articles;
      b.loaded = true;
      b.state = "ok";
    }).catch(function (err) {
      b.state = "error";
      b.err = err.message;
      logError("book index failed:", b.indexUrl, err);
    }).then(function () {
      b.loading = false;
      renderLibTree();
    });
    b.promise = p;
    return p;
  }

  function ensureAllIndexes() {
    var jobs = [];
    libs.forEach(function (lib) {
      var idx = lib.data;
      if (!idx || idx.version !== 2) return;
      idx.series.forEach(function (s) {
        jobs.push(loadSeriesChildren(lib, s).then(function () {
          return Promise.all(s.books.map(function (b) { return loadBookChildren(lib, b); }));
        }));
      });
    });
    return Promise.all(jobs);
  }

  /* 按文章 URL 反查祖先并展开（只在数据已就位时才找得到） */
  function revealByLoadedData(want) {
    var hit = false;
    libs.forEach(function (lib) {
      var idx = lib.data;
      if (!idx) return;
      var lk = libKeyOf(lib);
      idx.series.forEach(function (s, si) {
        var books = Array.isArray(s.books) ? s.books : [];
        books.forEach(function (b, bi) {
          var arts = Array.isArray(b.articles) ? b.articles : [];
          if (!arts.some(function (a) { return a && a.url === want; })) return;
          hit = true;
          libOpen[lk] = true;
          libOpen[nodeKey(lk, idx.series, si)] = true;
          libOpen[nodeKey(nodeKey(lk, idx.series, si), books, bi)] = true;
        });
      });
    });
    return hit;
  }

  /* 文章是否还在已加载的索引里（不管当前是否展开） */
  function selExistsAnywhere(url) {
    var yes = false;
    libs.forEach(function (lib) {
      var idx = lib.data;
      if (!idx || yes) return;
      idx.series.forEach(function (s) {
        (s.books || []).forEach(function (b) {
          if (yes) return;
          if ((b.articles || []).some(function (a) { return a && a.url === url; })) yes = true;
        });
      });
    });
    return yes;
  }

  /* 恢复上次选中项：先看已就位数据，再按保存的索引链补拉子索引 */
  function revealSavedSelection() {
    var sel = browseState.sel;
    if (!sel || !sel.url) return Promise.resolve(false);
    if (revealByLoadedData(sel.url)) { renderLibTree(); return Promise.resolve(true); }

    var chain = sel.chain || [];
    if (!chain.length) return Promise.resolve(false);

    var jobs = [];
    libs.forEach(function (lib) {
      var idx = lib.data;
      if (!idx) return;
      var lk = libKeyOf(lib);
      idx.series.forEach(function (s, si) {
        if (chain.indexOf(s.indexUrl) < 0) return;
        var sk = nodeKey(lk, idx.series, si);
        jobs.push(loadSeriesChildren(lib, s).then(function () {
          var books = Array.isArray(s.books) ? s.books : [];
          books.forEach(function (b, bi) {
            if (chain.indexOf(b.indexUrl) < 0) return;
            jobs.push(loadBookChildren(lib, b));
          });
        }));
      });
    });
    return Promise.all(jobs).then(function () {
      return revealByLoadedData(sel.url);
    });
  }

  /* 数据到齐后确认上次的选中项是否真的不存在了（祖先折叠不算消失） */
  function validateSavedSelection() {
    if (!validateSel) return;
    if (!libSel) { validateSel = false; return; }
    var busy = revealBusy || pendingIndexFetches > 0 ||
      libs.some(function (l) { return l.state === "loading" || l.state === "idle"; });
    if (busy) return;
    if (selExistsAnywhere(libSel.url)) { validateSel = false; return; }
    if (revealByLoadedData(libSel.url)) { validateSel = false; renderLibTree(); return; }
    log("validateSavedSelection: gone, clear", libSel.url);
    libSel = null;
    validateSel = false;
    renderLibTree();
    saveBrowseState();
  }

  function revealAndRender() {
    if (revealBusy) { renderLibTree(); return; }
    revealBusy = true;
    revealSavedSelection().then(function () {
      revealBusy = false;
      renderLibTree();
      applyTreeScroll();
      revealSelectionScroll();
      validateSavedSelection();
    }).catch(function (err) {
      revealBusy = false;
      logError("revealSavedSelection failed:", err);
      renderLibTree();
      applyTreeScroll();
      revealSelectionScroll();
      validateSavedSelection();
    });
  }

  function normalizeLibrary(raw, indexUrl) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("索引根节点必须是一个对象");
    }
    if (!Array.isArray(raw.series) || raw.series.length === 0) {
      throw new Error("缺少非空的 series 数组");
    }
    var libName = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "未命名资料库";
    if (raw.version === 2) {
      var v2Series = raw.series.map(function (s, i) {
        if (!s || typeof s.name !== "string" || !s.name.trim()) {
          throw new Error("第 " + (i + 1) + " 个系列缺少 name");
        }
        if (typeof s.index !== "string" || !s.index) {
          throw new Error("系列「" + s.name + "」缺少 index");
        }
        return {
          name: s.name.trim(),
          indexUrl: new URL(s.index, indexUrl).href,
          books: [],
          count: countValue(s.articleCount),
          loaded: false,
          loading: false,
          state: "idle",
          err: ""
        };
      });
      return {
        name: libName,
        description: typeof raw.description === "string" ? raw.description : "",
        version: 2,
        series: v2Series,
        count: countValue(raw.articleCount),
        baseUrl: indexUrl
      };
    }
    var series = raw.series.map(function (s, i) {
      if (!s || typeof s.name !== "string" || !s.name.trim()) {
        throw new Error("第 " + (i + 1) + " 个系列缺少 name");
      }
      var books = Array.isArray(s.books) ? s.books.map(function (b, j) {
        if (!b || typeof b.name !== "string" || !b.name.trim()) {
          throw new Error("系列「" + s.name + "」第 " + (j + 1) + " 本书缺少 name");
        }
        var articles = Array.isArray(b.articles) ? b.articles.filter(function (a) {
          return a && typeof a.file === "string" && a.file;
        }).map(function (a) {
          return {
            title: typeof a.title === "string" && a.title.trim() ? a.title.trim() : a.file,
            level: typeof a.level === "string" ? a.level : "",
            url: new URL(a.file, indexUrl).href
          };
        }) : [];
        return { name: b.name.trim(), articles: articles };
      }) : [];
      return { name: s.name.trim(), books: books };
    });
    return {
      name: libName,
      version: 1,
      series: series,
      baseUrl: indexUrl
    };
  }

  function fetchIndex(lib) {
    var url = resolveUrl(lib.url);
    if (!url) return Promise.reject(new Error("资料库网址不合法"));
    if (libCache[url]) return Promise.resolve(libCache[url]);
    log("fetchIndex:", url);
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      log("fetchIndex: status", r.status, url);
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (raw) {
      var idx = normalizeLibrary(raw, url);
      idx.url = url;
      libCache[url] = idx;
      return idx;
    });
  }

  function libArticleCount(idx) {
    if (!idx) return 0;
    if (typeof idx.count === "number") return idx.count;
    return idx.series.reduce(function (n, s) { return n + nodeCount(s); }, 0);
  }

  function libLabel(lib) {
    var dup = libs.filter(function (l) { return l.name === lib.name; }).length > 1;
    if (!dup) return lib.name;
    try { return lib.name + " · " + new URL(resolveUrl(lib.url)).host; } catch (e) { return lib.name; }
  }

  function prefetchLibs() {
    libs.forEach(function (lib) {
      if (lib.state === "loading" || lib.state === "ok") return;
      lib.state = "loading";
      fetchIndex(lib).then(function (idx) {
        lib.state = "ok";
        lib.data = idx;
        lib.err = "";
        if (idx.name && idx.name !== lib.name) {
          lib.name = idx.name;
          if (!lib.builtin) saveLibs();
        }
        log("library ok:", lib.name, libArticleCount(idx), "article(s)");
        redrawLibraryUI();
      }).catch(function (err) {
        lib.state = "error";
        lib.err = err.message;
        logError("library index failed:", lib.url, err);
        redrawLibraryUI();
      });
    });
  }

  function redrawLibraryUI() {
    if (!$("lib-modal").hidden) {
      renderLibTree();
      if (validateSel) revealAndRender();
    }
    if (!$("lib-manage-modal").hidden) renderManageList();
  }

  function libVisible(name, q) {
    return !q || String(name).toLowerCase().indexOf(q) >= 0;
  }

  function renderLibTree() {
    var box = $("lib-tree");
    if (!box) return;
    box.innerHTML = "";
    if (!libs.length) {
      var p0 = document.createElement("p");
      p0.className = "lib-empty";
      p0.textContent = "还没有资料库，点下方「资料库管理」添加";
      box.appendChild(p0);
      renderLibMeta();
      applyTreeScroll();
      return;
    }
    var q = libFilter.trim().toLowerCase();
    var shown = 0;

    libs.forEach(function (lib, li) {
      var lKey = libKeyOf(lib);
      var libHit = libVisible(lib.name, q);
      var idx = lib.data;
      var seriesViews = [];

      if (idx) {
        idx.series.forEach(function (s, si) {
          var sHit = libHit || libVisible(s.name, q);
          var bookViews = [];
          s.books.forEach(function (b, bi) {
            var bHit = sHit || libVisible(b.name, q);
            var arts = b.articles.filter(function (a) {
              return bHit || libVisible(a.title, q);
            });
            if (q && !bHit && !arts.length) return;
            bookViews.push({ b: b, bi: bi, arts: arts });
          });
          if (q && !sHit && !bookViews.length) return;
          seriesViews.push({ s: s, si: si, books: bookViews });
        });
      }

      if (q && !libHit && !seriesViews.length) return;
      shown++;

      var lOpen = q ? true : libOpen[lKey] !== false;
      box.appendChild(libRowElem("lib", {
        label: libLabel(lib),
        libIndex: li,
        open: lOpen,
        caret: true,
        state: lib.state,
        err: lib.err,
        count: idx ? libArticleCount(idx) : null,
        onToggle: function () {
          if (lib.state === "error") {
            lib.state = "idle";
            prefetchLibs();
            return;
          }
          if (lib.state === "loading") { toast("索引读取中，稍等"); return; }
          libOpen[lKey] = !lOpen;
          anchorReq = { kind: "lib", label: libLabel(lib) };
          saveBrowseState();
          renderLibTree();
        }
      }));

      if (!lOpen || !idx) return;

      seriesViews.forEach(function (sv) {
        var sKey = nodeKey(lKey, idx.series, sv.si);
        var sOpen = q ? true : (sv.s.indexUrl ? libOpen[sKey] === true : libOpen[sKey] !== false);
        box.appendChild(libRowElem("series", {
          label: sv.s.name,
          open: sOpen,
          caret: true,
          count: nodeCount(sv.s),
          state: sv.s.state,
          err: sv.s.err,
          onToggle: function () {
            libOpen[sKey] = !sOpen;
            anchorReq = { kind: "series", label: sv.s.name };
            saveBrowseState();
            if (!sOpen && sv.s.indexUrl && (sv.s.state !== "ok" || !sv.s.loaded)) {
              loadSeriesChildren(lib, sv.s);
            }
            renderLibTree();
          }
        }));
        if (!sOpen) return;

        sv.books.forEach(function (bv) {
          var bKey = nodeKey(sKey, sv.s.books, bv.bi);
          var bOpen = q ? true : (bv.b.indexUrl ? libOpen[bKey] === true : libOpen[bKey] !== false);
          box.appendChild(libRowElem("book", {
            label: bv.b.name,
            open: bOpen,
            caret: true,
            count: nodeCount(bv.b),
            state: bv.b.state,
            err: bv.b.err,
            onToggle: function () {
              libOpen[bKey] = !bOpen;
              anchorReq = { kind: "book", label: bv.b.name };
              saveBrowseState();
              if (!bOpen && bv.b.indexUrl && (bv.b.state !== "ok" || !bv.b.loaded)) {
                loadBookChildren(lib, bv.b);
              }
              renderLibTree();
            }
          }));
          if (!bOpen) return;

          var chain = [];
          if (sv.s.indexUrl) chain.push(sv.s.indexUrl);
          if (bv.b.indexUrl) chain.push(bv.b.indexUrl);

          bv.arts.forEach(function (a) {
            var selected = !!(libSel && libSel.url === a.url);
            var pick = function () {
              libSel = {
                title: a.title, level: a.level, url: a.url,
                path: lib.name + " › " + sv.s.name + " › " + bv.b.name,
                chain: chain,
                libUrl: resolveUrl(lib.url),
                libName: libLabel(lib)
              };
            };
            box.appendChild(libRowElem("article", {
              label: a.title,
              level: a.level,
              selected: selected,
              onClick: function () {
                pick();
                anchorReq = { kind: "article", label: a.title };
                saveBrowseState();
                renderLibTree();
              },
              onDblClick: function () {
                pick();
                loadSelectedArticle();
              }
            }));
          });
        });
      });
    });

    if (!shown) {
      var empty = document.createElement("p");
      empty.className = "lib-empty";
      empty.textContent = q ? "没有匹配的条目" : "资料库还没有内容";
      box.appendChild(empty);
    }
    renderLibMeta();

    keepAnchorVisible();
    applyTreeScroll();
  }

  function libRowElem(kind, opt) {
    var row = document.createElement("button");
    row.type = "button";
    row.className = "lib-item lib-" + kind + (opt.selected ? " selected" : "");
    row.setAttribute("role", "treeitem");
    if (typeof opt.libIndex === "number") row.setAttribute("data-lib", String(opt.libIndex));

    if (opt.caret) {
      var c = document.createElement("span");
      c.className = "lib-caret";
      c.textContent = opt.open ? "▾" : "▸";
      row.appendChild(c);
    } else {
      var d = document.createElement("span");
      d.className = "lib-dot";
      row.appendChild(d);
    }

    var t = document.createElement("span");
    t.className = "lib-label";
    t.textContent = opt.label;
    row.appendChild(t);

    if (opt.state === "loading") {
      var st = document.createElement("span");
      st.className = "lib-state";
      st.textContent = "读取中…";
      row.appendChild(st);
    } else if (opt.state === "error") {
      var se = document.createElement("span");
      se.className = "lib-state bad";
      se.textContent = "读取失败，点击重试";
      se.title = opt.err || "";
      row.appendChild(se);
    } else if (opt.level) {
      var lv = document.createElement("span");
      lv.className = "lib-level";
      lv.textContent = opt.level;
      row.appendChild(lv);
    }

    if (typeof opt.count === "number") {
      var ct = document.createElement("span");
      ct.className = "lib-count";
      ct.textContent = String(opt.count);
      row.appendChild(ct);
    }

    if (opt.onToggle) row.addEventListener("click", opt.onToggle);
    if (opt.onClick) row.addEventListener("click", opt.onClick);
    if (opt.onDblClick) row.addEventListener("dblclick", opt.onDblClick);
    return row;
  }

  function renderLibMeta() {
    var meta = $("lib-meta");
    var btn = $("btn-lib-load");
    if (!meta || !btn) return;
    if (libSel) {
      meta.textContent = libSel.title + (libSel.level ? " · " + libSel.level : "");
      meta.title = libSel.path + " › " + libSel.title;
      btn.disabled = false;
    } else {
      var total = libs.reduce(function (n, l) { return n + libArticleCount(l.data); }, 0);
      meta.textContent = libs.length + " 个资料库 · " + total + " 篇 · 双击直接载入";
      meta.title = "";
      btn.disabled = true;
    }
  }

  function openBrowse() {
    var modal = $("lib-modal");
    if (!modal) return;
    libFilter = "";
    $("lib-filter").value = "";
    $("lib-sub").textContent = "资料库 → 系列 → 书 → 文章";
    loadBrowseState();
    libSel = browseState.sel;
    desiredScroll = browseState.scrollTop;
    validateSel = true;
    modal.hidden = false;
    syncScrollLock();
    renderLibTree();
    applyTreeScroll();
    log("openBrowse: restore sel:", libSel ? libSel.url : "(none)", "scrollTop:", desiredScroll);
    revealAndRender();
    prefetchLibs();
    /* 首屏内容不够高时 scrollTop 会被钳掉，布局稳定后再补一次 */
    requestAnimationFrame(applyTreeScroll);
  }

  function closeBrowse() {
    var modal = $("lib-modal");
    if (!modal || modal.hidden) return;
    saveBrowseState();
    modal.hidden = true;
    libSel = null;
    desiredScroll = null;
    validateSel = false;
    syncScrollLock();
  }

  function closeAllModals() {
    if (!$("lib-modal").hidden) saveBrowseState();
    ["lib-modal", "panel", "lib-manage-modal"].forEach(function (id) {
      var el = $(id);
      if (el) el.hidden = true;
    });
    libSel = null;
    desiredScroll = null;
    validateSel = false;
    panelFromBrowse = false;
    syncScrollLock();
  }

  function loadSelectedArticle() {
    if (!libSel) { toast("先选一篇文章"); return; }
    var target = libSel;
    toast("正在载入：" + target.title);
    fetch(target.url, { cache: "no-cache" }).then(function (r) {
      log("article fetch: status", r.status, target.url);
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (raw) {
      var parsed = normalize(raw, target.url);
      log("article loaded from library:", target.url, parsed.title);
      closeAllModals();
      applyData(parsed, target.title, makeUrlSource(target.url, target.title, {
        libUrl: target.libUrl || "", libName: target.libName || "", chain: target.chain || []
      }));
    }).catch(function (err) {
      logError("loadSelectedArticle failed:", target.url, err);
      toast("文章载入失败：" + err.message);
    });
  }

  /* ---------- 资料库管理 ---------- */
  function openManage() {
    var m = $("lib-manage-modal");
    if (!m) return;
    m.hidden = false;
    syncScrollLock();
    renderManageList();
    prefetchLibs();
  }

  function closeManage() {
    var m = $("lib-manage-modal");
    if (!m || m.hidden) return;
    m.hidden = true;
    syncScrollLock();
  }

  function renderManageList() {
    var box = $("lib-list");
    if (!box) return;
    box.innerHTML = "";
    libs.forEach(function (lib, i) {
      var row = document.createElement("div");
      row.className = "lib-row";

      var main = document.createElement("div");
      main.className = "lib-row-main";
      var nm = document.createElement("span");
      nm.className = "lib-name";
      nm.textContent = libLabel(lib);
      var uu = document.createElement("span");
      uu.className = "lib-url";
      uu.textContent = lib.state === "error"
        ? "读取失败：" + resolveUrl(lib.url)
        : resolveUrl(lib.url);
      if (lib.state === "error") uu.classList.add("bad");
      main.appendChild(nm);
      main.appendChild(uu);
      row.appendChild(main);

      var acts = document.createElement("div");
      acts.className = "lib-row-acts";
      var openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "lib-open";
      openBtn.textContent = "查看";
      openBtn.addEventListener("click", function () {
        closeManage();
        if ($("lib-modal").hidden) openBrowse();
        libOpen["l" + i] = true;
        renderLibTree();
        var target = document.querySelector('.lib-item[data-lib="' + i + '"]');
        if (target && target.scrollIntoView) target.scrollIntoView({ block: "nearest" });
      });
      acts.appendChild(openBtn);
      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "lib-del";
      delBtn.textContent = "移除";
      delBtn.title = "从列表移除（不删除仓库文件）";
      delBtn.addEventListener("click", function () {
        removeLib(i);
      });
      acts.appendChild(delBtn);
      row.appendChild(acts);
      box.appendChild(row);
    });

    if (!libs.length) {
      var empty = document.createElement("p");
      empty.className = "lib-empty";
      empty.textContent = "列表是空的。加一个资料库，或点下面「恢复默认资料库」。";
      box.appendChild(empty);
    }

    var restore = $("btn-lib-restore");
    if (restore) {
      var allDefault = DEFAULT_LIBS.every(function (d) {
        return libs.some(function (l) { return resolveUrl(l.url) === resolveUrl(d.url); });
      });
      restore.hidden = allDefault;
    }
  }

  function addLibrary(rawUrl) {
    var abs = resolveUrl(rawUrl);
    if (!abs) { toast("网址不合法"); return; }
    if (!/^https?:/i.test(abs)) { toast("只支持 http / https 网址"); return; }
    if (libs.some(function (l) { return resolveUrl(l.url) === abs; })) {
      toast("这个资料库已经添加过了");
      return;
    }
    var probe = { url: abs, name: abs };
    toast("正在校验索引…");
    fetchIndex(probe).then(function (idx) {
      libs.push({ url: abs, name: idx.name, builtin: false, state: "ok", data: idx, err: "" });
      saveLibs();
      renderManageList();
      renderLibTree();
      $("lib-add-url").value = "";
      toast("已添加资料库：" + idx.name);
      log("addLibrary: ok", abs, idx.name);
    }).catch(function (err) {
      logError("addLibrary failed:", abs, err);
      toast("添加失败：" + err.message);
    });
  }

  /* ---------- 音色/语速弹层 ---------- */
  function togglePopover() {
    var pop = $("voice-pop");
    if (!pop) return;
    pop.hidden = !pop.hidden;
    $("btn-voice").setAttribute("aria-expanded", String(!pop.hidden));
    if (!pop.hidden) {
      populateVoices();
      renderRate();
    }
  }

  function closePopover() {
    var pop = $("voice-pop");
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    $("btn-voice").setAttribute("aria-expanded", "false");
  }

  /* ---------- 顶栏工具面板（移动端收纳） ---------- */
  var toolsMq = window.matchMedia("(max-width: 760px)");

  function isToolsOpen() {
    return $("tools").classList.contains("is-open");
  }

  function openTools() {
    closePopover();
    $("tools").classList.add("is-open");
    $("btn-more").setAttribute("aria-expanded", "true");
  }

  function closeTools() {
    if (!isToolsOpen()) return;
    $("tools").classList.remove("is-open");
    $("btn-more").setAttribute("aria-expanded", "false");
    closePopover();
  }

  function toggleTools() {
    if (isToolsOpen()) closeTools();
    else openTools();
  }

  /* 角标 = 抽屉里处于开启状态的开关数。译文 / 遮挡常驻顶栏、自身带 active，不重复计数 */
  function syncMoreBadge() {
    var s = state.data && state.data.sentences[state.idx];
    var n = 0;
    if (state.showExplanation && s && s.explanation) n++;
    if (state.showShot && s && s.shot) n++;
    if (state.auto) n++;
    var badge = $("more-badge");
    if (!badge) return;
    badge.textContent = n ? String(n) : "";
    badge.hidden = !n;
  }

  /*
   * 桌面端把「译文 / 遮挡」插回 .tools 原位（保持 1.2.1 的按钮顺序），
   * 移动端挪进顶栏常驻区。只在断点变化时搬一次；监听绑在节点上，搬动不丢。
   */
  function layoutTools() {
    var box = $("tools");
    var pin = $("tools-pin");
    if (!box || !pin) return;
    closeTools();
    if (toolsMq.matches) {
      pin.insertBefore($("btn-zh"), $("btn-more"));
      pin.insertBefore($("btn-mask"), $("btn-more"));
    } else {
      box.insertBefore($("btn-zh"), $("btn-explanation"));
      box.insertBefore($("btn-mask"), $("btn-pron"));
    }
  }

  /* ---------- 载入面板 ---------- */
  function openPanel() {
    if (!$("lib-modal").hidden) panelFromBrowse = true;
    $("panel").hidden = false;
    syncScrollLock();
  }

  function closePanel() {
    $("panel").hidden = true;
    syncScrollLock();
    if (panelFromBrowse) {
      panelFromBrowse = false;
      $("lib-modal").hidden = false;
      syncScrollLock();
      renderLibTree();
    }
  }

  /* ---------- 读音替换表弹窗 ---------- */
  function renderPron() {
    var tbody = $("pron-rows");
    var table = $("pron-table");
    var empty = $("pron-empty");
    var sum = $("pron-summary");
    if (!tbody) return;
    tbody.innerHTML = "";
    if (!pronRows.length) {
      table.hidden = true;
      empty.hidden = false;
      sum.textContent = "当前文章没有读音替换表。";
      return;
    }
    // 用真实替换结果统计命中次数，长词优先，不会把 "Tang Monk" 里的 Tang 重复计入 "tang"
    var hitCounts = {};
    if (state.data) {
      state.data.sentences.forEach(function (s) {
        buildSpeech(s.en || "").map.forEach(function (m) {
          if (m.key) hitCounts[m.key] = (hitCounts[m.key] || 0) + 1;
        });
      });
    }
    pronRows.forEach(function (row) {
      var tr = document.createElement("tr");
      var k = document.createElement("td");
      k.className = "pron-key";
      k.textContent = row.key;
      var v = document.createElement("td");
      v.textContent = row.say;
      var h = document.createElement("td");
      var hits = hitCounts[row.key.toLowerCase()] || 0;
      h.textContent = hits + " 次";
      if (!hits) h.className = "pron-hit-zero";
      tr.appendChild(k);
      tr.appendChild(v);
      tr.appendChild(h);
      tbody.appendChild(tr);
    });
    table.hidden = false;
    empty.hidden = true;
    sum.textContent = "共 " + pronRows.length + " 条。出现 0 次的条目没有在本篇正文命中，多半是写法不一致。";
  }

  function openPron() {
    renderPron();
    $("pron-modal").hidden = false;
    syncScrollLock();
    log("pron modal: open", pronRows.length, "rule(s)");
  }

  function closePron() {
    $("pron-modal").hidden = true;
    syncScrollLock();
  }

  function copyText(text, label) {
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      toast(ok ? label + "已复制" : "复制失败，请手动选中复制");
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast(label + "已复制");
      }, fallback);
    } else {
      fallback();
    }
  }

  /* ---------- 提示 ---------- */
  function toast(msg) {
    var el = $("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      el.className = "toast";
      el.setAttribute("data-u32-name", "toast");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2800);
  }

  /* ---------- 进度记忆 ---------- */
  function persist() {
    if (persistPaused) return;
    try {
      var saved = {
        idx: state.idx, showZh: state.showZh, showExplanation: state.showExplanation,
        showShot: state.showShot,
        auto: state.auto, mask: state.mask, voiceURI: state.voiceURI, rate: state.rate,
        preferAudio: state.preferAudio
      };
      localStorage.setItem(STORE_KEY, JSON.stringify(saved));
      if (state.articleKey) progressMap[state.articleKey] = state.idx;
      localStorage.setItem(ARTICLE_KEY, JSON.stringify({
        last: normalizeSource(state.articleSource) || demoSource(),
        progress: progressMap
      }));
      log("persist: saved", saved, "article", state.articleKey, "idx", state.idx);
    } catch (e) { logError("persist failed:", e); }
  }

  function restore() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var v = JSON.parse(raw);
        if (v && typeof v.idx === "number") state.idx = v.idx;
        state.showZh = !!(v && v.showZh);
        state.showExplanation = !!(v && v.showExplanation);
        state.showShot = !!(v && v.showShot);
        state.auto = !!(v && v.auto);
        state.mask = !!(v && v.mask);
        if (v && typeof v.voiceURI === "string") state.voiceURI = v.voiceURI;
        if (v && typeof v.rate === "number") {
          state.rate = Math.min(2, Math.max(0.5, Math.round(v.rate * 10) / 10));
        }
        /* 老数据没有该键：默认开着 */
        state.preferAudio = !(v && v.preferAudio === false);
        log("restore: loaded state", {
          idx: state.idx, showZh: state.showZh, showExplanation: state.showExplanation,
          showShot: state.showShot,
          auto: state.auto, mask: state.mask, voiceURI: state.voiceURI, rate: state.rate,
          preferAudio: state.preferAudio
        });
      } else {
        log("restore: no saved state");
      }
      var artRaw = localStorage.getItem(ARTICLE_KEY);
      if (artRaw) {
        var av = JSON.parse(artRaw);
        savedArticle = normalizeSource(av && av.last);
        if (av && av.progress && typeof av.progress === "object" && !Array.isArray(av.progress)) {
          Object.keys(av.progress).forEach(function (k) {
            var n = av.progress[k];
            if (typeof n === "number" && isFinite(n) && n >= 0) progressMap[k] = Math.floor(n);
          });
        }
        log("restore: article", savedArticle ? savedArticle.key : "(none)", "progress entries", Object.keys(progressMap).length);
      } else {
        log("restore: no saved article");
      }
    } catch (e) { logError("restore failed:", e); }
  }

  function fallbackToDemo(msg) {
    var demo;
    try { demo = normalize(window.DEMO_DATA, location.href); }
    catch (err) { logError("fallback demo invalid:", err); return; }
    setArticleData(demo, demoSource());
    if (msg) toast(msg);
  }

  function restoreArticle(src) {
    if (src.type === "url") {
      log("restore article: fetch", src.url);
      fetch(src.url, { cache: "no-cache" }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }).then(function (raw) {
        var parsed = normalize(raw, src.url);
        setArticleData(parsed, src);
        toast("已恢复上次阅读：「" + parsed.title + "」");
      }).catch(function (err) {
        logError("restore article failed:", src.url, err);
        fallbackToDemo("恢复上次文章失败，已回退示例：" + err.message);
      });
      return;
    }
    if (src.type === "snapshot" && src.text) {
      try {
        var parsed = normalize(JSON.parse(src.text), src.baseUrl || location.href);
        setArticleData(parsed, src);
        toast("已恢复上次阅读：「" + parsed.title + "」");
      } catch (err) {
        logError("restore snapshot failed:", err);
        fallbackToDemo("恢复上次文章失败，已回退示例：" + err.message);
      }
    }
  }

  /* ---------- 装配 ---------- */
  function init() {
    log("init: start", document.readyState, location.href);
    loadLibs();
    var demo;
    try {
      demo = normalize(window.DEMO_DATA, location.href);
    } catch (err) {
      logError("demo data invalid:", err);
      $("sentence").textContent = "示例数据异常：" + err.message;
      return;
    }

    restore();
    state.data = demo;
    state.articleSource = savedArticle || demoSource();
    state.articleKey = state.articleSource.key || "demo";
    state.idx = savedArticle
      ? progressFor(state.articleKey, demo.sentences.length)
      : Math.max(0, Math.min(state.idx, demo.sentences.length - 1));

    if ("speechSynthesis" in window) {
      populateVoices();
      populateVoices();
      window.speechSynthesis.onvoiceschanged = populateVoices;
    }
    renderRate();
    var chkAudio = $("chk-audio");
    if (chkAudio) chkAudio.checked = state.preferAudio;

    /* 移动端首次手势时静音解锁音频元素，之后「自动」和提示音也能直接播 */
    ["pointerdown", "touchstart", "keydown"].forEach(function (ev) {
      document.addEventListener(ev, function () {
        unlockAudioOnce();
        unlockNoticeOnce();
      }, { passive: true });
    });

    $("prompt-text").textContent = PROMPT;
    $("sample-text").textContent = SAMPLE;
    persistPaused = true;
    render();
    persistPaused = false;

    /* ?src= 载入同源 JSON；demo 数据先渲染作兜底 */
    var srcParam = new URLSearchParams(location.search).get("src");
    if (srcParam) {
      log("src: requested", srcParam);
      var srcUrl = null;
      try {
        srcUrl = new URL(srcParam, location.href);
      } catch (err) {
        logError("src: invalid URL", srcParam, err);
        toast("src 参数不是合法 URL");
      }
      if (srcUrl && srcUrl.origin !== location.origin) {
        logError("src: cross-origin rejected", srcUrl.href, location.origin);
        toast("src 只允许同源 URL");
      } else if (srcUrl) {
        fetch(srcUrl.href).then(function (r) {
          log("src: fetch status", r.status, srcUrl.href);
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        }).then(function (raw) {
          log("src: JSON parsed");
          var parsed = normalize(raw, srcUrl.href);
          setArticleData(parsed, makeUrlSource(srcUrl.href, parsed.title));
          toast("已载入 URL 文章：" + parsed.title);
        }).catch(function (err) {
          logError("src load failed:", srcUrl && srcUrl.href, err);
          toast("URL 载入失败：" + err.message);
        });
      }
    } else if (savedArticle) {
      restoreArticle(savedArticle);
    } else {
      persist();
    }

    $("btn-zh").addEventListener("click", function () {
      log("toggle showZh:", state.showZh, "->", !state.showZh);
      state.showZh = !state.showZh;
      this.classList.toggle("active", state.showZh);
      render();
    });

    $("btn-explanation").addEventListener("click", function () {
      log("toggle showExplanation:", state.showExplanation, "->", !state.showExplanation);
      state.showExplanation = !state.showExplanation;
      render();
    });

    $("btn-shot").addEventListener("click", function () {
      log("toggle showShot:", state.showShot, "->", !state.showShot);
      state.showShot = !state.showShot;
      render();
    });

    $("btn-mask").addEventListener("click", function () {
      log("toggle mask:", state.mask, "->", !state.mask);
      state.mask = !state.mask;
      render();
      toast(state.mask ? "遮挡已开启" : "遮挡已关闭");
    });

    $("btn-auto").addEventListener("click", function () {
      log("toggle auto:", state.auto, "->", !state.auto);
      state.auto = !state.auto;
      this.classList.toggle("active", state.auto);
      if (state.auto) playSentence();
      syncMoreBadge();
      persist();
    });

    $("btn-play").addEventListener("click", function () {
      playSentence();
    });
    $("btn-prev").addEventListener("click", function () { go(-1); });
    $("btn-next").addEventListener("click", function () { go(1); });
    $("btn-prev-article").addEventListener("click", prevArticle);
    $("btn-next-article").addEventListener("click", nextArticle);

    $("btn-load").addEventListener("click", function () { closeTools(); openBrowse(); });
    $("btn-pron").addEventListener("click", function () { closeTools(); openPron(); });
    $("btn-pron-close").addEventListener("click", closePron);
    $("pron-modal").addEventListener("click", function (e) {
      if (e.target === this) closePron();
    });

    /* ---------- 资料库事件 ---------- */
    $("btn-lib-import").addEventListener("click", openPanel);
    $("btn-lib-manage").addEventListener("click", openManage);
    $("btn-manage-close").addEventListener("click", closeManage);
    $("btn-lib-restore").addEventListener("click", restoreDefaultLib);
    $("lib-manage-modal").addEventListener("click", function (e) {
      if (e.target === this) closeManage();
    });
    $("lib-add-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var v = $("lib-add-url").value.trim();
      if (!v) { toast("先填资料库网址"); return; }
      addLibrary(v);
    });
    $("btn-lib-close").addEventListener("click", closeBrowse);
    $("lib-modal").addEventListener("click", function (e) {
      if (e.target === this) closeBrowse();
    });
    $("btn-lib-load").addEventListener("click", loadSelectedArticle);
    $("lib-tree").addEventListener("scroll", function () {
      var t = this.scrollTop;
      var max = Math.max(0, this.scrollHeight - this.clientHeight);
      if (desiredScroll !== null) {
        /* 内容变矮后旧目标越界：先把目标拉回合法区间，否则会一直把树顶在底部 */
        if (desiredScroll > max) {
          log("lib-tree scroll: stale target", desiredScroll, "-> max", max);
          desiredScroll = max;
        }
        /* 和回填目标一致 = 自己刚写进去的，忽略，别把旧位置冲掉 */
        if (Math.abs(t - desiredScroll) < 1) return;
      }
      desiredScroll = t;
      if (scrollSaveTimer) clearTimeout(scrollSaveTimer);
      scrollSaveTimer = setTimeout(saveBrowseState, 150);
    });
    $("lib-filter").addEventListener("input", function () {
      libFilter = this.value;
      renderLibTree();
      if (libFilter.trim()) ensureAllIndexes().then(renderLibTree);
    });
    $("lib-filter").addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        if (libSel) loadSelectedArticle();
      }
    });
    $("btn-voice").addEventListener("click", function (e) {
      e.stopPropagation();
      togglePopover();
    });
    $("sel-voice").addEventListener("change", function () {
      var key = this.value;
      var picked = allEnglishVoices().filter(function (v) {
        return (v.voiceURI || v.name) === key;
      })[0];
      if (!picked) { logError("sel-voice: selected voice not available:", key); return; }
      log("sel-voice: change", state.voiceURI || "(none)", "->", picked.name, picked.lang);
      voice = picked;
      state.voiceURI = key;
      resetVoiceRetry();
      persist();
      toast("已切换音色：" + picked.name);
    });
    $("range-rate").addEventListener("input", function () {
      var val = parseFloat(this.value);
      if (!isFinite(val)) { logError("range-rate: invalid value", this.value); return; }
      log("range-rate: change", state.rate, "->", val);
      state.rate = val;
      renderRate();
      applyRate();
      persist();
    });
    $("btn-preview").addEventListener("click", function () {
      playSentence();
    });
    $("chk-audio").addEventListener("change", function () {
      state.preferAudio = this.checked;
      log("toggle preferAudio:", state.preferAudio);
      if (!state.preferAudio) stopAudio();
      persist();
      toast(state.preferAudio ? "有音频时用音频朗读：已开启" : "有音频时用音频朗读：已关闭");
    });
    $("btn-pick-file").addEventListener("click", function () { $("file").click(); });
    $("file").addEventListener("change", function () {
      var f = this.files && this.files[0];
      this.value = "";
      if (f) fillFromFile(f);
    });

    $("btn-panel-close").addEventListener("click", closePanel);
    $("panel").addEventListener("click", function (e) {
      if (e.target === this) closePanel();
    });
    $("btn-copy-prompt").addEventListener("click", function () {
      copyText(PROMPT, "提示词");
    });
    $("btn-copy-sample").addEventListener("click", function () {
      copyText(SAMPLE, "示例 JSON");
    });
    $("btn-paste-load").addEventListener("click", loadPasted);

    $("btn-more").addEventListener("click", function (e) {
      e.stopPropagation();
      toggleTools();
    });
    /* 面板里点任意按钮（音色除外）后收起；音色要留下面板做二级展开 */
    $("tools").addEventListener("click", function (e) {
      if (!isToolsOpen()) return;
      var hit = e.target.closest("button, a");
      if (!hit) return;
      if (hit.closest(".setting-wrap")) return;
      closeTools();
    });

    document.addEventListener("click", function (e) {
      if (!e.target.closest(".wordcard") && !e.target.closest(".w")) closeCard();
      if (!e.target.closest(".setting-wrap")) closePopover();
      if (!e.target.closest("#tools") && !e.target.closest("#btn-more")) closeTools();
    });

    document.addEventListener("keydown", function (e) {
      log("keydown:", e.key, "repeat", e.repeat,
        "target", e.target ? e.target.tagName + "." + (e.target.className || "") : "(none)");
      if (e.key === "Escape") {
        if (isToolsOpen()) { log("keydown: Escape closes tools drawer"); closeTools(); return; }
        if (!$("pron-modal").hidden) { log("keydown: Escape closes pron modal"); closePron(); return; }
        if (!$("lib-manage-modal").hidden) { log("keydown: Escape closes manage modal"); closeManage(); return; }
        if (!$("panel").hidden) { log("keydown: Escape closes panel"); closePanel(); return; }
        if (!$("lib-modal").hidden) { log("keydown: Escape closes browse modal"); closeBrowse(); return; }
        if (!$("voice-pop").hidden) { log("keydown: Escape closes popover"); closePopover(); return; }
        closeCard();
        return;
      }
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
        log("keydown: ignored, input/select/textarea focused");
        return;
      }
      if (!$("panel").hidden || !$("lib-modal").hidden || !$("lib-manage-modal").hidden) {
        log("keydown: ignored, modal open"); return;
      }
      var isRateKey = e.key === "ArrowUp" || e.key === "ArrowDown";
      if (!$("voice-pop").hidden && !isRateKey) {
        log("keydown: ignored, popover open and not rate key");
        return;
      }
      if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
      else if (isRateKey) {
        e.preventDefault();
        if (e.repeat) { log("keydown: ignored, repeat rate key"); return; }
        var delta = e.key === "ArrowUp" ? 0.1 : -0.1;
        var next = Math.min(2, Math.max(0.5, Math.round((state.rate + delta) * 10) / 10));
        var atLimit = next === state.rate;
        log("rate key:", e.key, state.rate, "->", next, atLimit ? "(limit)" : "");
        state.rate = next;
        renderRate();
        applyRate();
        persist();
        toast("语速 " + state.rate.toFixed(1) + "×" +
          (atLimit ? (next === 2 ? "（最大）" : "（最小）") : ""));
      }
      else if (e.key === " ") {
        if (e.repeat) { log("keydown: ignored, repeat space"); return; }
        var t = e.target;
        if (t && t.closest && (t.closest(".w") || t.closest("button") || t.closest("a"))) {
          log("keydown: space handled by focused interactive element");
          return;
        }
        e.preventDefault();
        playSentence();
      }
    });

    document.addEventListener("dragover", function (e) { e.preventDefault(); });
    document.addEventListener("drop", function (e) {
      e.preventDefault();
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadFile(f);
    });

    window.addEventListener("resize", closeCard);
    window.addEventListener("scroll", closeCard, true);
    window.addEventListener("wheel", handleWheel, { passive: false });

    /* 触摸滑动翻句：passive，不拦原生滚动，边界后由 onTouchMove 判定 */
    document.addEventListener("touchstart", onTouchStart, { passive: true });
    document.addEventListener("touchmove", onTouchMove, { passive: true });
    document.addEventListener("touchend", function () { touchState = null; }, { passive: true });
    document.addEventListener("touchcancel", function () { touchState = null; }, { passive: true });

    /* 顶栏收纳：按断点把「译文 / 遮挡」在 顶栏 与 抽屉 之间对调 */
    layoutTools();
    if (toolsMq.addEventListener) toolsMq.addEventListener("change", layoutTools);
    else if (toolsMq.addListener) toolsMq.addListener(layoutTools);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
