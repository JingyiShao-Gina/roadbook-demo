/* 游客邦询报价 MVP · 网上演示版引擎
   和本地版同一套规则：资源库查价、核价、预算检查、下单检查、补价、改价、版本。
   演示版不调用 AI：需求整理和出方案用的是真实跑过一次的 AI 结果；改需求用简单规则代替 AI。
   数据只存在打开它的浏览器里。 */
(function () {
  'use strict';
  var D = window.DEMO, KEY = 'ykbQuoteDemo.v1';
  var USAGE_CN = { quote_basis: '正式价', reference: '参考价', risk_note: '仅风险提示' };
  var PICK_CN = { low: '同等级里偏经济', mid: '同等级里位置好', high: '同等级里最好' };
  var UPGRADE_WORDS = ['阿布辛贝', '金字塔内部', '热气球', '游轮', '帆船', '努比亚'];
  var clone = function (o) { return JSON.parse(JSON.stringify(o)); };
  var ymd = function (d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  var today = function () { return ymd(new Date()); };
  var addDays = function (n) { var d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
  var now = function () { return today() + ' ' + new Date().toTimeString().slice(0, 5); };
  var fmt = function (n) { return Number(n).toLocaleString('en-US'); };

  // ---------------- 存储（浏览器本地） ----------------
  var st;
  function fresh() { return { seq: 1, vseq: 1, inquiries: [], versions: [], extra: [], settings: clone(D.settings) }; }
  function load() { try { st = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch (e) { st = fresh(); } }
  function save() { localStorage.setItem(KEY, JSON.stringify(st)); }
  load();
  function resources() { return D.resources.concat(st.extra); }

  // ---------------- 资源库 ----------------
  function search(dest, cat, city, level, kw, date, usableOnly) {
    if (usableOnly === undefined) usableOnly = true;
    return resources().filter(function (r) {
      if (dest && r.destination !== dest) return false;
      if (cat && r.category !== cat) return false;
      if (level && r.serviceLevel !== level) return false;
      if (city && !(r.city === city || r.city === '全程')) return false;
      if (kw && r.resourceName.indexOf(kw) < 0) return false;
      if (usableOnly) {
        if (!r.isActive || r.reviewStatus !== 'approved' || ['quote_basis', 'reference'].indexOf(r.usageLevel) < 0) return false;
        if (date && ((r.validFrom && r.validFrom > date) || (r.validTo && r.validTo < date))) return false;
      }
      return true;
    }).map(function (r) { var x = clone(r); x['价格类型'] = USAGE_CN[r.usageLevel] || r.usageLevel; return x; })
      .sort(function (a, b) { return (a.category + a.city).localeCompare(b.category + b.city) || a.baseMax - b.baseMax; });
  }
  function addPrice(r) {
    var id = 1000 + st.extra.length + 1;
    st.extra.push(Object.assign({ id: id, destination: '埃及', currency: 'CNY', source: 'sales_confirmed', usageLevel: 'quote_basis', confidence: 90,
      reviewStatus: 'approved', isActive: true, note: '销售核价回填', validFrom: today(), validTo: null, serviceLevel: null }, r, { baseMax: r.baseMax || r.baseMin }));
    return id;
  }
  function pick(c, p) { c = c.slice().sort(function (a, b) { return a.baseMax - b.baseMax; }); return p === 'low' ? c[0] : p === 'high' ? c[c.length - 1] : c[Math.floor((c.length - 1) / 2)]; }
  function priceItem(it, dest, date, s) {
    var cnt = it.count || 1, times = it.times || 1, qty = cnt * times;
    var c = search(dest, it.category, it.city, it.level, it.keyword, date);
    var basis = c.filter(function (x) { return x.usageLevel === 'quote_basis'; }), ref = c.filter(function (x) { return x.usageLevel === 'reference'; });
    var out = { label: it.label || it.keyword || ((it.city || '') + (it.level || '') + (it.category || '')), category: it.category || null, city: it.city || null, level: it.level || null, count: cnt, times: times, qty: qty };
    var hit, unit, status, how;
    if (basis.length) { hit = pick(basis, it.pick || 'mid'); unit = hit.baseMax; status = '已核价'; how = '资源库正式价'; }
    else if (ref.length) { hit = pick(ref, 'high'); unit = Math.ceil(hit.baseMax * (1 + s.reference_buffer_pct / 100)); status = '参考价'; how = '参考价区间 ¥' + hit.baseMin + '–' + hit.baseMax + '，取上限 + ' + s.reference_buffer_pct + '% 缓冲'; }
    else {
      var risks = search(dest, it.category, it.city, it.level, it.keyword, null, false), why = '资源库里没有这一项';
      if (risks.length) { var r0 = risks[0], k = r0.reviewStatus !== 'approved' ? r0.reviewStatus : r0.usageLevel; why = { draft: '有记录但还没审核', risk_note: '只有风险提示，不能算价' }[k] || '有记录但已过期或停用'; }
      return Object.assign(out, { status: '待核价', unit_price: null, subtotal: null, resource: null, how: why + '，请销售向供应商询价' });
    }
    return Object.assign(out, { status: status, unit_price: unit, subtotal: unit * qty, how: how,
      resource: { id: hit.id, name: hit.resourceName, city: hit.city, unit: hit.unit, usage: hit['价格类型'], note: hit.note, baseMin: hit.baseMin, baseMax: hit.baseMax } });
  }
  function profitOf(cost, pax, cfg) { return cfg.mode === 'ratio' ? Math.round(cost * cfg.value) : Math.round(cfg.value * pax); }
  function pricePlan(plan) {
    var s = st.settings, pax = plan.pax, lines = plan.items.map(function (it) { return priceItem(it, plan.destination || '埃及', plan.date, s); });
    var missing = lines.filter(function (l) { return l.status === '待核价'; }), refs = lines.filter(function (l) { return l.status === '参考价'; });
    var known = lines.reduce(function (a, l) { return a + (l.subtotal || 0); }, 0);
    var res = { name: plan.name, tier: plan.tier, destination: plan.destination || '埃及', date: plan.date, pax: pax, includes_flight: !!plan.includes_flight, lines: lines,
      counts: { '已核价': lines.length - missing.length - refs.length, '参考价': refs.length, '待核价': missing.length },
      settings_used: { profit: s.profit, min_profit: s.min_profit, reference_buffer_pct: s.reference_buffer_pct, quote_valid_days: s.quote_valid_days },
      valid_until: addDays(s.quote_valid_days) };
    if (missing.length) return Object.assign(res, { status: '待核价', cost_known: known, cost: null, price: null, per_head: null, message: '还有 ' + missing.length + ' 项待核价，不出正式总价；已核部分成本 ¥' + fmt(known) });
    var profit = profitOf(known, pax, s.profit);
    if (s.min_profit.enabled !== false) profit = Math.max(profit, profitOf(known, pax, s.min_profit));
    var per = Math.ceil((known + profit) / pax / s.round_per_head_to) * s.round_per_head_to, price = per * pax;
    return Object.assign(res, { status: refs.length ? '参考价' : '正式价', cost: known, profit: price - known, price: price, per_head: per, cost_per_head: Math.round(known / pax),
      message: refs.length ? '含参考价项目，整份标「参考价，以最终核价为准」' : '全部已核价' });
  }
  function checkBudget(q, budget, inclFlight) {
    var out = { budget_per_head: budget, budget_includes_flight: inclFlight, quote_includes_flight: q.includes_flight };
    if (q.per_head == null) return Object.assign(out, { result: '无法比较', reason: '报价还有待核价项，没有总价' });
    var per = q.per_head, note = '';
    if (inclFlight && !q.includes_flight) {
      var fl = search(q.destination, '国际机票', null, null, null, q.date);
      if (!fl.length) return Object.assign(out, { result: '口径不一致', reason: '客户预算含机票、报价不含，且资源库没有机票参考价' });
      var add = Math.ceil(Math.max.apply(null, fl.map(function (x) { return x.baseMax; })) * (1 + st.settings.reference_buffer_pct / 100) / 10) * 10;
      per += add; note = '客户预算含机票、报价不含：按机票参考价上限加 ¥' + fmt(add) + '/人后再比较';
    } else if (q.includes_flight && !inclFlight) note = '报价含机票、客户预算不含：请先和客户确认预算口径';
    var diff = per - budget;
    Object.assign(out, { compare_per_head: per, diff_per_head: diff, diff_total: diff * q.pax, align_note: note, result: diff > 0 ? '超预算' : '在预算内' });
    if (diff > 0) out.suggest = ['让 AI 出降成本改法，生成新版本后重新核价', '销售和客户沟通预算，或推荐 A 方案'];
    return out;
  }
  function checkOrder(q, b) {
    var m = st.settings.min_profit, rules = [];
    rules.push({ rule: '全部已核价', ok: q.status === '正式价', detail: '已核价 ' + q.counts['已核价'] + '，参考价 ' + q.counts['参考价'] + '，待核价 ' + q.counts['待核价'] });
    if (q.cost == null) rules.push({ rule: '不低于成本 + 最低利润', ok: false, detail: '还没有总价' });
    else {
      var floor = q.cost + (m.enabled !== false ? profitOf(q.cost, q.pax, m) : 0);
      rules.push({ rule: '不低于成本 + 最低利润', ok: q.price >= floor, detail: '对客价 ¥' + fmt(q.price) + '，底价 ¥' + fmt(floor) + '（最低利润：' + (m.mode === 'ratio' ? '按成本 ' + Math.round(m.value * 100) + '%' : '每人 ¥' + m.value) + '）' });
    }
    if (b) rules.push({ rule: '预算口径一致', ok: !(b.align_note || '').startsWith('报价含机票'), detail: b.align_note || '一致' });
    var ok = rules.every(function (r) { return r.ok; });
    return { can_order: ok, rules: rules, next: ok ? null : '不满足的项：补价（问供应商）或主管批准并记录原因' };
  }

  // ---------------- 方案 → 资源清单（数量由程序算） ----------------
  function nightHotels(route, nights, plan, ov) {
    var map = {}; (ov || []).forEach(function (o) { if (o.night) map[+o.night] = o; });
    var g = [];
    for (var n = 1; n <= nights; n++) {
      var city = route[n - 1].overnight, o = map[n] || {}, lvl = o.level || plan.hotel_level || '四星', p = o.pick || plan.hotel_pick || 'mid', last = g[g.length - 1];
      if (last && last[0] === city && last[1] === lvl && last[2] === p && last[4] === n - 1) last[4] = n; else g.push([city, lvl, p, n, n]);
    }
    return g;
  }
  function buildItems(route, common, plan, n, ov) {
    var pax = +n.pax || 20, days = +n.days || route.length, nights = +n.nights || days - 1, rooms = Math.ceil(pax / 2), items = [];
    nightHotels(route, nights, plan, ov).forEach(function (g) {
      var span = g[3] === g[4] ? '第' + g[3] + '晚' : '第' + g[3] + '–' + g[4] + '晚';
      if (g[0] === '游轮') items.push({ label: '尼罗河' + g[1] + '游轮 ' + span, category: '游轮', level: g[1], count: pax, times: g[4] - g[3] + 1, pick: g[2] });
      else items.push({ label: g[0] + g[1] + '酒店 ' + span, category: '酒店', city: g[0], level: g[1], count: rooms, times: g[4] - g[3] + 1, pick: g[2] });
    });
    var veh = plan.vehicle || '45 座旅游大巴', kw = /豪华/.test(veh) ? '豪华大巴' : /中巴/.test(veh) ? '中巴' : '旅游大巴';
    items.push({ label: veh, category: '用车', keyword: kw, count: 1, times: days });
    items.push({ label: '中文导游', category: '导游', keyword: '中文导游', count: 1, times: days });
    if (plan.expert_guide) items.push({ label: '埃及学专业讲解（博物馆、金字塔）', category: '导游', keyword: '专业讲解', count: 1, times: 2 });
    (common.inland || []).forEach(function (k) { if (k.indexOf('阿布辛贝') < 0) items.push({ label: k, category: '内陆交通', keyword: k, count: /包车/.test(k) ? Math.ceil(pax / 45) : pax, times: 1 }); });
    (common.core_tickets || []).forEach(function (k) { if (!UPGRADE_WORDS.some(function (w) { return k.indexOf(w) >= 0; })) items.push({ label: k + '门票', category: '门票', keyword: k, count: pax, times: 1 }); });
    (plan.upgrades || []).filter(function (u, i, a) { return a.indexOf(u) === i; }).forEach(function (k) {
      if (k.indexOf('游轮') >= 0) return;
      items.push({ label: k, keyword: k, count: pax, times: 1 });
      if (k.indexOf('阿布辛贝') >= 0) items.push({ label: '阿斯旺—阿布辛贝 往返包车', category: '内陆交通', keyword: '阿布辛贝', count: Math.ceil(pax / 45), times: 1 });
    });
    var meals = plan.meals || {}, tot = Object.keys(meals).reduce(function (a, k) { return a + (+meals[k] || 0); }, 0);
    if (!tot) meals = { '标准团餐': (days - 1) * 2 };
    Object.keys(meals).forEach(function (k) { if (+meals[k] > 0) items.push({ label: k, category: '餐饮', keyword: k.replace('埃及', '').replace('餐厅', ''), count: pax, times: +meals[k] }); });
    if (n.visa_included !== false) items.push({ label: '埃及旅游团队签证', category: '签证', keyword: '团队签证', count: pax, times: 1 });
    if (n.flight_included) items.push({ label: '北京—开罗 往返国际机票', category: '国际机票', count: pax, times: 1 });
    items.push({ label: '导游司机小费', category: '杂项', keyword: '小费', count: pax, times: days });
    items.push({ label: '境外旅游意外险', category: '杂项', keyword: '意外险', count: pax, times: 1 });
    return items;
  }
  function planSummary(p) {
    var m = Object.keys(p.meals || {}).filter(function (k) { return +p.meals[k]; }).map(function (k) { return k + ' ' + p.meals[k] + ' 次'; }).join('、');
    return ['酒店：' + p.hotel_level + '，' + (PICK_CN[p.hotel_pick] || ''), '用车：' + p.vehicle + (p.expert_guide ? '；加埃及学专业讲解' : ''),
      '升级体验：' + ((p.upgrades || []).join('、') || '不含（列为可选自费）'), '餐：' + (m || '标准团餐')];
  }
  function describeChanges(oldQ, newQ) {
    var a = {}, b = {}, out = [];
    oldQ.lines.forEach(function (l) { a[l.label] = l; }); newQ.lines.forEach(function (l) { b[l.label] = l; });
    Object.keys(b).forEach(function (k) { if (!a[k]) out.push('新增：' + k + '（' + b[k].status + '）'); });
    Object.keys(a).forEach(function (k) { if (!b[k]) out.push('去掉或拆分：' + k); });
    return out;
  }
  function applyRevision(plan, rev, oldOv) {
    var p = clone(plan);
    var ups = (p.upgrades || []).filter(function (u) { return !(rev.remove_upgrades || []).some(function (r) { return r && u.indexOf(r) >= 0; }); });
    p.upgrades = ups.concat((rev.add_upgrades || []).filter(function (u) { return u && ups.indexOf(u) < 0; }));
    ['hotel_level', 'hotel_pick', 'vehicle'].forEach(function (k) { if (rev[k]) p[k] = rev[k]; });
    var ov = {}; (oldOv || []).forEach(function (o) { ov[+o.night] = o; });
    if (rev.hotel_level || rev.hotel_pick) ov = {};
    (rev.hotel_overrides || []).forEach(function (o) { ov[+o.night] = Object.assign({}, ov[+o.night] || {}, o); });
    return [p, Object.keys(ov).sort(function (a, b) { return a - b; }).map(function (k) { return ov[k]; })];
  }

  // 演示版：用规则代替 AI 理解修改要求
  var CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  var LEVELS = ['三星', '四星', '五星'];
  function ruleRevise(sel, ov, req) {
    var rev = {}, ch = [];
    var m = /第\s*([一二两三四五六七八九\d]+)\s*晚/.exec(req);
    if (m && /好|升|高档|豪华|贵|五星/.test(req)) {
      var night = +m[1] || CN_NUM[m[1]], cur = (ov || []).filter(function (o) { return +o.night === night; })[0] || {};
      var lvl = cur.level || sel.hotel_level, pk = cur.pick || sel.hotel_pick;
      var o = /五星/.test(req) ? { night: night, level: '五星', pick: 'high' } : pk !== 'high' ? { night: night, level: lvl, pick: 'high' } : { night: night, level: LEVELS[Math.min(2, LEVELS.indexOf(lvl) + 1)], pick: 'mid' };
      rev.hotel_overrides = [o]; ch.push('第' + night + '晚酒店：' + o.level + '，' + PICK_CN[o.pick]);
    } else if (/降|便宜|预算|省/.test(req)) {
      rev.hotel_pick = 'low'; ch.push('整团酒店改成同等级里偏经济的');
      var best = null, bp = -1;
      (sel.upgrades || []).forEach(function (u) { var r = search('埃及', null, null, null, u); var p = r.length ? r[r.length - 1].baseMax : 0; if (p > bp) { bp = p; best = u; } });
      if (best) { rev.remove_upgrades = [best]; ch.push('去掉升级体验：' + best); }
    } else {
      var del = /去掉|不要|取消|删/.test(req), add = /加|增加|想去|安排/.test(req);
      if (del) (sel.upgrades || []).forEach(function (u) { var k = u.replace(/卢克索|尼罗河|阿斯旺/, ''); if (req.indexOf(k.slice(0, 2)) >= 0) { (rev.remove_upgrades = rev.remove_upgrades || []).push(u); ch.push('去掉升级体验：' + u); } });
      if (del && !ch.length) ch.push('这一版里没有找到要去掉的升级体验（当前：' + ((sel.upgrades || []).join('、') || '无') + '）');
      if (add && !del) search('埃及', null, null, '升级').forEach(function (r) {
        var nm = r.resourceName.replace(/（.*?）/g, ''), key = nm.replace(/卢克索|尼罗河|阿斯旺/, '').slice(0, 2);
        if (req.indexOf(key) >= 0 && (sel.upgrades || []).indexOf(nm) < 0 && !(rev.add_upgrades || []).length) { rev.add_upgrades = [nm]; ch.push('加升级体验：' + nm); }
      });
      if (/中巴/.test(req)) { rev.vehicle = '22 座中巴'; ch.push('用车：' + sel.vehicle + ' → 22 座中巴'); }
      else if (/豪华/.test(req) && /车|巴/.test(req)) { rev.vehicle = '45 座豪华大巴'; ch.push('用车：' + sel.vehicle + ' → 45 座豪华大巴'); }
      if (!m && /五星|四星|三星/.test(req) && /酒店|住/.test(req)) { rev.hotel_level = /五星/.test(req) ? '五星' : /四星/.test(req) ? '四星' : '三星'; ch.push('整团酒店：' + sel.hotel_level + ' → ' + rev.hotel_level); }
    }
    return [rev, ch];
  }

  // ---------------- 流程 ----------------
  function normDate(d) { if (!d) return null; var t = today(); while (d < t) d = (+d.slice(0, 4) + 1) + d.slice(4); return d; }
  function needsFrom(ex) { var p = clone(ex.parsed || {}); p.date = normDate(p.date); p.days = +p.days || 8; p.nights = +p.nights || p.days - 1; p.pax = +p.pax || null; return p; }
  function assumptions(n) {
    n = clone(n); var notes = [];
    if (!n.pax) { n.pax = 20; notes.push('人数未定，先按 20 人算'); }
    if (!n.date) { n.date = normDate('2026-09-15'); n.draft = true; notes.push('出发日期未定：只出草案，先按 9 月 15 日查价'); }
    if (n.flight_included == null) { n.flight_included = false; notes.push('机票未说明：先按不含国际机票报，写明「机票另计」'); }
    if (!n.rooms) notes.push('房间未说明：先按 ' + Math.ceil(n.pax / 2) + ' 间双人间算，单房差另计');
    if (n.visa_included == null) n.visa_included = true;
    n.assumptions = notes; return n;
  }
  function inq(id) { return st.inquiries.filter(function (q) { return q.id === id; })[0]; }
  function ver(id) { return st.versions.filter(function (v) { return v.id === id; })[0]; }
  function priceSel(n, tier, sel, ov, route, common) {
    var plan = { name: sel.name, tier: tier, destination: n.destination || '埃及', date: n.date, pax: n.pax, includes_flight: !!n.flight_included, items: buildItems(route, common, sel, n, ov) };
    var q = pricePlan(plan), b = n.budget_per_head ? checkBudget(q, +n.budget_per_head, !!n.budget_includes_flight) : null;
    q.draft = !!n.draft; q.assumptions = n.assumptions || []; return [q, b];
  }
  function addVersion(iid, tier, parent, kind, req, ch, sel, ov, q, b) {
    var no = st.versions.filter(function (v) { return v.inquiry_id === iid && v.tier === tier; }).length + 1;
    var v = { id: st.vseq++, inquiry_id: iid, tier: tier, no: no, parent_id: parent, kind: kind, request: req, changes: ch, sel: sel, overrides: ov, quote: q, budget: b, created: now() };
    st.versions.push(v); save(); return v.id;
  }
  function full(id) { var q = clone(inq(id)); q.versions = st.versions.filter(function (v) { return v.inquiry_id === id; }).sort(function (a, b) { return a.tier.localeCompare(b.tier) || a.no - b.no; }); return q; }

  var KIND_CN = { price: '请销售核价', order: '下单申请' };
  function closeReq(iid, kind, result) {
    (inq(iid).todo || []).forEach(function (t) { if (t.status === 'open' && t.kind === kind) { t.status = 'done'; t.result = result; t.done_at = now(); } });
    save();
  }
  var API = {
    list: function () { return st.inquiries.slice().reverse().map(function (q) { return { id: q.id, raw: q.raw, created: q.created, deal: !!q.deal, has_plans: !!q.route, todo: (q.todo || []).filter(function (t) { return t.status === 'open'; }).map(function (t) { return t.kind_cn; }) }; }); },
    get: function (id) { return full(id); },
    create: function (raw) {
      var q = { id: st.seq++, raw: raw, replies: [], extract: clone(D.extract1), needs: needsFrom(D.extract1), route: null, common: null, plans: null, deal: null, created: now() };
      st.inquiries.push(q); save(); return full(q.id);
    },
    reply: function (id, text) { var q = inq(id); q.replies.push(text); q.extract = clone(D.extract2); q.needs = needsFrom(D.extract2); save(); return full(id); },
    needs: function (id, ch) { var q = inq(id); Object.assign(q.needs, ch); if ('date' in ch) q.needs.date = ch.date ? normDate(ch.date) : null; save(); return full(id); },
    plans: function (id) {
      var q = inq(id);
      var miss = [['destination', '目的地'], ['pax', '人数']].filter(function (k) { return !(q.needs || {})[k[0]]; }).map(function (k) { return k[1]; });
      if (miss.length) throw new Error('还不能出方案：缺' + miss.join('、') + '，请先问客户（或在「核对 / 修改 AI 提取的信息」里填上）');
      var n = assumptions(q.needs);
      st.versions = st.versions.filter(function (v) { return v.inquiry_id !== id; });
      q.route = clone(D.route); q.common = clone(D.common); q.plans = { model: D.plans_model }; q.deal = null;
      ['A', 'B', 'C'].forEach(function (t) {
        var s = clone(D.sels[t]); s.highlights = planSummary(s);
        var r = priceSel(n, t, s, [], q.route, q.common); addVersion(id, t, null, 'initial', '', [], s, [], r[0], r[1]);
      });
      save(); return full(id);
    },
    revise: function (vid, req) {
      var v = ver(vid), q = inq(v.inquiry_id), n = assumptions(q.needs), rr = ruleRevise(v.sel, v.overrides, req), rev = rr[0], ch = rr[1];
      var ap = applyRevision(v.sel, rev, v.overrides), sel = ap[0], ov = ap[1]; sel.highlights = planSummary(sel);
      var r = priceSel(n, v.tier, sel, ov, q.route, q.common), nq = r[0];
      ch = ch.concat(describeChanges(v.quote, nq).filter(function (x) {
        var name = x.replace(/^(新增|去掉或拆分)：/, '').replace(/（.*$/, '');
        if (rev.hotel_overrides && /酒店 第|游轮 第/.test(name)) return false;
        return !ch.some(function (c) { return c.indexOf(name) >= 0; });
      }));
      if (!Object.keys(rev).length && ch.length) ch = ch.concat([]);
      else if (!Object.keys(rev).length) ch = ['演示版没识别出要改的地方（演示版用规则代替 AI，正式版由 AI 理解）。可以试试：第三晚换好一点的酒店 / 降低成本 / 去掉热气球 / 加热气球 / 用车换中巴'];
      else if (rev.hotel_overrides && nq.per_head && nq.per_head === v.quote.per_head) ch.push('提示：资源库里这一晚没有更好的同等级酒店，所以价格没变；可以改成「升一档」或请销售补一家更好的酒店价格');
      if (nq.per_head && v.quote.per_head) { var d = nq.per_head - v.quote.per_head; ch.push('人均 ' + fmt(v.quote.per_head) + ' → ' + fmt(nq.per_head) + '（' + (d >= 0 ? '+' : '') + fmt(d) + '）'); }
      return { new_version: addVersion(v.inquiry_id, v.tier, vid, 'revise', req, ch, sel, ov, nq, r[1]), inquiry: full(v.inquiry_id) };
    },
    reprice: function (vid, kind, req, pre) {
      var v = ver(vid), q = inq(v.inquiry_id), n = assumptions(q.needs), r = priceSel(n, v.tier, v.sel, v.overrides, q.route, q.common);
      var ch = (pre || []).concat(describeChanges(v.quote, r[0]));
      if (v.quote.per_head !== r[0].per_head) ch.push('人均 ' + (v.quote.per_head ? fmt(v.quote.per_head) : '待核价') + ' → ' + (r[0].per_head ? fmt(r[0].per_head) : '待核价'));
      return { new_version: addVersion(v.inquiry_id, v.tier, vid, kind || 'reprice', req || '重新核价', ch.length ? ch : ['价格没有变化'], v.sel, v.overrides, r[0], r[1]), inquiry: full(v.inquiry_id) };
    },
    fill: function (vid, fills) {
      var v = ver(vid), lines = {}, done = [];
      v.quote.lines.forEach(function (l) { lines[l.label] = l; });
      fills.forEach(function (f) {
        var l = lines[f.label], price = Math.round(+f.price); if (!l || !(price > 0)) return;
        var r = l.resource || {}, unit = r.unit || { 酒店: '间/晚', 游轮: '人/晚', 用车: '车/天', 导游: '天', 餐饮: '人/餐' }[l.category] || '人';
        addPrice({ category: l.category || '其他', city: r.city || l.city || '全程', resourceName: r.name || ((l.city || '') + (l.level || '') + (l.category || '') + '（销售核价）'), serviceLevel: l.level, unit: unit, baseMin: price });
        done.push(l.label + '：销售核价 ¥' + fmt(price) + '/' + unit + '，已存进资源库');
      });
      save(); var res = API.reprice(vid, 'refill', '销售补价后重新核价', done), nv = ver(res.new_version);
      closeReq(v.inquiry_id, 'price', '已补价，生成' + nv.sel.name + ' 第 ' + nv.no + ' 版（' + nv.quote.status + '）'); res.inquiry = full(v.inquiry_id); return res;
    },
    adjust: function (vid, per) {
      var v = ver(vid), q = clone(v.quote); if (q.cost == null) throw new Error('还有待核价项，没有总价，不能改价');
      q.per_head = per; q.price = per * q.pax; q.profit = q.price - q.cost; q.message = '销售手动改价为每人 ¥' + fmt(per);
      return { new_version: addVersion(v.inquiry_id, v.tier, vid, 'adjust', '销售改价为每人 ¥' + fmt(per), ['人均 ' + fmt(v.quote.per_head) + ' → ' + fmt(per) + '（成本不变，毛利 ' + fmt(q.profit) + '）'], v.sel, v.overrides, q, v.budget), inquiry: full(v.inquiry_id) };
    },
    check: function (vid) {
      var v = ver(vid), res = checkOrder(v.quote, v.budget), exp = v.quote.valid_until, expired = !!(exp && exp < today());
      res.expired = expired;
      res.rules.unshift(expired ? { rule: '报价在有效期内', ok: false, detail: '有效期到 ' + exp + '，已过期：请先「重新核价」，价格有变要找客户确认' } : { rule: '报价在有效期内', ok: true, detail: '有效期到 ' + exp });
      if (!expired && v.quote.cost != null) {
        var q = inq(v.inquiry_id), now = priceSel(assumptions(q.needs), v.tier, v.sel, v.overrides, q.route, q.common)[0], rr;
        if (now.cost == null) rr = { rule: '下单前复查资源库', ok: false, detail: '有价格已失效或下架，请重新核价' };
        else if (now.cost > v.quote.cost) rr = { rule: '下单前复查资源库', ok: false, detail: '成本比报价时涨了 ¥' + fmt(now.cost - v.quote.cost) + '（全团）：请重新核价，或主管批准按原价接单（差价公司承担）' };
        else rr = { rule: '下单前复查资源库', ok: true, detail: '资源库价格没有上涨' };
        res.rules.splice(1, 0, rr); if (!rr.ok) res.can_order = false;
      }
      if (expired) res.can_order = false;
      return res;
    },
    order: function (vid, approver, reason) {
      var v = ver(vid), chk = API.check(vid);
      if (!chk.can_order && (chk.expired || !approver || v.quote.price == null))
        return { ok: false, check: chk, msg: '不能下单：' + (chk.expired ? '报价已过期，请先重新核价' : v.quote.price == null ? '还有待核价项，没有总价' : '需要主管批准（填写批准人和原因）'), inquiry: full(v.inquiry_id) };
      inq(v.inquiry_id).deal = { version_id: vid, label: v.sel.name + ' 第 ' + v.no + ' 版', price: v.quote.price, per_head: v.quote.per_head, cost: v.quote.cost, at: now(), approver: approver || null, reason: reason || null, check: chk, note: '定制团，没有对应产品，用报价快照下单' };
      closeReq(v.inquiry_id, 'order', '销售已确认成交：' + v.sel.name + ' 第 ' + v.no + ' 版');
      save(); return { ok: true, inquiry: full(v.inquiry_id) };
    },
    request: function (vid, kind, note) {
      var v = ver(vid), q = inq(v.inquiry_id); q.todo = q.todo || [];
      if (!q.todo.some(function (t) { return t.status === 'open' && t.kind === kind && t.version_id === vid; })) {
        if (kind === 'order') { var c = API.check(vid); note = (note ? note + '；' : '') + (c.can_order ? '下单检查已通过' : '下单检查未通过：' + c.rules.filter(function (r) { return !r.ok; }).map(function (r) { return r.rule; }).join('、')); }
        q.todo.push({ id: q.todo.length + 1, kind: kind, kind_cn: KIND_CN[kind], version_id: vid, label: v.sel.name + ' 第 ' + v.no + ' 版', note: note || '', at: now(), status: 'open' });
        save();
      }
      return { ok: true, inquiry: full(v.inquiry_id) };
    },
    settings: function () { return clone(st.settings); },
    saveSettings: function (c) { Object.keys(c).forEach(function (k) { st.settings[k] = (c[k] && typeof c[k] === 'object' && st.settings[k]) ? Object.assign(st.settings[k], c[k]) : c[k]; }); save(); return clone(st.settings); },
    resources: function () { return search('埃及'); },
    reset: function () { st = fresh(); save(); },
    version: function (vid) { var v = ver(vid); return v ? { v: clone(v), inq: clone(inq(v.inquiry_id)) } : null; }
  };

  // ---------------- 导出用：按天分配、费用包含 ----------------
  var CAT_ORDER = ['酒店', '游轮', '用车', '内陆交通', '国际机票', '导游', '门票', '体验', '餐饮', '签证', '杂项'];
  var clean = function (s) { return String(s || '').replace(/（测试[AB]?）/g, ''); };
  function dayPlan(route, q) {
    var days = route.map(function (d) { return { day: d.day, city: d.city || '', title: d.title || '', overnight: d.overnight || '', sights: [], hotel: '', meals: { l: '', d: '' } }; }), n = days.length, i;
    q.lines.forEach(function (l) {
      var r = l.resource || {};
      if ((l.category === '酒店' || l.category === '游轮') && l.label.indexOf('第') >= 0) {
        var sp = l.label.split('第').pop().replace('晚', '').split('–'), a = +sp[0], b = +(sp[1] || sp[0]);
        for (var k = a; k <= b; k++) if (k <= n) days[k - 1].hotel = r.name ? clean(r.name) : l.label + '（待核价）';
      } else if (l.category === '门票' || l.category === '体验' || (!l.category && r.name)) {
        var city = r.city || '', nm = clean(r.name || l.label).replace('门票', ''), inner = days.length > 2 ? days.slice(1, -1) : days;
        var c = inner.filter(function (d) { return city && d.city === city; });
        if (!c.length) c = inner.filter(function (d) { return city && d.city.indexOf(city) >= 0; });
        if (!c.length) c = inner;
        c.sort(function (x, y) { return x.sights.length - y.sights.length; })[0].sights.push(nm);
      }
    });
    var meals = {}; q.lines.forEach(function (l) { if (l.category === '餐饮') meals[l.label] = l.times; });
    var special = []; ['高档餐厅', '埃及特色餐'].forEach(function (k) { for (var j = 0; j < (meals[k] || 0); j++) special.push(k.replace('埃及', '')); });
    var step = special.length ? Math.max(1, Math.floor((n - 1) / special.length)) : 1, used = {};
    special.forEach(function (m, j) { if (j * step < n - 1) { days[j * step].meals.d = m; used[j * step] = 1; } });
    for (i = 0; i < n - 1; i++) { if (meals['标准团餐']) { days[i].meals.l = '团餐'; if (!used[i]) days[i].meals.d = '团餐'; } }
    return days;
  }
  function includeList(q, n) {
    var inc = [];
    CAT_ORDER.forEach(function (c) {
      var ls = q.lines.filter(function (l) { return (l.category || '体验') === c; }); if (!ls.length) return;
      if (c === '酒店') inc.push('全程 ' + ls.reduce(function (a, l) { return a + l.times; }, 0) + ' 晚酒店住宿（双人间）');
      else if (c === '门票') inc.push('景点首道门票：' + ls.map(function (l) { return l.label.replace('门票', ''); }).join('、'));
      else if (c === '体验') inc.push('升级体验：' + ls.map(function (l) { return l.label; }).join('、'));
      else if (c === '餐饮') inc.push('行程中所列用餐：' + ls.map(function (l) { return l.label + ' ' + l.times + ' 次'; }).join('、'));
      else ls.forEach(function (l) { inc.push(l.label); });
    });
    return [inc, ['单房差'].concat(n.flight_included ? [] : ['北京—开罗往返国际机票'], ['个人消费及行程外自费项目'])];
  }
  window.YKB = { API: API, dayPlan: dayPlan, includeList: includeList, clean: clean, fmt: fmt };
})();
