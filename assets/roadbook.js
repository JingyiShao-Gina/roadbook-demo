/* 路书核心：把行程文字解析成结构化数据，再渲染成一份独立的路书网页（不依赖任何外部文件）。
   当前版本是规则解析，不调用 AI；以后接入大模型时替换 parseItinerary 即可。 */
(function (global) {
  'use strict';

  var HAN = '\\u4e00-\\u9fa5';
  var SUFFIX = ['研究基地', '博物院', '博物馆', '国际机场', '机场', '火车站', '高铁站', '景区', '公园', '古镇', '古城', '古街', '老街',
    '不夜城', '城墙', '巷子', '广场', '基地', '雪山', '瀑布', '草原', '沙漠', '湿地', '酒店', '客栈', '宾馆', '民宿', '饭店', '度假村',
    '寺', '庙', '祠', '宫', '塔', '楼', '府', '馆', '园', '谷', '峡', '岛', '湖', '海', '山', '街', '堰', '洞', '村', '桥'];
  var NEXT_OK = '游漫看品骑打参逛自乘拍喝散览观赏玩吃接送赏';
  var PLACE_RE = new RegExp('([' + HAN + 'A-Za-z0-9·]{1,16}?(?:' + SUFFIX.join('|') + '))(?=$|[^' + HAN + ']|[' + NEXT_OK + '])', 'g');
  var END_RE = new RegExp('(?:' + SUFFIX.join('|') + ')$');
  var LEAD_RE =/^(?:\d{1,2}[:：]\d{2}|上午|下午|中午|晚上|早上|傍晚|早餐后|午餐后|晚餐后|出发前往|乘车前往|驱车前往|前往|乘车|驱车|游览|参观|抵达|到达|入住|返回|送往|接机|打卡|夜游|自由漫步|漫步|品尝|途经|出发|环|乘|赴|去|到|在|逛|游|看|送)+/;
  var SPLIT_RE = /[，,、。；;：:（）()\s→—~\/+和与及]+/;
  var TIME_RE = /^(\d{1,2}[:：]\d{2}|上午|下午|中午|晚上|早上|傍晚|全天|早餐后|午餐后|晚餐后)\s*[：:]?\s*/;
  var DAY_RE = /^(?:D\s*(\d+)|第\s*([一二三四五六七八九十\d]+)\s*天|Day\s*(\d+))\s*[：:、.\-]?\s*/i;
  var PHONE_RE = /1\d{2}[\s-]?\d{4}[\s-]?\d{4}|0\d{2,3}[\s-]?\d{4}[\s-]?\d{4}/;
  var GENERIC = /^(早餐|午餐|晚餐|用餐|酒店|市区|自由活动|休息|返程|送机|接机|集合)$/;
  var NOT_STOP =/机场|酒店|客栈|宾馆|民宿|饭店|火车站|高铁站|度假村/;
  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

  function cnToNum(s) {
    if (/^\d+$/.test(s)) return +s;
    if (s.length === 1) return CN_NUM[s] || 0;
    if (s[0] === '十') return 10 + (CN_NUM[s[1]] || 0);
    return (CN_NUM[s[0]] || 0) * 10 + (CN_NUM[s[2]] || 0);
  }

  function detectPlaces(text) {
    var found = [];
    text.split(SPLIT_RE).forEach(function (tok) {
      tok = tok.replace(LEAD_RE, '');
      if (tok.length < 2) return;
      var m;
      PLACE_RE.lastIndex = 0;
      while ((m = PLACE_RE.exec(tok))) {
        var name = m[1].replace(LEAD_RE, '');
        var tail = name.match(/^.+?[上下到至往](.{2,})$/);
        if (tail && END_RE.test(tail[1])) name = tail[1];
        if (name.length >= 2 && found.indexOf(name) < 0) found.push(name);
      }
    });
    return found;
  }

  function splitList(s) {
    return s.split(/[；;\n]+/).map(function (x) { return x.replace(/^\s*(?:\d+\s*[.、．)]|[-•·])\s*/, '').trim(); }).filter(Boolean);
  }

  function headerOf(line) {
    var m = line.match(/^(费用包含|费用含|包含项目|费用不含|费用不包含|不含项目|温馨提示|注意事项|出行提示|特别提示|备注)\s*[：:]?\s*(.*)$/);
    if (!m) return null;
    var k = /不/.test(m[1]) ? 'exclude' : /包含|费用含/.test(m[1]) ? 'include' : 'notes';
    return { key: k, rest: m[2] };
  }

  function ruleChips(all) {
    var chips = [];
    ['早餐', '午餐', '晚餐'].forEach(function (meal) {
      var m = all.match(new RegExp(meal + '(?!后)[^，。；\\n]{0,14}?(不含|自理|含)'));
      if (m) chips.push(meal + (m[1] === '含' ? '含' : '自理'));
    });
    var hotel = all.match(/(?:入住|住宿|宿)[:：]?\s*([^\s，。,；;（(]{2,20}?(?:酒店|宾馆|客栈|民宿|饭店|度假村))/);
    if (hotel) chips.push('住：' + hotel[1]);
    else if (/住宿同前|同前住宿|连住/.test(all)) chips.push('住：同前一晚');
    return chips;
  }

  function mergeChips(aiChips, rule) {
    var out = (aiChips || []).filter(Boolean).slice();
    var hasStay = out.some(function (c) { return /^住/.test(c); });
    rule.forEach(function (c) {
      if (/^住/.test(c) && hasStay) return;
      var meal = c.slice(0, 2);
      if (/餐$/.test(meal) && out.some(function (x) { return x.indexOf(meal) === 0; })) return;
      if (out.indexOf(c) < 0) out.push(c);
    });
    return out;
  }

  /* 根据一天的原始文字，推导时间线、含餐、住宿、地点 */
  function buildDay(day) {
    var lines = day.text.split(/\n+/).map(function (l) { return l.trim(); }).filter(Boolean);
    day.items = lines.map(function (l) {
      var m = l.match(TIME_RE);
      return { t: m ? m[1].replace('：', ':') : '', w: m ? l.slice(m[0].length) : l };
    });
    var all = lines.join('\n');
    if (day.ai) { day.chips = mergeChips(day.aiChips, ruleChips(all)); return day; }
    var chips = [];
    ['早餐', '午餐', '晚餐'].forEach(function (meal) {
      var re = new RegExp(meal + '(?!后)[^，。；\\n]{0,14}?(不含|自理|含)');
      var m = all.match(re);
      if (m) chips.push(meal + (m[1] === '含' ? '含' : '自理'));
    });
    var hotel = all.match(/(?:入住|住宿|宿)[:：]?\s*([^\s，。,；;（(]{2,20}?(?:酒店|宾馆|客栈|民宿|饭店|度假村))/);
    if (hotel) chips.push('住：' + hotel[1]);
    else if (/住宿同前|同前住宿|连住/.test(all)) chips.push('住：同前一晚');
    day.chips = chips;
    if (!day.placesEdited) day.places = detectPlaces(all);
    return day;
  }

  function parseItinerary(raw) {
    var lines = String(raw || '').replace(/\r/g, '').split('\n').map(function (l) { return l.replace(/ /g, ' ').trim(); }).filter(Boolean);
    var data = { title: '', org: '示例旅行社', startDate: '', pax: '', city: '', contacts: [], days: [], include: [], exclude: [], notes: [] };
    var meta = [], cur = null, section = null;
    lines.forEach(function (line, i) {
      var dm = line.match(DAY_RE);
      if (dm && line.length < 60) {
        cur = { title: line.slice(dm[0].length).trim(), text: '', tip: '' };
        data.days.push(cur); section = null; return;
      }
      var h = headerOf(line);
      if (h) { section = h.key; cur = null; if (h.rest) data[section] = data[section].concat(splitList(h.rest)); return; }
      if (section) { data[section] = data[section].concat(splitList(line)); return; }
      if (cur) { cur.text += (cur.text ? '\n' : '') + line; return; }
      if (!data.title && i === 0) data.title = line; else meta.push(line);
    });
    var metaText = meta.join('\n');
    var d = metaText.match(/(20\d{2})\s*[年\-\/.]\s*(\d{1,2})\s*[月\-\/.]\s*(\d{1,2})/);
    if (d) data.startDate = d[1] + '-' + ('0' + d[2]).slice(-2) + '-' + ('0' + d[3]).slice(-2);
    var p = metaText.match(/(\d+)\s*人/);
    if (p) data.pax = p[1];
    var cre = /(导游|司机|领队|管家|地接)[^：:\d\n]{0,4}[：:]?\s*([一-龥]{1,4}?(?:导|师傅|老师|先生|女士)?)\s*((?:1\d{2}|0\d{2,3})[\s-]?\d{4}[\s-]?\d{4})/g, cm;
    while ((cm = cre.exec(metaText)) && data.contacts.length < 2) {
      data.contacts.push({ role: /司机/.test(cm[1]) ? '司机' : '导游', name: cm[2], tel: cm[3].replace(/-/g, ' ') });
    }
    var c = data.title.match(new RegExp('^([' + HAN + ']{2,6}?)\\s*(?:\\d+|[一二三四五六七八九十]+)\\s*[日天]'));
    data.city = c && c[1].length <= 3 ? c[1] : '';
    data.days.forEach(function (day, i) {
      if (!day.title) day.title = '第' + (i + 1) + '天';
      buildDay(day);
    });
    return data;
  }

  /* 把 AI 返回的 JSON 整理成和规则识别一样的数据结构，并用规则结果补齐遗漏 */
  // 目的地须知每条：保留完整的句子（约 70 字以内），不在半句话、时间、数字中间截断
  function shortGuide(v) {
    v = String(v || '').replace(/\s+/g, ' ').trim();
    var parts = v.match(/[^。；;]+[。；;]?/g) || [], out = '';
    for (var i = 0; i < parts.length; i++) { if ((out + parts[i]).length > 70) break; out += parts[i]; }
    if (!out && parts.length) {   // 第一句就很长：在 70 字以内最后一个逗号处断开
      var first = parts[0], cut = Math.max(first.lastIndexOf('，', 70), first.lastIndexOf(',', 70));
      out = cut > 10 ? first.slice(0, cut) : first;
    }
    return out.replace(/[。；;，,\s]+$/, '');
  }
  function fromAI(obj, rawText) {
    var rule = parseItinerary(rawText);
    var str = function (v) { return v == null ? '' : String(v).trim(); };
    var arr = function (v) { return Array.isArray(v) ? v.map(str).filter(Boolean) : []; };
    var data = {
      title: str(obj.title) || rule.title, org: rule.org, coverPlace: str(obj.cover),
      startDate: (function (v) {
        var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); if (!m) return rule.startDate;
        var mo = +m[2], da = +m[3], t = String(rawText || '');
        return new RegExp('(^|\\D)0?' + mo + '\\s*[月./-]\\s*0?' + da + '(\\D|$)').test(t) ? v : rule.startDate;
      })(str(obj.startDate)),
      pax: str(obj.pax).replace(/\D/g, '') || rule.pax, city: str(obj.city),
      contacts: (Array.isArray(obj.contacts) ? obj.contacts : []).filter(function (c) { return c && c.tel; }).slice(0, 2)
        .map(function (c) { return { role: /司机/.test(c.role) ? '司机' : '导游', name: str(c.name), tel: str(c.tel) }; }),
      include: arr(obj.include).length ? arr(obj.include) : rule.include,
      exclude: arr(obj.exclude).length ? arr(obj.exclude) : rule.exclude,
      notes: arr(obj.notes).length ? arr(obj.notes) : rule.notes, days: [], ai: true,
      guide: (Array.isArray(obj.guide) ? obj.guide : []).map(function (g) { return { k: str(g && g.k).slice(0, 6), v: shortGuide(str(g && g.v)) }; }).filter(function (g) { return g.k && g.v; }).slice(0, 6)
    };
    if (!data.contacts.length) data.contacts = rule.contacts;
    (Array.isArray(obj.days) ? obj.days : []).forEach(function (d, i) {
      var items = (Array.isArray(d.items) ? d.items : []).map(function (it) {
        return { t: str(it.t), w: str(it.w), p: arr(it.p) };
      }).filter(function (it) { return it.w; });
      var desc = {}, info = {}, places = [];
      (Array.isArray(d.places) ? d.places : []).forEach(function (p) {
        var n = str(p && p.name); if (!n || GENERIC.test(n)) return;
        var key = function (x) { return x.replace(/[（(][^）)]*[）)]/g, '').replace(/\s+/g, '').toLowerCase(); };
        if (places.some(function (q) { return key(q) === key(n); })) return;
        if (places.indexOf(n) < 0) places.push(n);
        if (str(p.desc)) desc[n] = str(p.desc);
        var first = function (v) { return str(v).split(/\s+\/\s+/)[0]; };
        info[n] = { local: first(p.local), en: first(p.en), address: str(p.address), city: str(p.city), country: str(p.country),
          translated: p.translated === true || p.translated === 'true', visit: (function (v) { var raw = String(rawText || '').replace(/\s+/g, ''), nums = v.match(/\d+(?:\.\d+)?\s*(?:分钟|小时|层)/g) || [];
            return nums.every(function (x) { return raw.indexOf(x.replace(/\s+/g, '')) >= 0; }) ? v : ''; })(str(p.visit)) };
      });
      items.forEach(function (it) {
        it.p = it.p.filter(function (n) { return !GENERIC.test(n); });
        var k2 = function (x) { return x.replace(/[（(][^）)]*[）)]/g, '').replace(/\s+/g, '').toLowerCase(); };
        it.p = it.p.map(function (n) { var same = places.filter(function (q) { return k2(q) === k2(n); })[0]; return same || n; });
        it.p.forEach(function (n) { if (places.indexOf(n) < 0) places.push(n); });
      });
      var text = items.map(function (it) { return (it.t ? it.t + ' ' : '') + it.w; }).join('\n');
      var m = d.meals || {}, meals = { b: str(m.b), l: str(m.l), d: str(m.d) };
      var flights = (Array.isArray(d.flights) ? d.flights : []).map(function (f) {
        var pt = function (x) { x = x || {}; return { time: str(x.time).replace(/^(\d{1,2})(\d{2})$/, function (m, h, mi) { return ("0" + h).slice(-2) + ":" + mi; }), code: str(x.code).toUpperCase(), city: str(x.city), terminal: str(x.terminal) }; };
        return { no: str(f && f.no).replace(/\s+/g, '').toUpperCase(), airline: str(f && f.airline), dep: pt(f && f.dep), arr: pt(f && f.arr), duration: str(f && f.duration), aircraft: str(f && f.aircraft) };
      }).filter(function (f) { return /^[A-Z0-9]{2}\d{1,4}$/.test(f.no); });
      var chipsAI = [];
      if (meals.b || meals.l || meals.d) ['b', 'l', 'd'].forEach(function (k, j) { if (meals[k]) chipsAI.push(['早餐', '午餐', '晚餐'][j] + '：' + meals[k]); });
      if (str(d.hotel)) chipsAI.push('住：' + str(d.hotel));
      data.days.push({ meals: meals, hotel: str(d.hotel), flights: flights,
        title: str(d.title) || (rule.days[i] && rule.days[i].title) || '第' + (i + 1) + '天',
        text: text, items: items, places: places, placeDesc: desc, placeInfo: info, placesEdited: true,
        ai: true, aiChips: chipsAI, chips: chipsAI.length ? chipsAI : ruleChips(text), tip: str(d.tip)
      });
    });
    var seenFlight = {};
    data.days.forEach(function (d) { d.flights = d.flights.filter(function (f) { if (seenFlight[f.no]) return false; seenFlight[f.no] = 1; return true; }); });
    var counts = {};
    data.days.forEach(function (d) { Object.keys(d.placeInfo).forEach(function (n) { var c = d.placeInfo[n].country; if (c) counts[c] = (counts[c] || 0) + 1; }); });
    var main = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0] || '';
    if (isAbroad(main)) data.country = main;
    // AI 有时会把地点放到行程里根本没去的城市（如把沙迦的“古兰经广场”写成麦加）：资料里没出现过的城市和国家不采用
    var raw = String(rawText || '');
    if (main) data.days.forEach(function (d) {
      Object.keys(d.placeInfo).forEach(function (n) {
        var f = d.placeInfo[n];
        if (f.country && f.country !== main && raw.indexOf(f.country) < 0 && (!f.city || raw.indexOf(f.city) < 0)) { f.country = main; f.city = ''; }
      });
    });
    if (isAbroad(main)) data.days.forEach(function (d) {
      d.places.forEach(function (n) {
        var f = d.placeInfo[n] || (d.placeInfo[n] = { local: '', en: '', address: '', city: '', country: '' });
        if (!f.country) f.country = main;
      });
    });
    return data;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function dayDate(start, i) {
    if (!start) return '';
    var dt = new Date(start + 'T00:00:00');
    if (isNaN(dt)) return '';
    dt.setDate(dt.getDate() + i);
    return (dt.getMonth() + 1) + '月' + dt.getDate() + '日 ' + WEEK[dt.getDay()];
  }

  function rangeText(start, n) {
    if (!start || !n) return '';
    var a = new Date(start + 'T00:00:00'), b = new Date(start + 'T00:00:00');
    if (isNaN(a)) return '';
    b.setDate(b.getDate() + n - 1);
    var left = (a.getMonth() + 1) + '月' + a.getDate() + '日';
    var right = (a.getMonth() === b.getMonth() ? '' : (b.getMonth() + 1) + '月') + b.getDate() + '日';
    return left + '–' + right + '（' + WEEK[a.getDay()] + '至' + WEEK[b.getDay()] + '）';
  }

  var ICO_NAV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l18-8-8 18-2-8-8-2z"/></svg>';
  var ICO_TEL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2"/></svg>';

  var CSS = ':root{color-scheme:light dark;--bg:light-dark(#ffffff,#0f1714);--ink:light-dark(#14201b,#e8efe9);--muted:light-dark(#5b6b63,#9fb0a7);--green:light-dark(#1f4d3a,#143528);--leaf:light-dark(#eaf2ec,#17241e);--chili:light-dark(#c8322a,#ff6f61);--line:light-dark(#dde6df,#26352d);--card:light-dark(#ffffff,#132019)}' +
    '*{box-sizing:border-box;min-width:0}html{scroll-behavior:smooth}' +
    'body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 "PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;overflow-x:clip;padding-bottom:calc(88px + env(safe-area-inset-bottom,0px))}' +
    '.wrap{max-width:640px;margin:0 auto}h1,h2,h3{font-family:"Songti SC","STSong","Noto Serif CJK SC","SimSun",serif;letter-spacing:-.01em;margin:0}a{color:inherit}' +
    '.cover{background:var(--green);color:#fff}.cover .in{padding:30px 20px 0}.org{font-size:14px;opacity:.85}.label{font-size:13px;letter-spacing:.2em;opacity:.8;margin-top:18px}' +
    '.cover h1{font-size:clamp(32px,8.5vw,46px);line-height:1.15;margin-top:6px;text-wrap:balance;font-weight:600}.meta{display:flex;flex-wrap:wrap;gap:8px 16px;margin-top:14px;font-size:15px}.meta b{font-weight:600}' +
    '.band{display:block;width:100%;height:24px;background:var(--leaf)}.stops{display:flex;flex-wrap:wrap;gap:6px;padding:18px 20px 24px}.stops span{font-size:13px;background:rgba(255,255,255,.14);border-radius:999px;padding:4px 10px;white-space:nowrap}' +
    '.dnav{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);overflow-x:auto;white-space:nowrap;padding:8px 16px;scrollbar-width:none}.dnav a{display:inline-block;padding:4px 12px;margin-right:6px;border-radius:999px;background:var(--leaf);font-size:14px;text-decoration:none}section{padding:28px 20px 8px;scroll-margin-top:52px}h2{font-size:26px;line-height:1.15;margin-bottom:14px}.overview{display:grid;gap:10px}' +
    '.ov{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:14px;align-items:center;padding:14px 16px;border:1px solid var(--line);border-radius:14px;text-decoration:none;background:var(--card)}' +
    '.ov .d{font-family:"Songti SC","STSong",serif;font-size:24px;color:var(--chili);font-weight:700}.ov .t{font-weight:600}.ov .s{font-size:14px;color:var(--muted)}.ov .go{font-size:14px;color:var(--muted)}' +
    '.day{border-top:8px solid var(--leaf);padding-top:28px}.dhead{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}.dhead .k{font-size:13px;letter-spacing:.2em;color:var(--chili)}.dhead .no{font-family:"Songti SC","STSong",serif;font-size:44px;line-height:1;color:var(--chili);font-weight:700}.dhead .date{font-size:14px;color:var(--muted)}.day h2{margin:8px 0 10px}' +
    '.chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}.chips span{font-size:13px;border:1px solid var(--line);border-radius:999px;padding:3px 10px}' +
    '.sched{list-style:none;margin:0;padding:0}.sched li{display:grid;grid-template-columns:4.4em minmax(0,1fr);gap:12px;padding:10px 0;border-bottom:1px solid var(--line)}.sched li:last-child{border-bottom:0}' +
    '.sched li:has(>.time:empty){grid-template-columns:minmax(0,1fr)}.time:empty{display:none}.time{font-variant-numeric:tabular-nums;font-size:17px;font-weight:700;white-space:nowrap}.what{font-weight:600}' +
    '.place{margin-top:8px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px}.ph{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}.place .pn{font-weight:600}.addr{font-size:13px;color:var(--muted);margin-top:2px}.pd{margin:6px 0 0;font-size:14px;color:var(--muted)}.acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}' +
    '.notice{background:var(--leaf);border-radius:14px;padding:14px 16px}.notice h3{font-size:18px;margin-bottom:6px}.notice ul{margin:0;padding-left:1.1em}.notice li{margin:4px 0;font-size:15px}' +
    '.drv{display:none;position:fixed;inset:0;z-index:20;background:#fff;color:#111;padding:64px 22px calc(28px + env(safe-area-inset-bottom,0px));flex-direction:column;justify-content:center;gap:16px;overflow:auto}.drv:target{display:flex}' +
    '.drv .x{position:absolute;top:16px;right:16px;font-size:16px;padding:8px 16px;border:1.5px solid #111;border-radius:999px;text-decoration:none;color:#111}' +
    '.drv .ask{font-size:20px;color:#444}.drv .ask.en{font-size:16px;color:#777;margin-top:-10px}.drv .big{font-size:clamp(36px,11vw,60px);font-weight:700;line-height:1.2;overflow-wrap:anywhere}' +
    '.drv .addr2{font-size:clamp(22px,6.5vw,32px);line-height:1.4;overflow-wrap:anywhere}.drv .en2{font-size:20px;color:#333}.drv .cn{font-size:16px;color:#666}.drv small{font-size:14px;color:#888}' +
    '.btn{display:inline-flex;align-items:center;gap:6px;min-height:38px;padding:0 14px;border-radius:999px;font-size:15px;font-weight:600;text-decoration:none;border:1.5px solid var(--chili);color:var(--chili);white-space:nowrap}.btn.solid{background:var(--chili);color:#fff}.btn svg{width:16px;height:16px;flex:none}' +
    '.tip{margin-top:14px;font-size:15px;background:var(--leaf);border-radius:12px;padding:10px 14px}.tip b{color:var(--chili);font-weight:600;margin-right:6px}' +
    '.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.box{border:1px solid var(--line);border-radius:14px;padding:14px 16px}.box h3{font-size:18px;margin-bottom:6px}.box ul{margin:0;padding-left:1.1em}.box li{margin:4px 0}.notes{margin:0;padding-left:1.2em}.notes li{margin:6px 0}' +
    '.hero{margin:0;position:relative}.hero img{display:block;width:100%;aspect-ratio:16/10;object-fit:cover}.cap{font-size:11px;line-height:1.4;color:var(--muted);margin:4px 0 0}.cap a{color:inherit}' +
    '.hero .cap{position:absolute;right:8px;bottom:6px;margin:0;color:#fff;opacity:.85;text-shadow:0 0 3px #000;max-width:80%;text-align:right}' +
    '.pimg{margin:-10px -12px 10px}.pimg img{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px 12px 0 0}.pimg .cap{padding:0 12px}' +
    '.dph{display:flex;gap:8px;overflow-x:auto;margin:2px -20px 14px;padding:0 20px;scroll-snap-type:x mandatory;scrollbar-width:none}.dph img{flex:none;height:190px;width:auto;max-width:90%;object-fit:contain;border-radius:12px;scroll-snap-align:start}.dph img:only-child{height:auto;width:100%;max-width:none}' +
    '.team{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.mate{display:grid;grid-template-columns:72px minmax(0,1fr);gap:14px;align-items:center;border:1px solid var(--line);border-radius:14px;padding:12px}' +
    '.mate img{width:72px;height:72px;border-radius:50%;object-fit:cover}.mate .r{font-size:13px;color:var(--chili)}.mate b{display:block;font-size:17px}.mate .btn{margin-top:6px}' +
    '.call.pic{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center}.call img{width:36px;height:36px;border-radius:50%;object-fit:cover;grid-row:span 2;margin-right:10px;border:2px solid rgba(255,255,255,.6)}' +
    '.place.has{display:grid;grid-template-columns:112px minmax(0,1fr);gap:12px;align-items:start}.pth{display:block;width:112px;height:112px;border-radius:10px;object-fit:cover}' +
    '.vt{display:inline-block;font-size:12px;font-weight:500;color:var(--chili);border:1px solid currentColor;border-radius:999px;padding:0 7px;margin-left:6px;vertical-align:1px;white-space:nowrap}' +
    '.pd2{margin:4px 0 0;font-size:13px;color:var(--muted)}.pd2 summary{list-style:none;cursor:pointer;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.pd2 summary::-webkit-details-marker{display:none}.pd2[open] summary{display:block}' +
    '.place .acts{gap:6px;margin-top:8px}.place .btn{min-height:32px;padding:0 10px;font-size:13px}.place .cap{margin-top:2px;font-size:10px}' +
    '.flight{display:block;text-decoration:none;border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin:0 0 12px;background:var(--card)}' +
    '.fl-top{display:flex;justify-content:space-between;gap:8px;font-size:13px;color:var(--muted)}.fl-top b{color:var(--ink);font-size:16px;margin-right:6px}.fl-top .go{color:var(--chili);white-space:nowrap;font-weight:600}' +
    '.fl-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;margin:8px 0 6px}.fl-row .t{font-size:24px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.1}.fl-row .c{font-size:13px;font-weight:600}.fl-row .s{font-size:12px;color:var(--muted)}.fl-row .r{text-align:right}' +
    '.fl-mid{text-align:center;font-size:12px;color:var(--muted);border-bottom:1.5px dashed var(--line);padding-bottom:3px}.fl-tip{font-size:12px;color:var(--muted)}' +
    '.meals{display:grid;gap:3px;font-size:14px;margin:0 0 10px;padding:10px 12px;background:var(--leaf);border-radius:12px}.meals div{display:grid;grid-template-columns:1.5em minmax(0,1fr);gap:6px}.meals b{color:var(--chili);font-weight:600}' +
    '.guide{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.guide div{background:var(--leaf);border-radius:12px;padding:10px 12px}.guide b{display:block;font-size:13px;color:var(--chili)}.guide span{font-size:14px;line-height:1.5}' +
    '.terms{border:1px solid var(--line);border-radius:14px;padding:12px 16px}.terms summary{cursor:pointer;font-weight:600}.terms h4{font-size:14px;margin:14px 0 4px}.terms p{font-size:13px;color:var(--muted);margin:4px 0;line-height:1.6}' +
    'footer{padding:28px 20px 36px;font-size:13px;color:var(--muted)}' +
    '.bar{position:fixed;left:0;right:0;bottom:0;background:var(--bg);border-top:1px solid var(--line);padding:10px 16px calc(10px + env(safe-area-inset-bottom,0px))}.bar .in{max-width:640px;margin:0 auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr));gap:10px}' +
    '.call{display:flex;flex-direction:column;justify-content:center;min-height:52px;border-radius:14px;padding:6px 12px;text-decoration:none;background:var(--green);color:#fff}.call.alt{background:var(--leaf);color:var(--ink)}.call b{font-size:15px}.call small{font-size:13px;opacity:.85}' +
    '.dhero{position:relative;margin:0 -20px 14px}.dhero img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover}.dhero .dcap{position:absolute;left:0;right:0;bottom:0;padding:70px 20px 16px;background:linear-gradient(rgba(0,0,0,0),rgba(0,0,0,.62));color:#fff}.dhero .dcap .dhead,.dhero .dcap .dhead .k,.dhero .dcap .dhead .no,.dhero .dcap .dhead .date,.dhero .dcap h2{color:#fff;border-color:rgba(255,255,255,.5)}.dhero .dcap .dhead{margin:0;padding:0;border-width:0}.dhero .dcap .dhead .no{font-size:40px;line-height:1;display:inline;margin:0}.dhero .dcap .dhead .date{display:inline;margin:0}.dhero .dcap h2{margin:4px 0 0;font-size:26px;text-shadow:0 1px 8px rgba(0,0,0,.3)}section.day.hashero{border-top:0;padding-top:0;margin-top:22px}.pdx summary{list-style:none;cursor:pointer}.pdx summary::-webkit-details-marker{display:none}.pdx .pn::after{content:"›";display:inline-block;margin-left:6px;color:var(--muted);font-weight:400;transition:transform .15s}.pdx[open] .pn::after{transform:rotate(90deg)}.pdx .pd{margin:6px 0 2px;font-size:14px}.sheet{display:none;position:fixed;inset:0;z-index:30}.sheet:target{display:block}.sheet .shade{position:absolute;inset:0;background:rgba(0,0,0,.42)}.sheet .sh{position:absolute;left:0;right:0;bottom:0;max-width:640px;margin:0 auto;background:var(--card);color:var(--ink);border-radius:18px 18px 0 0;padding:10px 18px calc(20px + env(safe-area-inset-bottom,0px))}.sheet .grab{width:40px;height:5px;border-radius:3px;background:var(--line);margin:0 auto 12px}.sheet .st{display:block;font-size:19px}.sheet .sa{font-size:13px;color:var(--muted);margin:2px 0 10px}.sheet .op{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:52px;padding:0 4px;border-top:1px solid var(--line);text-decoration:none;font-size:16px;font-weight:600}.sheet .op small{font-size:13px;font-weight:400;color:var(--muted);text-align:right}.sheet .op.x{justify-content:center;border:0;margin-top:8px;background:var(--leaf);border-radius:12px}.call.today{background:var(--green);color:#fff}' +
    '@media(min-width:700px){.dhero{margin:0 -32px 16px}.cover .in{padding:40px 32px 0}.stops{padding:0 32px 26px}section{padding:32px 32px 8px}footer{padding:32px}}';

  function isAbroad(country) {
    country = (country || '').trim();
    return !!country && !/^(中国|中华人民共和国|China)$/i.test(country);
  }
  function hasLocal(f) {
    f = f || {};
    return !!(f.local || f.en);
  }
  function uniqJoin(parts) {
    var out = [];
    parts.forEach(function (p) {
      p = (p || '').trim();
      if (p && !out.some(function (o) { return o.indexOf(p) >= 0; })) out.push(p);
    });
    return out.join(', ');
  }
  var PLEASE = {
    '埃及': 'من فضلك خذني إلى هذا المكان', '土耳其': 'Lütfen beni bu adrese götürün', '日本': 'この場所までお願いします',
    '韩国': '이곳으로 가 주세요', '泰国': 'กรุณาพาฉันไปที่นี่', '法国': 'Emmenez-moi à cette adresse, s’il vous plaît',
    '意大利': 'Mi porti a questo indirizzo, per favore', '西班牙': 'Lléveme a esta dirección, por favor', '德国': 'Bitte bringen Sie mich zu dieser Adresse'
  };
  function driverPage(dv) {
    var f = dv.f;
    var ask = PLEASE[f.country];
    return '<div class="drv" id="' + dv.id + '" role="dialog" aria-label="给司机看：' + esc(dv.cn) + '"><a class="x" href="#' + dv.back + '">关闭</a>' +
      (ask ? '<div class="ask" dir="auto">' + esc(ask) + '</div>' : '') + '<div class="ask en">Please take me here</div>' +
      '<div class="big" dir="auto">' + esc(f.local || f.en) + '</div>' +
      (f.address ? '<div class="addr2" dir="auto">' + esc(f.address) + '</div>' : '') +
      (f.en && f.en !== f.local ? '<div class="en2">' + esc(f.en) + '</div>' : '') +
      '<div class="cn">' + esc(uniqJoin([dv.cn, f.city, f.country])) + '</div>' +
      (f.translated ? '<small>名称为 AI 翻译，请以酒店确认单上的名称为准</small>' : '') + '<small>把手机屏幕给司机看</small></div>';
  }

  // 目的地主题：主色（封面）、点缀色、浅底色，以及一条当地风格的花纹
  var THEMES = [
    { key: '土耳其', re: /土耳其|伊斯坦布尔|卡帕多[奇细]亚|棉花堡|安塔利亚|以弗所|库[萨沙]达斯/, label: 'TÜRKİYE', main: '#1F4E79', accent: '#B03A2E', accentD: '#F08A7E', soft: '#EEF3F8', softD: '#16212C', motif: 'star' },
    { key: '埃及', re: /埃及|开罗|卢克索|阿斯旺|赫尔格达|亚历山大/, label: 'مصر · EGYPT', main: '#1D4B5E', accent: '#9A6B12', accentD: '#E2B65C', soft: '#F7F0E2', softD: '#221D14', motif: 'zigzag' },
    { key: '日本', re: /日本|东京|京都|大阪|北海道|奈良|冲绳/, label: '日本 · NIPPON', main: '#2E2A28', accent: '#C23B22', accentD: '#F2836F', soft: '#F5F1EA', softD: '#1E1B19', motif: 'waves' },
    { key: '泰国', re: /泰国|曼谷|清迈|普吉/, label: 'ประเทศไทย · THAILAND', main: '#4E2A78', accent: '#8C6510', accentD: '#E2B65C', soft: '#F4EFF8', softD: '#1D1726', motif: 'diamond' },
    { key: '意大利', re: /意大利|罗马|佛罗伦萨|威尼斯|米兰/, label: 'ITALIA', main: '#7A3B2E', accent: '#2F6B4F', accentD: '#7CC5A0', soft: '#F8F0EA', softD: '#241A16', motif: 'diamond' },
    { key: '法国', re: /法国|巴黎|普罗旺斯|尼斯/, label: 'FRANCE', main: '#23395B', accent: '#A3333D', accentD: '#F08A92', soft: '#EFF2F7', softD: '#171D27', motif: 'dots' },
    { key: '西安', re: /西安|长安|兵马俑|大雁塔/, label: '长安 · XI’AN', main: '#3A2E2A', accent: '#A2382B', accentD: '#F0907F', soft: '#F6F0EA', softD: '#201A17', motif: 'meander' },
    { key: '成都', re: /成都|四川|熊猫|九寨/, label: '蜀 · CHENGDU', main: '#2F5D50', accent: '#C8322A', accentD: '#FF7A6E', soft: '#EDF4F0', softD: '#16211D', motif: 'diamond' },
    { key: '云南', re: /云南|大理|丽江|昆明|洱海|玉龙|香格里拉|西双版纳/, label: '彩云之南 · YUNNAN', main: '#1E4F80', accent: '#C2562A', accentD: '#F59A72', soft: '#EDF3F9', softD: '#151E28', motif: 'dots' }
  ];
  var THEME_CN = { label: '中国 · CHINA', main: '#1F4D3A', accent: '#C8322A', accentD: '#FF7A6E', soft: '#EAF2EC', softD: '#17241E', motif: 'meander' };
  var THEME_ABROAD = { main: '#24363F', accent: '#B5502A', accentD: '#F2956E', soft: '#EFF3F4', softD: '#182023', motif: 'dots' };

  function pickTheme(data) {
    var country = (data.country || '').trim();
    if (isAbroad(country)) {
      var byCountry = THEMES.filter(function (t) { return t.key === country; })[0];
      if (byCountry) return byCountry;
    }
    var hay = [data.title, data.city, country].concat((data.days || []).map(function (d) {
      return Object.keys(d.placeInfo || {}).map(function (n) { return (d.placeInfo[n] || {}).city || ''; }).join(' ') + ' ' + (d.title || '');
    })).join(' ');
    var counts = THEMES.map(function (t) { var m = hay.match(new RegExp(t.re.source, 'g')); return m ? m.length : 0; });
    var best = counts.indexOf(Math.max.apply(null, counts));
    if (counts[best] > 0) return THEMES[best];
    if (isAbroad(country)) { var t = Object.assign({}, THEME_ABROAD); t.label = country; return t; }
    return THEME_CN;
  }

  function motifBand(t) {
    var a = t.accent, m = t.main, tile;
    if (t.motif === 'star') tile = '<path d="M12 4l2.2 5.8L20 12l-5.8 2.2L12 20l-2.2-5.8L4 12l5.8-2.2z" fill="' + a + '"/><circle cx="0" cy="12" r="2" fill="' + m + '"/><circle cx="24" cy="12" r="2" fill="' + m + '"/>';
    else if (t.motif === 'zigzag') tile = '<path d="M0 20L6 6l6 14 6-14 6 14" fill="none" stroke="' + a + '" stroke-width="2"/><path d="M0 22h24" stroke="' + m + '" stroke-width="2"/>';
    else if (t.motif === 'waves') tile = '<g fill="none" stroke-width="1.6"><path d="M0 24a12 12 0 0124 0" stroke="' + m + '"/><path d="M4 24a8 8 0 0116 0" stroke="' + a + '"/><path d="M8 24a4 4 0 018 0" stroke="' + m + '"/></g>';
    else if (t.motif === 'meander') tile = '<path d="M2 21V3h20v14H8V9h8v4" fill="none" stroke="' + a + '" stroke-width="2"/>';
    else if (t.motif === 'diamond') tile = '<path d="M12 3l9 9-9 9-9-9z" fill="none" stroke="' + a + '" stroke-width="2"/><circle cx="12" cy="12" r="2.2" fill="' + m + '"/>';
    else tile = '<circle cx="6" cy="12" r="3.2" fill="' + a + '"/><circle cx="18" cy="12" r="1.8" fill="' + m + '"/>';
    return '<svg class="band" height="24" aria-hidden="true"><defs><pattern id="motif" width="24" height="24" patternUnits="userSpaceOnUse">' + tile + '</pattern></defs><rect width="100%" height="24" fill="url(#motif)"/></svg>';
  }

  function credit(v) {
    var c = v && v.credit;
    if (!c || !c.license) return '';
    return '<p class="cap">图：' + esc(c.artist || '佚名') + ' · ' + esc(c.license) + (c.page ? ' · <a href="' + esc(c.page) + '" target="_blank" rel="noopener">维基共享资源</a>' : '') + '</p>';
  }
  function okImg(v) { return v && typeof v.src === 'string' && /^(data:image\/(jpeg|png|webp);base64,|img\/|https?:\/\/)/.test(v.src); }


  // 路书模板：同一份内容，换不同的版式。业务员在生成器里选，存在 data.template
  var TEMPLATES = [
    { key: 'classic', name: '经典', desc: '颜色取自封面照片，每天一张大图，信息卡片清楚' },
    { key: 'mag', name: '杂志', desc: '米色纸张、大号衬线字，像一本旅行杂志' },
    { key: 'tkt', name: '行程单', desc: '登机牌式航班、等宽时间，像正式出行单据' },
    { key: 'min', name: '清爽', desc: '白底大图、时间轴，干净简单' }
  ];
  var TPL_CSS = { classic: '', mag: '.t-mag{--bg:light-dark(#F4EFE6,#1A1714);--card:light-dark(#FBF8F2,#221E1A);--line:light-dark(#D9CFBE,#3A332B);--ink:light-dark(#2A251F,#EEE7DC);--muted:light-dark(#7A7064,#A79C8E);--leaf:light-dark(#EDE5D7,#26211C)}.t-mag .cover{background:var(--bg);color:var(--ink)}.t-mag .hero img{aspect-ratio:4/5}.t-mag .cover .in{padding:26px 22px 0}.t-mag .org{font-size:12px;letter-spacing:.25em;color:var(--muted);opacity:1}.t-mag .label{color:var(--chili);opacity:1;font-size:12px;letter-spacing:.3em;margin-top:22px;padding-top:14px;border-top:1px solid var(--ink)}.t-mag .cover h1{font-size:clamp(36px,10vw,52px);font-weight:700;line-height:1.1;margin-top:10px}.t-mag .meta{font-family:"Songti SC","STSong","Noto Serif CJK SC","SimSun",serif;color:var(--muted)}.t-mag .stops{display:block;padding:12px 22px 28px;line-height:1.9}.t-mag .stops span{background:none;padding:0;border-radius:0;font-size:14px;color:var(--muted);white-space:normal}.t-mag .stops span+span::before{content:" / ";color:var(--chili)}.t-mag .band{display:none}.t-mag .dnav{background:var(--bg);border-top:1px solid var(--ink);border-bottom:1px solid var(--ink)}.t-mag .dnav a{background:none;border-radius:0;padding:4px 8px;font-family:"Songti SC","STSong","Noto Serif CJK SC","SimSun",serif;font-size:15px}.t-mag h2{font-size:30px;font-weight:700}.t-mag .overview{gap:0;border-top:1px solid var(--ink)}.t-mag .ov{border:0;border-bottom:1px solid var(--line);border-radius:0;background:none;padding:14px 0}.t-mag .ov .d{font-size:30px;font-style:italic;font-weight:400;min-width:1.8em}.t-mag .guide{grid-template-columns:1fr;gap:0;border-top:1px solid var(--ink)}.t-mag .guide div{background:none;border-radius:0;border-bottom:1px solid var(--line);padding:12px 0;display:grid;grid-template-columns:4.5em minmax(0,1fr);gap:12px}.t-mag .guide b{font-size:14px;letter-spacing:.1em}.t-mag .day{border-top:0;padding-top:48px}.t-mag .dhead{display:block;border-top:1px solid var(--ink);padding-top:10px}.t-mag .dhead .k{color:var(--muted)}.t-mag .dhead .no{display:block;font-size:88px;font-weight:400;font-style:italic;line-height:.9;margin-top:8px}.t-mag .dhead .date{display:block;margin-top:6px}.t-mag .day h2{font-size:28px;margin-top:6px}.t-mag .meals{background:none;border-top:1px solid var(--line);border-bottom:1px solid var(--line);border-radius:0;padding:10px 0}.t-mag .place{background:none;border-left:2px solid var(--chili);border-radius:0;padding:4px 0 4px 12px}.t-mag .pth,.t-mag .dph img{border-radius:0}.t-mag .btn,.t-mag .place .btn{border:0;border-bottom:1.5px solid currentColor;border-radius:0;padding:0 2px;min-height:28px}.t-mag .btn.solid{background:none;color:var(--chili)}.t-mag .flight{background:var(--card);border-radius:0;border:1px solid var(--ink)}.t-mag .tip{background:none;border-left:3px solid var(--chili);border-radius:0;padding:4px 0 4px 14px}.t-mag .box,.t-mag .terms,.t-mag .mate{border-radius:0;border-color:var(--ink)}.t-mag .call{border-radius:0;background:var(--ink);color:var(--bg)}.t-mag .call.alt{background:var(--leaf);color:var(--ink)}', tkt: '.t-tkt{--bg:light-dark(#E9ECF0,#0F1317);--card:light-dark(#FFFFFF,#1A2027);--line:light-dark(#D5DAE1,#2C343E);--ink:light-dark(#16202C,#E6EBF1);--muted:light-dark(#5F6B7A,#9AA6B4);--leaf:light-dark(#F3F5F8,#151B21)}.t-tkt h1,.t-tkt h2,.t-tkt h3{font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;letter-spacing:0}.t-tkt .hero img{aspect-ratio:16/9}.t-tkt .cover .in{padding:22px 20px 0}.t-tkt .org{font-size:12px;letter-spacing:.12em}.t-tkt .label{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:12px;letter-spacing:.1em}.t-tkt .cover h1{font-weight:800;font-size:clamp(28px,8vw,40px);line-height:1.2}.t-tkt .meta{margin-top:16px;display:inline-flex;flex-wrap:wrap;gap:0;border:1px solid rgba(255,255,255,.35);border-radius:6px}.t-tkt .meta span{padding:7px 12px;border-right:1px dashed rgba(255,255,255,.35);font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:13px}.t-tkt .meta span:last-child{border-right:0}.t-tkt .stops{padding:16px 20px 22px;gap:2px 0;font-size:13px}.t-tkt .stops span{background:none;border-radius:0;padding:0;opacity:.9}.t-tkt .stops span+span::before{content:"→";margin:0 6px;opacity:.6}.t-tkt .band{display:none}.t-tkt .dnav{background:var(--card)}.t-tkt .dnav a{border-radius:4px;font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:13px}.t-tkt main section{background:var(--card);margin:12px 12px 0;border-radius:10px;padding:20px 16px 12px}.t-tkt h2{font-weight:800;font-size:20px}.t-tkt .ov{border-radius:8px;background:var(--leaf);border:0}.t-tkt .ov .d{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:14px;background:var(--green);color:#fff;padding:2px 8px;border-radius:4px}.t-tkt .guide div{border-radius:8px}.t-tkt .day{border-top:0;padding-top:20px}.t-tkt .dhead{border-bottom:1.5px dashed var(--line);padding-bottom:8px;margin-bottom:12px}.t-tkt .dhead .k{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace}.t-tkt .dhead .no{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:30px}.t-tkt .day h2{font-size:20px}.t-tkt .sched li{grid-template-columns:3.4em minmax(0,1fr)}.t-tkt .time{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:14px;color:var(--chili);padding-top:2px}.t-tkt .place{border-radius:8px}.t-tkt .pth{border-radius:6px}.t-tkt .btn{border-radius:6px;min-height:34px}.t-tkt .meals,.t-tkt .tip,.t-tkt .box,.t-tkt .terms,.t-tkt .mate,.t-tkt .dph img{border-radius:8px}.t-tkt .flight{position:relative;border:0;border-radius:10px;background:var(--green);color:#fff}.t-tkt .flight .fl-top,.t-tkt .flight .fl-row .s,.t-tkt .flight .fl-tip{color:rgba(255,255,255,.75)}.t-tkt .flight .fl-top b{color:#fff}.t-tkt .flight .fl-top .go{color:#FFD27A}.t-tkt .flight .fl-row .t{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace}.t-tkt .flight .fl-mid{color:rgba(255,255,255,.8);border-bottom-color:rgba(255,255,255,.45)}.t-tkt .flight .fl-tip{border-top:1.5px dashed rgba(255,255,255,.4);margin-top:10px;padding-top:8px}.t-tkt .flight::before,.t-tkt .flight::after{content:"";position:absolute;bottom:38px;width:16px;height:16px;border-radius:50%;background:var(--card)}.t-tkt .flight::before{left:-8px}.t-tkt .flight::after{right:-8px}.t-tkt footer{padding-top:20px}.t-tkt .call{border-radius:8px}', min: '.t-min{--bg:light-dark(#FFFFFF,#111111);--card:light-dark(#FFFFFF,#111111);--ink:light-dark(#111111,#EEEEEE);--muted:light-dark(#707070,#A0A0A0);--line:light-dark(#ECECEC,#2A2A2A);--leaf:light-dark(#F5F5F3,#1B1B1B)}.t-min h1,.t-min h2,.t-min h3{font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;font-weight:800;letter-spacing:-.02em}.t-min .cover{background:var(--bg);color:var(--ink)}.t-min .hero{padding:12px 12px 0}.t-min .hero img{border-radius:22px;aspect-ratio:3/4}.t-min .hero .cap{right:22px;bottom:10px}.t-min .cover .in{padding:22px 20px 0}.t-min .org{font-size:13px;color:var(--muted);opacity:1}.t-min .label{display:none}.t-min .cover h1{font-size:clamp(34px,9.5vw,48px);line-height:1.12}.t-min .meta{color:var(--muted)}.t-min .stops span{background:var(--leaf);color:var(--ink)}.t-min .band{display:none}.t-min .dnav{border-bottom:0}.t-min .dnav a{background:none;border:1px solid var(--line)}.t-min .ov{border:0;background:var(--leaf);border-radius:18px}.t-min .ov .d{font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;font-size:15px;font-weight:800;color:var(--ink)}.t-min .guide div{border-radius:16px}.t-min .guide b{color:var(--ink)}.t-min .day{border-top:0;padding-top:40px}.t-min .dhead .k,.t-min .dhead .no{color:var(--muted);font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;font-size:13px;letter-spacing:.1em;font-weight:700}.t-min .day h2{font-size:26px}.t-min .sched{border-left:2px solid var(--line);margin-left:6px;padding-left:18px}.t-min .sched li{border-bottom:0;grid-template-columns:minmax(0,1fr);gap:2px;position:relative}.t-min .sched li::before{content:"";position:absolute;left:-26px;top:15px;width:10px;height:10px;border-radius:50%;background:var(--bg);border:2px solid var(--chili)}.t-min .time{font-size:13px;color:var(--chili)}.t-min .place{border-radius:18px}.t-min .place.has{grid-template-columns:minmax(0,1fr)}.t-min .pth{width:100%;height:auto;aspect-ratio:16/9;border-radius:12px}.t-min .btn{border-color:var(--ink);color:var(--ink)}.t-min .btn.solid{background:var(--ink);color:var(--bg)}.t-min .flight{border:0;background:var(--leaf);border-radius:18px}.t-min .meals,.t-min .tip,.t-min .mate,.t-min .box,.t-min .terms{border-radius:18px}.t-min .tip b{color:var(--ink)}.t-min .call{background:var(--ink);color:var(--bg);border-radius:16px}.t-min .call.alt{background:var(--leaf);color:var(--ink)}' };

  // 行程单：须知做成单据式的表格行
  TPL_CSS.tkt += '.t-tkt .guide{grid-template-columns:minmax(0,1fr);gap:0}.t-tkt .guide div{background:none;border-radius:0;border-bottom:1px dashed var(--line);display:grid;grid-template-columns:5.2em minmax(0,1fr);gap:10px;padding:10px 0}.t-tkt .guide div:last-child{border-bottom:0}.t-tkt .guide b{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;color:var(--muted)}';
  // 清爽：行程一览和须知都做成可以左右滑的卡片
  TPL_CSS.min += '.t-min .overview,.t-min .guide{display:flex;overflow-x:auto;gap:10px;margin:0 -20px;padding:0 20px 4px;scroll-snap-type:x mandatory;scrollbar-width:none}' +
    '.t-min .ov{flex:none;width:72%;display:flex;flex-direction:column;align-items:flex-start;gap:6px;min-height:150px;scroll-snap-align:start;padding:16px 18px}.t-min .ov .d{font-size:40px;line-height:1;color:var(--chili)}.t-min .ov .go{margin-top:auto}' +
    '.t-min .guide div{flex:none;width:62%;scroll-snap-align:start;padding:14px 16px}.t-min .guide b{font-size:15px;margin-bottom:4px}';
  TPL_CSS.tkt += '.t-tkt .dhero{margin:0 -16px 14px}.t-tkt .dhero img{border-radius:10px 10px 0 0}.t-tkt .dhero .dcap .dhead .no{font-size:30px}.t-tkt .call.today{border-radius:8px}';
  TPL_CSS.mag += '.t-mag .dhero img{aspect-ratio:4/5}.t-mag .dhero .dcap h2{font-size:30px}.t-mag .dhero .dcap .dhead .no{font-style:italic;font-weight:400;font-size:52px}.t-mag .call.today{border-radius:0;background:var(--ink);color:var(--bg)}.t-mag .sheet .sh,.t-mag .sheet .op.x{border-radius:0}';
  TPL_CSS.min += '.t-min .dhero{margin:0 -8px 16px}.t-min .dhero img{border-radius:18px}.t-min .dhero .dcap{border-radius:0 0 18px 18px}.t-min .call.today{background:var(--ink);color:var(--bg);border-radius:16px}.t-min .sheet .sh{border-radius:24px 24px 0 0}';

  // 封面照片取色：只看照片下面 60%（上面多半是天空），找占得多又有颜色的几种，路书用它做主色
  function rgbHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 2, h = 0, s = 0;
    if (M !== m) { var d = M - m; s = l > 0.5 ? d / (2 - M - m) : d / (M + m); h = (M === r ? (g - b) / d + (g < b ? 6 : 0) : M === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60; }
    return [h, s, l];
  }
  function photoColors(src) {
    return new Promise(function (ok, no) {
      var img = new Image();
      if (!/^data:|^blob:/.test(src)) img.crossOrigin = 'anonymous';
      img.onerror = function () { no(new Error('图片读不出来')); };
      img.onload = function () {
        try {
          var c = document.createElement('canvas'); c.width = c.height = 48;
          var x = c.getContext('2d'), w = img.naturalWidth, h = img.naturalHeight;
          x.drawImage(img, 0, h * 0.4, w, h * 0.6, 0, 0, 48, 48);
          var px = x.getImageData(0, 0, 48, 48).data, B = {};
          for (var i = 0; i < px.length; i += 4) {
            var k = (px[i] >> 5) + ',' + (px[i + 1] >> 5) + ',' + (px[i + 2] >> 5), b = B[k] || (B[k] = [0, 0, 0, 0]);
            b[0] += px[i]; b[1] += px[i + 1]; b[2] += px[i + 2]; b[3]++;
          }
          var all = Object.keys(B).map(function (k) { var b = B[k]; return { n: b[3], c: rgbHsl(b[0] / b[3], b[1] / b[3], b[2] / b[3]) }; })
            .filter(function (b) { return b.n > 20 && b.c[2] > 0.15 && b.c[2] < 0.75 && b.c[1] > 0.12; })
            .sort(function (a, b) { return b.n * (0.4 + b.c[1]) - a.n * (0.4 + a.c[1]); });
          var out = [];
          all.forEach(function (b) {
            if (out.length < 4 && out.every(function (o) { return hueGap(o[0], b.c[0]) > 25; })) out.push([Math.round(b.c[0]), Math.round(b.c[1] * 100) / 100]);
          });
          ok(out);
        } catch (e) { no(e); }
      };
      img.src = src;
    });
  }
  function hueGap(a, b) { var d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
  function hsl(h, s, l) { return 'hsl(' + Math.round(h) + ' ' + Math.round(s * 100) + '% ' + Math.round(l * 100) + '%)'; }
  // 取出的颜色 → 路书用的几种颜色：深色做封面，另一种有彩度的做点缀，再调出很淡的底色和分隔线
  function paletteCss(p) {
    var c = (p && p.cands) || [], m = c[p.pick || 0] || c[0];
    if (!m) return '';
    var a = c.filter(function (x) { return x !== m && hueGap(x[0], m[0]) > 40 && x[1] > 0.25; })[0] || [(m[0] + 30) % 360, 0.55];
    var h = m[0], s = Math.min(m[1], 0.45), as = Math.max(0.45, Math.min(a[1], 0.75));
    return ':root{--green:' + hsl(h, s, 0.24) + ';--chili:light-dark(' + hsl(a[0], as, 0.42) + ',' + hsl(a[0], 0.6, 0.68) + ');--leaf:light-dark(' + hsl(h, 0.3, 0.93) + ',' + hsl(h, 0.25, 0.14) + ')' +
      ';--bg:light-dark(' + hsl(h, 0.28, 0.975) + ',' + hsl(h, 0.2, 0.07) + ');--line:light-dark(' + hsl(h, 0.2, 0.86) + ',' + hsl(h, 0.15, 0.2) + ');--card:light-dark(#fff,' + hsl(h, 0.2, 0.1) + ')}';
  }
  function swatch(c) { return hsl(c[0], Math.min(c[1], 0.45), 0.24); }

  function renderRoadbook(data) {
    var city = (data.city || '').trim();
    var nav = function (kw) {
      return 'https://uri.amap.com/search?keyword=' + encodeURIComponent(kw) + (city ? '&city=' + encodeURIComponent(city) : '') + '&src=ai-roadbook';
    };
    var linkBtn = function (url, label, solid) { return '<a class="btn' + (solid ? ' solid' : '') + '" href="' + esc(url) + '" target="_blank" rel="noopener">' + (solid ? ICO_NAV : '') + esc(label) + '</a>'; };
    var telBtn = function (n) { return '<a class="btn" href="tel:' + esc(n.replace(/[\s-]/g, '')) + '">' + ICO_TEL + esc(n) + '</a>'; };
    var days = data.days || [];
    var stops = [];
    days.forEach(function (d) { (d.places || []).forEach(function (p) { if (!NOT_STOP.test(p) && stops.indexOf(p) < 0) stops.push(p); }); });
    // 几晚：线路名里写了（“5晚7日”“7天6晚”）就用它；否则数有酒店的晚上（飞机上过夜不算）；都没有才用天数减一
    var tm = /(\d+)\s*晚\s*(\d+)\s*[日天]/.exec(data.title || '') || /(\d+)\s*[日天]\s*(\d+)\s*晚/.exec(data.title || '');
    var withHotel = days.filter(function (d) { return d.hotel && !/^(无|飞机上|机上|温暖的家)/.test(d.hotel); }).length;
    var nights = tm ? +(/晚\s*\d+\s*[日天]/.test(tm[0]) ? tm[1] : tm[2]) : (withHotel || (days.length > 1 ? days.length - 1 : 0));
    var meta = [rangeText(data.startDate, days.length) && '<span><b>' + esc(rangeText(data.startDate, days.length)) + '</b></span>',
      days.length && '<span>' + days.length + '天' + (nights ? nights + '晚' : '') + '</span>',
      data.pax && '<span>' + esc(data.pax) + '人</span>'].filter(Boolean).join('');

    var th = pickTheme(data);
    var themeCss = ':root{--green:' + th.main + ';--chili:light-dark(' + th.accent + ',' + th.accentD + ');--leaf:light-dark(' + th.soft + ',' + th.softD + ')}';
    if (data.palette) themeCss += paletteCss(data.palette);
    var tpl = TPL_CSS.hasOwnProperty(data.template) ? data.template : 'classic';
    themeCss += TPL_CSS[tpl];
    var drivers = [], sheets = [], abroadAny = false;
    var flightCard = function (f, i) {
      var dt = dayDate(data.startDate, i) && data.startDate ? (function () { var x = new Date(data.startDate + 'T00:00:00'); x.setDate(x.getDate() + i); return '' + x.getFullYear() + ('0' + (x.getMonth() + 1)).slice(-2) + ('0' + x.getDate()).slice(-2); })() : '';
      var url = 'https://flights.ctrip.com/actualtime/detail?flightNo=' + encodeURIComponent(f.no) + (dt ? '&date=' + dt : '');
      var end = function (x, r) { return '<div' + (r ? ' class="r"' : '') + '><div class="t">' + esc(x.time || '--:--') + '</div><div class="c">' + esc(uniqJoin([x.code, x.terminal]).replace(', ', ' ')) + '</div><div class="s">' + esc(x.city) + '</div></div>'; };
      return '<a class="flight" href="' + esc(url) + '" target="_blank" rel="noopener"><div class="fl-top"><span><b>' + esc(f.no) + '</b>' + esc(uniqJoin([f.airline, f.aircraft]).replace(', ', ' · ')) + '</span><span class="go">查航班动态 ›</span></div>' +
        '<div class="fl-row">' + end(f.dep) + '<div class="fl-mid">' + esc(f.duration || '飞行') + '</div>' + end(f.arr, true) + '</div>' +
        '<div class="fl-tip">时间均为当地时间 · 建议提前 3 小时到机场 · 也可以在航旅纵横 App 搜 ' + esc(f.no) + '</div></a>';
    };
    var mealsBox = function (d) {
      var m = d.meals || {}, rows = [['早', m.b], ['午', m.l], ['晚', m.d], ['住', d.hotel]].filter(function (r) { return r[1]; });
      if (!rows.length) return d.chips && d.chips.length ? '<div class="chips">' + d.chips.map(function (c) { return '<span>' + esc(c) + '</span>'; }).join('') + '</div>' : '';
      return '<div class="meals">' + rows.map(function (r) { return '<div><b>' + r[0] + '</b><span>' + esc(r[1]) + '</span></div>'; }).join('') + '</div>';
    };
    var dayHtml = days.map(function (d, i) {
      var places = (d.places || []).slice();
      var used = [];
      var desc = d.placeDesc || {};
      var info = d.placeInfo || {};
      // 每个地点只放一个「导航」按钮，点开后从底部选地图 App；境外再加「给司机看」
      var navOpts = function (p) {
        var f = info[p] || {};
        var country = f.country || data.country || '';
        if (!isAbroad(country)) {
          var c = f.city || city;
          var aq = uniqJoin([p, f.address, c]);
          return [{ t: '苹果地图', s: 'iPhone 自带', u: 'https://maps.apple.com/?daddr=' + encodeURIComponent(aq) + '&dirflg=d' },
            { t: '高德地图', s: '国内最常用', u: 'https://uri.amap.com/search?keyword=' + encodeURIComponent(p) + (c ? '&city=' + encodeURIComponent(c) : '') + '&callnative=1&src=ai-roadbook' }];
        }
        abroadAny = true;
        var dest = f.local ? uniqJoin([f.local, f.address]) : uniqJoin([f.en || p, f.address, f.city, country]);
        var out = [{ t: 'Google 地图', s: '境外最准', u: 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(dest) + '&travelmode=driving' },
          { t: '苹果地图', s: 'iPhone 自带', u: 'https://maps.apple.com/?daddr=' + encodeURIComponent(dest) + '&dirflg=d' }];
        if (hasLocal(f)) {
          var id = 'drv-' + (drivers.length + 1);
          drivers.push({ id: id, back: 'day' + (i + 1), cn: p, f: { local: f.local, en: f.en, address: f.address, city: f.city, country: country, translated: f.translated } });
          out.push({ t: '给司机看', s: '显示当地语言的地名和地址', u: '#' + id, here: true });
        }
        return out;
      };
      var navBtn = function (p, sub) {
        var id = 'nv-' + (sheets.length + 1);
        sheets.push('<div class="sheet" id="' + id + '" role="dialog" aria-label="' + esc('导航到 ' + p) + '"><a class="shade" href="#x" aria-label="关闭"></a><div class="sh"><div class="grab"></div><b class="st">' + esc(p) + '</b>' +
          (sub ? '<div class="sa" dir="auto">' + esc(sub) + '</div>' : '<div class="sa">选一个地图 App</div>') +
          navOpts(p).map(function (o) { return '<a class="op" href="' + esc(o.u) + '"' + (o.here ? '' : ' target="_blank" rel="noopener"') + '>' + esc(o.t) + '<small>' + esc(o.s) + '</small></a>'; }).join('') +
          '<a class="op x" href="#x">取消</a></div></div>');
        return '<a class="btn solid" href="#' + id + '">' + ICO_NAV + '导航</a>';
      };
      var card = function (p, phone) {
        var f = info[p] || {};
        var sub = uniqJoin([f.local && f.local !== p ? f.local : '', f.address]);
        var pic = okImg(f.img);
        var name = '<span class="pn">' + esc(p) + (f.visit ? '<span class="vt">' + esc(f.visit) + '</span>' : '') + '</span>';
        return '<div class="place' + (pic ? ' has' : '') + '">' + (pic ? '<img class="pth" src="' + esc(f.img.src) + '" alt="' + esc(p) + '" loading="lazy">' : '') + '<div>' +
          (desc[p] ? '<details class="pdx"><summary class="ph">' + name + '</summary><p class="pd">' + esc(desc[p]) + '</p></details>' : '<div class="ph">' + name + '</div>') +
          (sub ? '<div class="addr" dir="auto">' + esc(sub) + '</div>' : '') +
          (pic ? credit(f.img) : '') +
          '<div class="acts">' + navBtn(p, sub) + (phone ? telBtn(phone) : '') + '</div></div></div>';
      };
      var items = (d.items || []).map(function (it) {
        var inItem = it.p && it.p.length ? places.filter(function (p) { return it.p.indexOf(p) >= 0 && used.indexOf(p) < 0; })
          : places.filter(function (p) { return it.w.indexOf(p) >= 0; });
        inItem = inItem.filter(function (p) { return !inItem.some(function (q) { return q !== p && q.indexOf(p) >= 0; }); });
        inItem.forEach(function (p) { if (used.indexOf(p) < 0) used.push(p); });
        var phone = it.w.match(PHONE_RE);
        var cards = inItem.map(function (p, k) { return card(p, k === 0 && phone ? phone[0] : ''); }).join('');
        return '<li><span class="time">' + esc(it.t) + '</span><div><div class="what">' + esc(it.w) + '</div>' + cards + '</div></li>';
      }).join('');
      var extra = places.filter(function (p) { return used.indexOf(p) < 0; });
      if (extra.length) {
        items += '<li><span class="time">地点</span><div>' + extra.map(function (p) { return card(p, ''); }).join('') + '</div></li>';
      }
      var dphotos = (d.photos || []).filter(okImg);
      var heroP = places.filter(function (p) { return okImg((info[p] || {}).img); })[0];
      var hero = dphotos.length ? dphotos[0].src : heroP ? info[heroP].img.src : '';
      if (dphotos.length) dphotos = dphotos.slice(1);
      var head = '<div class="dhead"><span class="k">DAY</span><span class="no">' + (i < 9 ? '0' : '') + (i + 1) + '</span><span class="date">' + esc(dayDate(data.startDate, i)) + '</span></div><h2>' + esc(d.title) + '</h2>';
      return '<section class="day' + (hero ? ' hashero' : '') + '" id="day' + (i + 1) + '">' +
        (hero ? '<figure class="dhero"><img src="' + esc(hero) + '" alt="' + esc(d.title) + '" loading="lazy"><div class="dcap">' + head + '</div></figure>' : head) +
        (dphotos.length ? '<div class="dph">' + dphotos.map(function (x) { return '<img src="' + esc(x.src) + '" alt="' + esc(d.title) + '" loading="lazy">'; }).join('') + '</div>' : '') + (d.flights || []).map(function (f) { return flightCard(f, i); }).join('') + mealsBox(d) +
        '<ol class="sched">' + items + '</ol>' + (d.tip ? '<div class="tip"><b>' + (isAbroad(data.country) ? '当地贴士' : '贴士') + '</b>' + esc(d.tip) + '</div>' : '') + '</section>';
    }).join('');

    var overview = days.map(function (d, i) {
      var sub = [dayDate(data.startDate, i)].concat((d.places || []).filter(function (p) { return !NOT_STOP.test(p); }).slice(0, 3)).filter(Boolean).join(' · ');
      return '<a class="ov" href="#day' + (i + 1) + '"><span class="d">D' + (i + 1) + '</span><span><div class="t">' + esc(d.title) + '</div><div class="s">' + esc(sub) + '</div></span><span class="go">查看 ›</span></a>';
    }).join('');

    var list = function (arr) { return '<ul>' + arr.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'; };
    var fees = (data.include.length || data.exclude.length) ? '<section id="fees"><h2>费用说明</h2><div class="cols">' +
      (data.include.length ? '<div class="box"><h3>已包含</h3>' + list(data.include) + '</div>' : '') +
      (data.exclude.length ? '<div class="box"><h3>不包含</h3>' + list(data.exclude) + '</div>' : '') + '</div></section>' : '';
    var mates = (data.contacts || []).filter(function (c) { return c && (c.name || c.tel) && c.photo && okImg(c.photo); });
    var team = mates.length ? '<section><h2>你的领队与司机</h2><div class="team">' + (data.contacts || []).filter(function (c) { return c && (c.name || c.tel); }).map(function (c) {
      return '<div class="mate">' + (okImg(c.photo) ? '<img src="' + esc(c.photo.src) + '" alt="' + esc(c.role + ' ' + c.name) + '" loading="lazy">' : '<span></span>') +
        '<div><div class="r">' + esc(c.role) + '</div><b>' + esc(c.name) + '</b>' + (c.tel ? telBtn(c.tel) : '') + '</div></div>';
    }).join('') + '</div></section>' : '';
    var guide = (data.guide || []).slice();
    if (abroadAny) guide.push({ k: '上网', v: '建议买当地电话卡；用国内卡漫游时 Google 地图可能打不开，可改用苹果地图' }, { k: '打车', v: '点地点旁的「给司机看」，把屏幕给司机，上面是当地语言的地名和地址' });
    var guideHtml = guide.length ? '<section><h2>' + (isAbroad(data.country) ? '目的地须知' : '出行须知') + '</h2><div class="guide">' + guide.map(function (g) { return '<div><b>' + esc(g.k) + '</b><span>' + esc(g.v) + '</span></div>'; }).join('') + '</div></section>' : '';
    var fold = function (t) { return t.trim().split(/\n+/).map(function (ln) { ln = ln.trim(); return /^[^\s，。]{2,16}[：:]$/.test(ln) || /^《.*》$/.test(ln) ? '<h4>' + esc(ln.replace(/[：:]$/, '')) + '</h4>' : '<p>' + esc(ln) + '</p>'; }).join(''); };
    var specialHtml = (data.special || '').trim() ? '<section id="special"><details class="terms"><summary>本团说明（签证材料、自费项目等，点开查看）</summary>' + fold(data.special) + '</details></section>' : '';
    var termsHtml = (data.terms || '').trim() ? '<section id="terms"><details class="terms"><summary>条款说明（退改、免责等，点开查看）</summary>' +
      data.terms.trim().split(/\n+/).map(function (ln) { ln = ln.trim(); return /^[^\s，。]{2,16}[：:]$/.test(ln) || /^《.*》$/.test(ln) ? '<h4>' + esc(ln.replace(/[：:]$/, '')) + '</h4>' : '<p>' + esc(ln) + '</p>'; }).join('') + '</details></section>' : '';
    var notes = data.notes.length ? '<section><h2>出行提示</h2><ol class="notes">' + data.notes.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol></section>' : '';
    var contacts = (data.contacts || []).filter(function (c) { return c && c.tel; });
    var today = days.length > 1 ? '<a class="call today" id="today" href="#day1"><b>今天的行程</b><small>' + (data.startDate ? '出发前显示第 1 天' : '从第 1 天看起') + '</small></a>' : '';
    // 出发后打开，「今天的行程」直接跳到当天
    var todayJs = today && data.startDate ? '<script>(function(){var a=document.getElementById("today"),s=new Date(' + JSON.stringify(data.startDate + 'T00:00:00') + '),t=new Date(),n=' + days.length + ';if(!a||isNaN(s))return;var i=Math.floor((new Date(t.getFullYear(),t.getMonth(),t.getDate())-s)/864e5);if(i<0)return;var m=a.querySelector("small");if(i>=n){m.textContent="行程已结束，回到第 1 天";return;}a.href="#day"+(i+1);m.textContent="今天是第 "+(i+1)+" 天";})();</script>' : '';
    var bar = (today || contacts.length) ? '<nav class="bar" aria-label="常用">' + '<div class="in">' + today + contacts.map(function (c, i) {
      return '<a class="call' + (i || today ? ' alt' : '') + (c.photo && okImg(c.photo) ? ' pic' : '') + '" href="tel:' + esc(c.tel.replace(/[\s-]/g, '')) + '">' + (c.photo && okImg(c.photo) ? '<img src="' + esc(c.photo.src) + '" alt="">' : '') + '<b>致电' + esc(c.role) + ' ' + esc(c.name) + '</b><small>' + esc(c.tel) + '</small></a>';
    }).join('') + '</div></nav>' : '';

    return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>' + esc(data.title || '行程路书') + '</title><style>' + CSS + themeCss + '</style></head><body class="t-' + tpl + '">' +
      '<header class="cover"><div class="wrap">' + (okImg(data.cover) ? '<figure class="hero"><img src="' + esc(data.cover.src) + '" alt="' + esc(data.title || '') + '">' + credit(data.cover) + '</figure>' : '') + '<div class="in"><div class="org">' + esc(data.org || '') + ' · 出行手册</div>' + (th.label ? '<div class="label">' + esc(th.label) + '</div>' : '') + '<h1>' + esc(data.title || '行程路书') + '</h1><div class="meta">' + meta + '</div></div>' +
      '<div class="stops">' + stops.slice(0, 8).map(function (s) { return '<span>' + esc(s) + '</span>'; }).join('') + '</div></div></header>' +
      (days.length > 1 ? '<nav class="dnav" aria-label="按天跳转"><div class="wrap">' + days.map(function (d, i) { return '<a href="#day' + (i + 1) + '">D' + (i + 1) + '</a>'; }).join('') + '<a href="#fees">费用</a></div></nav>' : '') +
      '<main class="wrap">' + (days.length ? '<section><h2>行程一览</h2><div class="overview">' + overview + '</div></section>' : '') +
      guideHtml +
      team + dayHtml + fees + notes + specialHtml + termsHtml + '</main>' +
      '<footer class="wrap">' + esc(data.org || '') + ' · 本路书由 AI 路书工具生成。地名和地址由 AI 整理，出发前请以导游通知为准。</footer>' + bar + sheets.join('') + drivers.map(driverPage).join('') + todayJs + '</body></html>';
  }

  global.Roadbook = { templates: TEMPLATES, photoColors: photoColors, swatch: swatch, parseItinerary: parseItinerary, buildDay: buildDay, detectPlaces: detectPlaces, renderRoadbook: renderRoadbook, fromAI: fromAI, isAbroad: isAbroad, hasLocal: hasLocal };
})(window);
