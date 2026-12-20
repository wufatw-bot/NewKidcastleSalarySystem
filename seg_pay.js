// 到職／離職比例 ＋ 學期班／寒假班分段計薪（V20261220V2030）
// index.html 與 Employee_Salary_View.html 共用，確保兩邊金額一致。設定存在雲端 DATA.segPay：
//   { start:'11512', dayMode:'calendar'|'workday', holidays:['2027-01-01'],
//     months: { '11601': { termStart, termEnd, winStart, winEnd, termDays, winDays, totalDays } },
//     pay:    { '11601': { 'TA001': { t: 學期班總薪資, w: 寒假班總薪資, full: 不按到離職日比例 } } } }
(function (root) {
  'use strict';
  const DAY = 86400000;
  const DEFAULT_START = '11512';
  const num = v => (v === '' || v == null || isNaN(Number(v)) ? null : Number(v));
  // 'YYYY-MM-DD' → UTC 毫秒（避免時區差一天）；無效回傳 null
  function day(v) {
    const m = String(v || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]), d = new Date(t);
    return d.getUTCMonth() === +m[2] - 1 ? t : null;
  }
  const iso = t => new Date(t).toISOString().slice(0, 10);
  function monthRange(month) {
    const y = Number(String(month).slice(0, 3)) + 1911, m = Number(String(month).slice(3, 5));
    return [Date.UTC(y, m - 1, 1), Date.UTC(y, m, 0)];
  }
  const isMonth = m => /^\d{3}(0[1-9]|1[0-2])$/.test(String(m || ''));

  // 當月設定 → 兩個期間各自的日期（毫秒）與適用天數
  function plan(cfg, month) {
    cfg = cfg || {};
    const c = (cfg.months || {})[month] || {}, [first, last] = monthRange(month);
    const off = new Set(cfg.holidays || []), workday = cfg.dayMode === 'workday';
    const days = [];
    for (let t = first; t <= last; t += DAY) {
      const wd = new Date(t).getUTCDay();
      if (!workday || (wd !== 0 && wd !== 6 && !off.has(iso(t)))) days.push(t);
    }
    const inR = (s, e) => days.filter(t => t >= s && t <= e);
    const errors = [], warns = [];
    const ws = day(c.winStart), we = day(c.winEnd), ts = day(c.termStart), te = day(c.termEnd);
    const hasWin = ws != null && we != null;
    if ((c.winStart || c.winEnd) && !hasWin) errors.push('寒假班起訖日期要兩個都填');
    if ((c.termStart || c.termEnd) && (ts == null || te == null)) errors.push('學期班起訖日期要兩個都填');
    if (hasWin && ws > we) errors.push('寒假班的結束日早於開始日');
    if (ts != null && te != null && ts > te) errors.push('學期班的結束日早於開始日');
    const win = hasWin ? inR(ws, we) : [];
    // 學期班沒填日期 → 當月扣掉寒假班以外的日子
    const term = ts != null && te != null ? inR(ts, te) : days.filter(t => !win.includes(t));
    if (term.some(t => win.includes(t))) errors.push('學期班和寒假班的日期重疊');
    if (hasWin && !win.length) errors.push('寒假班日期不在這個月');
    const total = num(c.totalDays) || days.length;
    // 沒有分段的月份：學期班＝整個月，天數跟著計薪總天數走
    const termDays = num(c.termDays) != null ? num(c.termDays) : (!hasWin && ts == null ? total : term.length);
    const winDays = hasWin ? (num(c.winDays) != null ? num(c.winDays) : win.length) : 0;
    if (!errors.length && Math.abs(termDays + winDays - total) > 0.001) {
      warns.push(`學期班 ${termDays} 天＋寒假班 ${winDays} 天＝${termDays + winDays} 天，和計薪總天數 ${total} 天不同`);
    }
    return { first, last, total, term, win, termDays, winDays, hasWin, custom: hasWin || ts != null || num(c.termDays) != null, errors, warns, auto: { total: days.length, term: term.length, win: win.length } };
  }

  // fixed：系統算出的當月固定月薪（底薪＋全勤＋津貼，不含勞健保補貼）
  // 回傳 null＝這位員工這個月不用分段、不用按比例，照原本整月計算
  function compute(cfg, month, emp, fixed) {
    cfg = cfg || {};
    if (!emp || !isMonth(month) || String(month) < String(cfg.start || DEFAULT_START)) return null;
    const p = plan(cfg, month);
    if (p.errors.length || !p.total) return null;
    const own = (((cfg.pay || {})[month]) || {})[emp['員工編號']] || {};
    const hire = day(emp['到職日']);
    let resign = day(emp['離職日']);
    if (resign != null && hire != null && resign < hire) resign = null;   // 離職後回任：舊的離職日不算
    const from = !own.full && hire != null ? hire : p.first, to = !own.full && resign != null ? resign : p.last;
    const partial = from > p.first || to < p.last;
    if (!partial && !p.custom && num(own.t) == null) return null;
    if (!fixed && num(own.t) == null && num(own.w) == null) return null;   // 純時薪人員沒有固定月薪
    const seg = (label, pay, dates, full) => {
      const on = dates.filter(t => t >= from && t <= to).length;
      const days = on === dates.length ? full : dates.length ? Math.round(full * on / dates.length * 100) / 100 : 0;
      return { label, pay, days, amount: Math.round(pay * days / p.total) };
    };
    const T = num(own.t) != null ? num(own.t) : fixed, W = num(own.w) != null ? num(own.w) : T;
    const parts = [seg(p.hasWin ? '學期班薪資' : '在職期間薪資', T, p.term, p.termDays)];
    if (p.hasWin) parts.push(seg('寒假班薪資', W, p.win, p.winDays));
    // 兩期薪資相同又做滿整月 → 尾差併入寒假班，合計等於原月薪
    if (p.hasWin && T === W && !partial && Math.abs(p.termDays + p.winDays - p.total) < 0.001) parts[1].amount = T - parts[0].amount;
    const sum = parts.reduce((s, x) => s + x.amount, 0);
    return { parts, total: p.total, sum, fixed, adj: sum - fixed, partial, hasWin: p.hasWin, winMissing: p.hasWin && num(own.w) == null,
      from: iso(Math.max(from, p.first)), to: iso(Math.min(to, p.last)), mode: cfg.dayMode === 'workday' ? '工作日' : '曆日' };
  }
  // 沒有呼叫端的合計時（員工查詢頁）自行加總固定月薪
  const FIXED_KEYS = ['底薪', '年資津貼', '主管津貼', '美語津貼', '美語輔導津貼', '數學班津貼', '帶班人數津貼', '混班津貼', '數學津貼', '留班獎金', '考試獎金', '其他津貼',
    '帶班數津貼', '奇趣線上教材', '美語部行政', '美語帶班人數津貼', 'Writing人數津貼'];
  const fixedPay = (emp, att) => FIXED_KEYS.reduce((s, k) => s + (Number(emp[k]) || 0), Number(att) || 0);
  const fmt = n => (Number(n) || 0).toLocaleString('en-US');
  // 薪資條明細：[說明, 金額]
  function lines(r) {
    if (!r) return [];
    return [
      ...r.parts.map(x => [`${x.label}（${fmt(x.pay)} × ${x.days} ÷ ${r.total}天）`, x.amount]),
      ['當月應發薪資合計', r.sum]
    ];
  }
  const title = r => `計薪明細（${r.mode}制${r.partial ? `・在職 ${r.from > r.to ? '0 天' : r.from.slice(5).replace('-', '/') + '～' + r.to.slice(5).replace('-', '/')}` : ''}）`;
  const ROW_LABEL = '比例計薪調整';
  function html(r) {   // inline style：畫面、列印、Email 共用
    if (!r) return '';
    const L = lines(r);
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:12px 0;background:#F0FDFA;border:1px solid #99F6E4;">
      <tr><td colspan="2" style="padding:8px 10px;color:#0F766E;font-weight:700;font-size:14px;">📅 ${title(r)}</td></tr>
      ${L.map(([k, v], i) => `<tr><td style="padding:5px 10px;font-size:13px;color:#334155;${i === L.length - 1 ? 'font-weight:700;border-top:1px solid #99F6E4;' : ''}">${k}</td><td style="padding:5px 10px;text-align:right;font-family:Arial,sans-serif;font-size:13px;${i === L.length - 1 ? 'font-weight:700;border-top:1px solid #99F6E4;' : ''}">${fmt(v)}</td></tr>`).join('')}
      <tr><td colspan="2" style="padding:4px 10px 8px;font-size:12px;color:#64748B;">原整月薪資 ${fmt(r.fixed)}，差額 ${fmt(r.adj)} 已列在「${ROW_LABEL}」。加班費、請假扣款、勞健保不按比例。</td></tr></table>`;
  }
  root.SegPay = { DEFAULT_START, day, iso, isMonth, monthRange, plan, compute, fixedPay, lines, title, html, ROW_LABEL };
})(typeof window !== 'undefined' ? window : globalThis);
