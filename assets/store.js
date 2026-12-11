/* 路书工作台的公共部分：左侧导航、「我的路书」本机存储、公司设置。
   路书和设置只存在这台电脑的浏览器里（网站是公开的，草稿不能放到网上）。 */
(function (global) {
  'use strict';

  // ---------- 左侧导航 ----------
  var I = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    bed: '<path d="M3 18V7M3 13h18v5M21 18v-5a3 3 0 0 0-3-3h-7v3"/><circle cx="7" cy="10.5" r="1.5"/>',
    cup: '<path d="M5 8h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V8zM16 9h2a2 2 0 0 1 0 4h-2M8 3v2M11 3v2"/>',
    phone: '<path d="M7 3h10v18H7zM11 18h2"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>'
  };
  var NAV = [
    ['工作区', [['new', './', '新建路书', I.plus], ['mine', 'mine.html', '我的路书', I.list]]],
    ['资料库', [['sight', 'library.html?type=sight', '景点库', I.pin], ['hotel', 'library.html?type=hotel', '酒店库', I.bed], ['food', 'library.html?type=food', '餐厅库', I.cup]]],
    ['示例', [['', 'uae-7d-ai/', '阿联酋 7 日', I.phone, 'AI 版'], ['', 'istanbul-3d-ai/', '伊斯坦布尔 3 日', I.phone], ['', 'dali-lijiang-5d-ai/', '大理丽江 5 日', I.phone], ['', 'xian-3d/', '西安 3 日', I.phone, 'PDF']]],
    ['设置', [['settings', 'settings.html', '公司设置', I.gear]]]
  ];
  function sideNav(cur) {
    var el = document.getElementById('sideNav'); if (!el) return;
    var link = function (a) {
      return '<a href="' + a[1] + '" title="' + a[2] + '"' + (a[0] && a[0] === cur ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true">' + a[3] + '</svg>' + a[2] + (a[4] ? '<small>' + a[4] + '</small>' : '') + '</a>';
    };
    el.innerHTML = NAV.map(function (g) {
      // 示例默认收起，点标题展开；展开状态记在这台电脑上
      if (g[0] === '示例') return '<details class="fold" id="navFold"' + (localStorage.getItem('roadbook.navSamples') === '1' ? ' open' : '') + '><summary title="示例路书"><svg viewBox="0 0 24 24" aria-hidden="true">' + I.folder + '</svg>示例路书<small>' + g[1].length + '</small><i></i></summary><div class="sub">' + g[1].map(link).join('') + '</div></details>';
      return '<h3>' + g[0] + '</h3>' + g[1].map(link).join('');
    }).join('');
    var f = document.getElementById('navFold');
    if (f) f.addEventListener('toggle', function () { localStorage.setItem('roadbook.navSamples', f.open ? '1' : '0'); });
  }

  // ---------- 我的路书：存在浏览器的 IndexedDB 里 ----------
  var DB = 'roadbook-studio', ST = 'roadbooks';
  var dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (ok, no) {
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains(ST)) r.result.createObjectStore(ST, { keyPath: 'id' }); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { dbp = null; no(r.error); };
    });
    return dbp;
  }
  function req(r) { return new Promise(function (ok, no) { r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; }); }
  function os(mode) { return open().then(function (db) { return db.transaction(ST, mode).objectStore(ST); }); }
  var books = {
    list: function () { return os('readonly').then(function (s) { return req(s.getAll()); }).then(function (a) { return a.sort(function (x, y) { return (y.updated || '').localeCompare(x.updated || ''); }); }); },
    get: function (id) { return os('readonly').then(function (s) { return req(s.get(id)); }); },
    put: function (rec) { return os('readwrite').then(function (s) { return req(s.put(rec)); }); },
    del: function (id) { return os('readwrite').then(function (s) { return req(s.delete(id)); }); }
  };
  function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function now() { var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); }
  var STATUS = { draft: '草稿', review: '待审核', approved: '已通过', published: '已发布' };
  // 新建一条记录（把路书内容整理进来）
  function record(data, extra) {
    var r = { id: newId(), created: now(), updated: now(), status: 'draft', pubSlug: '', pubUrl: '', review: null, history: [] };
    for (var k in extra || {}) r[k] = extra[k];
    return sync(r, data);
  }
  function sync(r, data) {
    r.data = data; r.title = data.title || '未命名路书'; r.template = data.template || 'classic';
    r.startDate = data.startDate || ''; r.days = (data.days || []).length; r.updated = now();
    return r;
  }
  function log(r, what) { (r.history = r.history || []).push({ at: now(), what: what }); if (r.history.length > 50) r.history.shift(); }
  // 新的发布网址：和 AI 助手的规则一样（日期-6位字母数字）
  var SITE = 'https://jingyishao-gina.github.io/roadbook-demo/';
  function newSlug() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); }, cs = 'abcdefghijkmnpqrstuvwxyz23456789', t = '';
    for (var i = 0; i < 6; i++) t += cs[Math.floor(Math.random() * cs.length)];
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + t;
  }

  // ---------- 公司设置 ----------
  var SKEY = 'roadbook.settings';
  function settings() { try { return JSON.parse(localStorage.getItem(SKEY) || '{}') || {}; } catch (e) { return {}; } }
  function saveSettings(s) { localStorage.setItem(SKEY, JSON.stringify(s)); }
  var lines = function (t) { return String(t || '').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean); };
  // 把公司设置套到一份新导入的路书上
  function applySettings(data) {
    var s = settings();
    if (s.org) data.org = s.org;
    if (s.logo) data.logo = s.logo; else delete data.logo;
    data.contacts = data.contacts || [];
    while (data.contacts.length < 2) data.contacts.push({ role: data.contacts.length ? '司机' : '导游', name: '', tel: '' });
    if (s.tel && !data.contacts.some(function (c) { return c.tel === s.tel; })) data.contacts.push({ role: '客服', name: s.org || '', tel: s.tel });
    if (!(data.include || []).length && s.include) data.include = lines(s.include);
    if (!(data.exclude || []).length && s.exclude) data.exclude = lines(s.exclude);
    if (!(data.notes || []).length && s.notes) data.notes = lines(s.notes);
    return data;
  }

  global.RB = { sideNav: sideNav, books: books, record: record, sync: sync, log: log, newId: newId, now: now, STATUS: STATUS, SITE: SITE, newSlug: newSlug, settings: settings, saveSettings: saveSettings, applySettings: applySettings, lines: lines };
})(window);
