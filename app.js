/* 我的考试复习题库 —— 纯前端，IndexedDB 保存学习记录 */
(function () {
  'use strict';

  const S = {
    data: null, byId: {}, progress: {}, log: [], session: null,
    gallery: [], query: new URLSearchParams(), route: []
  };

  /* ---------------- 小工具 ---------------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const rxEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function hl(text, kws) {
    let out = esc(text);
    (kws || []).filter(k => k && k.length >= 2).forEach(k => {
      try {
        out = out.replace(new RegExp(rxEsc(esc(k)), 'g'), m => '\u0001' + m + '\u0002');
      } catch (e) { /* ignore */ }
    });
    return out.replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>');
  }

  function toast(msg, ms) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { el.hidden = true; }, ms || 1600);
  }

  /* ---------------- IndexedDB（带 localStorage 兜底） ---------------- */
  const DB_NAME = 'exam-bank', STORE = 'kv';
  let dbp = null;

  function openDB() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        if (!window.indexedDB) return reject(new Error('no indexedDB'));
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  }

  async function idbGet(key) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      try { return JSON.parse(localStorage.getItem('eb:' + key) || 'null'); } catch (e2) { return null; }
    }
  }

  async function idbSet(key, val) {
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(val, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      try { localStorage.setItem('eb:' + key, JSON.stringify(val)); } catch (e2) { /* ignore */ }
    }
  }

  let saveTimer = null;
  function saveProgress() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { idbSet('progress', S.progress); idbSet('log', S.log); }, 250);
  }

  /* ---------------- 进度模型 ---------------- */
  function rec(id) {
    return S.progress[id] || null;
  }
  function statusOf(id) {
    const r = rec(id);
    return r ? r.status : 'new';
  }
  function isWrong(id) {
    const r = rec(id);
    return !!(r && r.wrong);
  }
  function setStatus(id, status) {
    const r = S.progress[id] || { status: 'new', wrong: false, wrongCount: 0, correct: 0 };
    r.status = status;
    if (status === 'mastered') r.wrong = false;
    if (status === 'learning' || status === 'none') r.wrong = true;
    r.updated = Date.now();
    r.lastSeenAt = r.lastSeenAt || Date.now();
    S.progress[id] = r;
    saveProgress();
  }
  function markWrong(id) {
    const r = S.progress[id] || { status: 'new', wrong: false, wrongCount: 0, correct: 0 };
    r.wrong = true;
    r.wrongCount = (r.wrongCount || 0) + 1;
    r.lastWrongAt = Date.now();
    r.status = 'learning';
    r.lastSeenAt = Date.now();
    S.progress[id] = r;
    saveProgress();
  }
  function markCorrect(id) {
    const r = S.progress[id] || { status: 'new', wrong: false, wrongCount: 0, correct: 0 };
    r.correct = (r.correct || 0) + 1;
    r.lastSeenAt = Date.now();
    if (r.status === 'new') r.status = 'learning';
    S.progress[id] = r;
    saveProgress();
  }
  function markSeen(id) {
    const r = S.progress[id];
    if (!r) { S.progress[id] = { status: 'new', wrong: false, wrongCount: 0, correct: 0, lastSeenAt: Date.now() }; }
    saveProgress();
  }

  /* ---------------- 数据整理 ---------------- */
  const SUBJECTS = ['金融市场', '公司金融', '金融政策'];
  const DECK_ORDER = {
    '金融市场': ['名词解释', '计算题', '模拟试卷', '论述题'],
    '公司金融': ['Exercises', 'Examples', 'Alternative Examples'],
    '金融政策': ['名词解释', '简答题', '论述题', '知识点']
  };
  const DECK_LABEL = {
    'Exercises': 'Exercises（选择题）',
    'Examples': 'Examples（计算题）',
    'Alternative Examples': 'Alternative Examples（替代例题）',
    '知识点': '专题知识点'
  };
  const TYPE_LABEL = {
    '选择题': '选择题', '计算题': '计算题', '模拟试卷': '模拟题', '论述题': '论述题',
    '简答题': '简答题', '名词解释': '名词解释', '知识点': '知识点'
  };

  function deckKey(q) { return q.subject === '公司金融' ? (q.section || 'Examples') : q.question_type; }
  function decksOf(subject) {
    const map = new Map();
    S.data.questions.filter(q => q.subject === subject).forEach(q => {
      const k = deckKey(q);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(q);
    });
    const order = DECK_ORDER[subject] || [];
    return Array.from(map.keys()).sort((a, b) => {
      const ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    }).map(k => ({ key: k, items: map.get(k), label: DECK_LABEL[k] || k }));
  }
  function subjectCounts(subject) {
    const qs = S.data.questions.filter(q => q.subject === subject);
    let mastered = 0, learning = 0, seen = 0, wrong = 0;
    qs.forEach(q => {
      const st = statusOf(q.question_id);
      if (st === 'mastered') mastered++;
      else if (st === 'learning' || st === 'none') learning++;
      if (st !== 'new') seen++;
      if (isWrong(q.question_id)) wrong++;
    });
    return { total: qs.length, mastered, learning, seen, wrong };
  }
  function overall() {
    let mastered = 0, learning = 0, seen = 0, wrong = 0;
    S.data.questions.forEach(q => {
      const st = statusOf(q.question_id);
      if (st === 'mastered') mastered++;
      else if (st === 'learning' || st === 'none') learning++;
      if (st !== 'new') seen++;
      if (isWrong(q.question_id)) wrong++;
    });
    return { total: S.data.questions.length, mastered, learning, seen, wrong };
  }

  /* ---------------- 路由 ---------------- */
  function go(hash) { location.hash = hash; }
  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [path, qs] = raw.split('?');
    S.route = path ? path.split('/').map(decodeURIComponent) : [];
    S.query = new URLSearchParams(qs || '');
  }

  function back() {
    if (history.length > 1) history.back(); else go('#/');
  }

  /* ---------------- 视图：首页 ---------------- */
  function viewHome() {
    const o = overall();
    const cards = SUBJECTS.map(s => {
      const c = subjectCounts(s);
      const pct = c.total ? Math.round(100 * (c.mastered + 0.5 * c.learning) / c.total) : 0;
      return `<button class="card tap" data-nav="#/s/${encodeURIComponent(s)}">
        <div class="grow">
          <div class="name">${esc(s)}</div>
          <div class="desc">${c.total} 题 · 已掌握 ${c.mastered} · 待复习 ${c.learning}</div>
          <div class="bar"><i style="width:${Math.min(100, pct)}%"></i></div>
        </div><div class="chev">›</div></button>`;
    }).join('');

    return `
      <div class="card">
        <div class="row wrap" style="justify-content:space-between">
          <div><div class="name">总进度</div>
            <div class="desc">已练 ${o.seen} / ${o.total} · 已掌握 ${o.mastered} · 待复习 ${o.learning}</div></div>
          <button class="btn sm soft" data-nav="#/stats">学习记录</button>
        </div>
        <div class="bar"><i style="width:${o.total ? Math.round(100 * o.seen / o.total) : 0}%"></i></div>
      </div>
      <div class="sec-title">三门课程</div>
      ${cards}
      <div class="sec-title">综合</div>
      <button class="card tap" data-nav="#/p/${encodeURIComponent('综合')}/综合复习?mode=random">
        <div class="grow"><div class="name">综合复习（跨科目随机）</div>
        <div class="desc">三科混抽，模拟考场状态</div></div><div class="chev">›</div></button>
      <button class="card tap" data-nav="#/wrong">
        <div class="grow"><div class="name">错题复习</div>
        <div class="desc">待复习 ${o.wrong} 题 · 可重新作答、标记掌握</div></div><div class="chev">›</div></button>`;
  }

  /* ---------------- 视图：科目页 ---------------- */
  function viewSubject(subject) {
    if (!SUBJECTS.includes(subject)) return `<div class="empty">没有这个科目</div>`;
    const decks = decksOf(subject);
    const c = subjectCounts(subject);
    const rows = decks.map(d => {
      const wrongN = d.items.filter(q => isWrong(q.question_id)).length;
      const mastered = d.items.filter(q => statusOf(q.question_id) === 'mastered').length;
      const n = d.items.length;
      const base = `#/p/${encodeURIComponent(subject)}/${encodeURIComponent(d.key)}`;
      return `<div class="deck">
        <div class="grow">
          <div class="t">${esc(d.label)}</div>
          <div class="s">${n} 题 · 已掌握 ${mastered}${wrongN ? ' · 错题 ' + wrongN : ''}</div>
        </div>
        <button class="btn sm" data-nav="${base}?mode=normal">顺序</button>
        <button class="btn sm soft" data-nav="${base}?mode=random">随机</button>
      </div>`;
    }).join('');

    const extra = subject === '金融政策'
      ? `<button class="card tap" data-nav="#/gallery"><div class="grow"><div class="name">导图与骨架图</div>
         <div class="desc">4 张总图 ＋ 29 张题目骨架图（原书图片）</div></div><div class="chev">›</div></button>` : '';

    return `
      <div class="card">
        <div class="name">${esc(subject)}</div>
        <div class="desc">共 ${c.total} 题 · 已掌握 ${c.mastered} · 待复习 ${c.learning}</div>
        <div class="bar"><i style="width:${c.total ? Math.round(100 * c.mastered / c.total) : 0}%"></i></div>
        <div class="row wrap" style="margin-top:10px">
          <button class="btn sm soft" data-nav="#/wrong?subject=${encodeURIComponent(subject)}">只看本科错题</button>
        </div>
      </div>
      ${extra}
      <div class="sec-title">题型 / 资料分区</div>
      <div class="card">${rows}</div>`;
  }

  /* ---------------- 练习会话 ---------------- */
  function questionsFor(subject, deck) {
    if (subject === '综合') return S.data.questions.slice();
    return S.data.questions.filter(q => q.subject === subject && deckKey(q) === deck);
  }

  function startSession(subject, deck, mode) {
    let items = questionsFor(subject, deck);
    if (mode === 'wrong') items = items.filter(q => isWrong(q.question_id));
    if (mode === 'random') items = items.slice().sort(() => Math.random() - 0.5);
    S.session = { subject, deck, mode, ids: items.map(q => q.question_id), idx: 0, revealed: false, picked: null, gaveUp: false, checked: {} };
  }

  function ensureSession() {
    const [_, subject, deck] = S.route;
    const mode = S.query.get('mode') || 'normal';
    const s = S.session;
    if (!s || s.subject !== subject || s.deck !== deck || s.mode !== mode) {
      startSession(subject, deck, mode);
    }
    return S.session;
  }

  function sessionTitle() {
    const s = S.session;
    if (!s) return '练习';
    if (s.subject === '综合') return '综合复习';
    return (DECK_LABEL[s.deck] || s.deck);
  }

  function answerHTML(q) {
    const kws = q.keywords || [];
    let blocks = [];
    if (q.subject === '公司金融') {
      blocks.push(`<div class="answer"><h4>参考答案 Reference answer</h4>
        <div class="txt">${hl(q.answer, kws)}</div></div>`);
      if (q.answer_translation)
        blocks.push(`<div class="answer"><h4>中文参考答案</h4><div class="txt small">${hl(q.answer_translation, kws)}</div></div>`);
    } else {
      const lines = String(q.answer || '').split('\n').filter(x => x.trim());
      const isSteps = lines.length > 1 && lines.some(l => /^[·【]/.test(l.trim()));
      let inner;
      if (isSteps) {
        inner = lines.map(l => {
          const t = l.trim();
          if (t.startsWith('【')) return `<div style="font-weight:600;color:#1f3b63;margin:8px 0 2px">${esc(t.replace(/^【|】$/g, ''))}</div>`;
          return `<div class="step"><span class="b">·</span><span>${esc(t.replace(/^·\s*/, ''))}</span></div>`;
        }).join('');
      } else {
        inner = `<div class="txt">${hl(q.answer, kws)}</div>`;
      }
      blocks.push(`<div class="answer"><h4>参考答案</h4>${inner}</div>`);
    }

    if (q.points && q.points.length > 1) {
      blocks.push(`<div class="sec-title" style="margin-left:0">要点自查（点一下表示已对上）</div>
        <ul class="points">${q.points.map((p, i) =>
        `<li data-pt="${i}"><span class="dot">✓</span><span>${esc(p)}</span></li>`).join('')}</ul>`);
    }
    if (kws.length) {
      blocks.push(`<div class="kw">${kws.map(k => `<span>${esc(k)}</span>`).join('')}</div>`);
    }
    return blocks.join('');
  }

  function viewPractice() {
    const s = ensureSession();
    if (!s.ids.length) {
      return `<div class="empty">这一组暂时没有题目。<br><br>
        <button class="btn ghost" data-nav="#/">返回首页</button></div>`;
    }
    if (s.idx < 0) s.idx = 0;
    if (s.idx >= s.ids.length) s.idx = s.ids.length - 1;

    const q = S.byId[s.ids[s.idx]];
    const st = statusOf(q.question_id);
    const isChoice = q.options && Object.keys(q.options).length >= 2;

    let head = `<div class="qmeta">
      <span class="pill">${esc(TYPE_LABEL[q.question_type] || q.question_type)}</span>
      ${q.chapter ? `<span class="pill">${esc(q.chapter)}</span>` : ''}
      ${q.source_page ? `<span class="muted">原书 p.${esc(q.source_page)}</span>` : ''}
      ${st === 'mastered' ? '<span class="pill g">已掌握</span>' : ''}
      ${isWrong(q.question_id) ? '<span class="pill r">错题</span>' : ''}
    </div>`;

    let body;
    if (q.subject === '公司金融') {
      body = `<div class="qtext en">${esc(q.question)}</div>
        ${q.translation ? `<div class="qtext cn">${esc(q.translation)}</div>` : ''}`;
    } else {
      body = `<div class="qtext">${esc(q.title ? q.title + '\n' : '')}${esc(q.question)}</div>`;
    }

    let opts = '';
    if (isChoice) {
      const ansLetter = (String(q.answer).match(/^\(?([A-D])\)?[\).]/) || [])[1] || '';
      opts = `<div class="opts">${Object.keys(q.options).map(k => {
        let cls = 'opt';
        if (s.picked) {
          if (k === ansLetter) cls += ' correct';
          else if (k === s.picked && s.picked !== ansLetter) cls += ' wrong';
        }
        const cn = q.options_cn && q.options_cn[k] ? `<small>${esc(q.options_cn[k])}</small>` : '';
        return `<button class="${cls}" data-opt="${k}" ${s.picked ? 'disabled' : ''}>
          <span class="k">${k})</span><span>${esc(q.options[k])}${cn}</span></button>`;
      }).join('')}</div>`;
    }

    let after = '';
    if (isChoice && (s.picked || s.gaveUp)) {
      const ansLetter = (String(q.answer).match(/^\(?([A-D])\)?[\).]/) || [])[1] || '';
      const ok = !!s.picked && s.picked === ansLetter;
      const msg = ok ? '答对了' : (s.gaveUp ? '已加入错题本（下次重点看这道）' : '答错了，已加入错题本');
      after = `<div class="card" style="margin-top:12px;border-color:${ok ? '#bfe0cf' : '#ecc4c4'};background:${ok ? 'var(--ok-soft)' : 'var(--bad-soft)'}">
        <div class="name" style="color:${ok ? 'var(--ok)' : 'var(--bad)'}">${msg}</div>
        ${ok ? '' : `<div class="desc">正确答案：${esc(ansLetter || '见解析')}</div>`}
      </div>` + answerHTML(q);
      if (ok && isWrong(q.question_id)) {
        after += `<button class="btn ok block" style="margin-top:10px" data-mark="mastered">已重新答对，标为「已掌握」</button>`;
      }
    } else if (!isChoice) {
      after = s.revealed ? answerHTML(q) : `<div class="card" style="margin-top:12px">
        <div class="muted">建议先自己默写/口述要点，再点「查看答案」对照。</div>
        <textarea class="input" id="draft" placeholder="（可选）在这里写你的答案要点，仅本机暂存，不上传"></textarea>
      </div>`;
    }

    let marks = '';
    if (s.revealed || (isChoice && (s.picked || s.gaveUp))) {
      marks = `<div class="mark-row">
        <button class="btn ok ${st === 'mastered' ? '' : 'ghost'}" data-mark="mastered">已掌握</button>
        <button class="btn warn ${st === 'learning' ? '' : 'ghost'}" data-mark="learning">不熟悉</button>
        <button class="btn bad ${st === 'none' ? '' : 'ghost'}" data-mark="none">未掌握</button>
      </div>`;
    }

    return `${head}${body}${opts}${after}${marks}
      <div class="controls">
        <button class="btn ghost" data-nav-step="-1">上一题</button>
        <button class="btn" data-act="${(isChoice ? (s.picked || s.gaveUp) : s.revealed) ? 'next' : 'reveal'}">
          ${isChoice ? ((s.picked || s.gaveUp) ? '下一题' : '不会，看答案') : (s.revealed ? '下一题' : '查看答案')}</button>
        <button class="btn ghost" data-nav-step="1">下一题</button>
      </div>`;
  }

  /* ---------------- 视图：错题本 ---------------- */
  function viewWrong() {
    const subjectFilter = S.query.get('subject') || '';
    let items = S.data.questions.filter(q => isWrong(q.question_id));
    if (subjectFilter) items = items.filter(q => q.subject === subjectFilter);
    const sort = S.query.get('sort') || 'time';
    items.sort((a, b) => {
      const ra = rec(a.question_id) || {}, rb = rec(b.question_id) || {};
      if (sort === 'subject') return (a.subject + a.chapter).localeCompare(b.subject + b.chapter);
      return (rb.lastWrongAt || 0) - (ra.lastWrongAt || 0);
    });
    const all = S.data.questions.filter(q => isWrong(q.question_id));
    const learning = all.filter(q => statusOf(q.question_id) !== 'mastered').length;
    const mastered = all.length - learning;

    const filt = ['', ...SUBJECTS].map(s =>
      `<option value="${esc(s)}" ${s === subjectFilter ? 'selected' : ''}>${s ? esc(s) : '全部科目'}</option>`).join('');

    const list = items.length ? items.map(q => {
      const r = rec(q.question_id) || {};
      const st = statusOf(q.question_id);
      const t = q.title ? q.title : q.question;
      return `<div class="list-item">
        <div class="t">${esc(t).slice(0, 160)}</div>
        <div class="m">
          <span class="pill">${esc(q.subject)}</span>
          <span>${esc(TYPE_LABEL[q.question_type] || q.question_type)}</span>
          ${st === 'mastered' ? '<span class="pill g">已掌握</span>' : '<span class="pill y">待复习</span>'}
          <span>错 ${r.wrongCount || 1} 次</span>
          ${r.lastWrongAt ? `<span>${new Date(r.lastWrongAt).toLocaleDateString()}</span>` : ''}
        </div>
        <div class="row wrap" style="margin-top:8px">
          <button class="btn sm soft" data-practice-one="${q.question_id}">做这道</button>
          ${st === 'mastered'
          ? `<button class="btn sm warn" data-mark="learning" data-id="${q.question_id}">移回待复习</button>`
          : `<button class="btn sm ok" data-mark="mastered" data-id="${q.question_id}">标为已掌握</button>`}
        </div>
      </div>`;
    }).join('') : `<div class="empty">这里还没有错题。<br>做选择题答错、或把题目标记为「不熟悉/未掌握」，就会自动进来。</div>`;

    return `
      <div class="card">
        <div class="row" style="justify-content:space-between">
          <div><div class="name">错题 ${all.length}</div>
            <div class="desc">待复习 ${learning} · 已掌握 ${mastered}</div></div>
          <button class="btn sm" data-start-wrong="${esc(subjectFilter)}">开始复习</button>
        </div>
      </div>
      <div class="row" style="margin-bottom:10px">
        <select id="f-sub" class="input" style="min-height:42px;padding:8px;flex:1">${filt}</select>
      </div>
      ${list}`;
  }

  /* ---------------- 视图：学习记录 ---------------- */
  function viewStats() {
    const o = overall();
    const perSubject = SUBJECTS.map(s => {
      const c = subjectCounts(s);
      const p = c.total ? Math.round(100 * c.mastered / c.total) : 0;
      return `<div class="deck"><div class="grow"><div class="t">${esc(s)}</div>
        <div class="s">${c.total} 题 · 已掌握 ${c.mastered} · 待复习 ${c.learning} · 错题 ${c.wrong}</div>
        <div class="bar"><i style="width:${p}%"></i></div></div></div>`;
    }).join('');

    const logs = (S.log || []).slice(-12).reverse().map(l =>
      `<div class="deck"><div class="grow"><div class="t" style="font-size:14px">${esc(l.subject)} · ${esc(l.deck)}</div>
        <div class="s">${new Date(l.ts).toLocaleString()} · 练 ${l.count} 题</div></div></div>`).join('')
      || '<div class="muted">还没有练习记录。</div>';

    return `
      <div class="card">
        <div class="row wrap" style="justify-content:space-between">
          <div><div class="name">${o.seen} / ${o.total}</div><div class="desc">已练习题目</div></div>
          <div><div class="name">${o.mastered}</div><div class="desc">已掌握</div></div>
          <div><div class="name">${o.learning}</div><div class="desc">待复习</div></div>
          <div><div class="name">${o.wrong}</div><div class="desc">错题本</div></div>
        </div>
      </div>
      <div class="sec-title">各科目进度</div>
      <div class="card">${perSubject}</div>
      <div class="sec-title">最近练习记录</div>
      <div class="card">${logs}</div>
      <div class="card">
        <div class="name" style="font-size:15px">数据备份</div>
        <div class="desc">记录只存在本机浏览器。清除网站数据会丢失，建议定期导出。</div>
        <div class="row wrap" style="margin-top:10px">
          <button class="btn sm soft" data-export>导出 JSON</button>
          <button class="btn sm ghost" data-import>恢复 JSON</button>
        </div>
      </div>`;
  }

  /* ---------------- 视图：导图 ---------------- */
  function viewGallery() {
    const imgs = (S.gallery || []).map((g, i) =>
      `<button data-img="${i}"><img loading="lazy" src="assets/img/${g.file}" alt="图 ${i + 1}">
        <div class="cap">第 ${g.page} 页 · 图 ${i + 1}</div></button>`).join('');
    return `<div class="muted" style="margin-bottom:10px">原书导图/骨架图，点开可放大看细节。</div>
      <div class="grid">${imgs}</div>`;
  }

  /* ---------------- 渲染 ---------------- */
  function render() {
    parseHash();
    const [seg, a, b] = S.route;
    let html = '', title = '我的考试复习题库', showBack = false;

    if (!seg) { html = viewHome(); }
    else if (seg === 's') { html = viewSubject(a); title = a; showBack = true; }
    else if (seg === 'p') { html = viewPractice(); title = sessionTitle(); showBack = true; }
    else if (seg === 'wrong') { html = viewWrong(); title = '错题复习'; showBack = true; }
    else if (seg === 'stats') { html = viewStats(); title = '学习记录'; showBack = true; }
    else if (seg === 'gallery') { html = viewGallery(); title = '导图与骨架图'; showBack = true; }
    else { html = viewHome(); }

    $('#view').innerHTML = html;
    $('#title').textContent = title;
    $('#back').hidden = !showBack;
    document.body.classList.toggle('no-foot', seg === 'p');

    // 计数器
    const s = S.session;
    $('#counter').textContent = (seg === 'p' && s && s.ids.length) ? `${s.idx + 1}/${s.ids.length}` : '';

    if (!S.session && seg !== 'p') { /* keep */ }
  }

  /* ---------------- 交互 ---------------- */
  function step(d) {
    const s = S.session;
    if (!s) return;
    const next = s.idx + d;
    if (next < 0) return toast('已经是第一题');
    if (next >= s.ids.length) {
      finishSession();
      return;
    }
    s.idx = next; s.revealed = false; s.picked = null; s.gaveUp = false; s.checked = {};
    render();
  }

  function finishSession() {
    const s = S.session;
    S.log.push({ ts: Date.now(), subject: s.subject, deck: s.deck, count: s.ids.length });
    if (S.log.length > 60) S.log = S.log.slice(-60);
    saveProgress();
    $('#view').innerHTML = `<div class="empty">这一组练完了 🎉<br><br>
      <button class="btn" data-nav="#/wrong">看看错题本</button>
      <button class="btn ghost" data-nav="#/">回首页</button></div>`;
    $('#counter').textContent = '';
  }

  function recordSession() {
    const s = S.session;
    if (!s || !s.ids.length) return;
    S.log.push({ ts: Date.now(), subject: s.subject, deck: s.deck, count: Math.min(s.idx + 1, s.ids.length) });
    if (S.log.length > 60) S.log = S.log.slice(-60);
    saveProgress();
  }

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-nav],[data-act],[data-opt],[data-mark],[data-pt],[data-nav-step],[data-practice-one],[data-start-wrong],[data-export],[data-import],[data-img]');
    if (!el) return;

    if (el.dataset.nav) { go(el.dataset.nav); return; }

    if (el.dataset.act === 'reveal') {
      const s = S.session; const q = S.byId[s.ids[s.idx]];
      if (q.options) { if (!s.picked && !s.gaveUp) { s.gaveUp = true; markWrong(q.question_id); } } else { s.revealed = true; }
      markSeen(q.question_id);
      render(); return;
    }
    if (el.dataset.act === 'next') { step(1); return; }
    if (el.dataset.navStep) { step(parseInt(el.dataset.navStep, 10)); return; }

    if (el.dataset.opt) {
      const s = S.session; const q = S.byId[s.ids[s.idx]];
      if (s.picked) return;
      s.picked = el.dataset.opt;
      const ansLetter = (String(q.answer).match(/^\(?([A-D])\)?[\).]/) || [])[1] || '';
      if (ansLetter && s.picked !== ansLetter) { markWrong(q.question_id); }
      else { markCorrect(q.question_id); }
      markSeen(q.question_id);
      render(); return;
    }

    if (el.dataset.mark) {
      const id = el.dataset.id || (S.session && S.session.ids[S.session.idx]);
      if (!id) return;
      setStatus(id, el.dataset.mark);
      toast(el.dataset.mark === 'mastered' ? '已标记为已掌握' : '已加入错题本，待复习');
      if (el.dataset.id) render(); else render();
      return;
    }

    if (el.dataset.pt !== undefined) {
      const s = S.session;
      s.checked[el.dataset.pt] = !s.checked[el.dataset.pt];
      el.classList.toggle('on', !!s.checked[el.dataset.pt]);
      return;
    }

    if (el.dataset.practiceOne) {
      const q = S.byId[el.dataset.practiceOne];
      S.session = { subject: q.subject, deck: deckKey(q), mode: 'wrong', ids: [q.question_id], idx: 0, revealed: false, picked: null, gaveUp: false, checked: {} };
      go(`#/p/${encodeURIComponent(q.subject)}/${encodeURIComponent(deckKey(q))}?mode=wrong`);
      return;
    }

    if (el.dataset.startWrong !== undefined) {
      const subject = el.dataset.startWrong;
      let ids = S.data.questions.filter(q => isWrong(q.question_id) && (!subject || q.subject === subject));
      if (!ids.length) return toast('暂时没有错题');
      S.session = {
        subject: subject || '综合', deck: '错题', mode: 'wrong',
        ids: ids.sort(() => Math.random() - 0.5).map(q => q.question_id), idx: 0, revealed: false, picked: null, gaveUp: false, checked: {}
      };
      go(`#/p/${encodeURIComponent(S.session.subject)}/错题?mode=wrong`);
      return;
    }

    if (el.hasAttribute('data-export')) { exportData(); return; }
    if (el.hasAttribute('data-import')) { $('#file-import').click(); return; }

    if (el.dataset.img !== undefined) {
      const g = S.gallery[parseInt(el.dataset.img, 10)];
      const m = document.createElement('div');
      m.className = 'modal';
      m.innerHTML = `<span class="x">×</span><img src="assets/img/${g.file}" alt="">`;
      m.addEventListener('click', () => m.remove());
      document.body.appendChild(m);
      return;
    }
  });

  document.addEventListener('change', (ev) => {
    if (ev.target.id === 'f-sub') {
      const v = ev.target.value;
      go('#/wrong' + (v ? `?subject=${encodeURIComponent(v)}` : ''));
    }
  });

  $('#back').addEventListener('click', back);
  window.addEventListener('hashchange', () => { if (S.route[0] !== 'p') { /* keep session */ } render(); });

  /* ---------------- 备份 / 恢复 ---------------- */
  function exportData() {
    const payload = { app: 'exam-bank', version: 1, exportedAt: new Date().toISOString(), progress: S.progress, log: S.log };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `复习记录_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('已导出学习记录');
  }

  $('#file-import').addEventListener('change', async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    let obj;
    try { obj = JSON.parse(await f.text()); } catch (e) { return toast('文件不是有效的 JSON'); }
    if (!obj || typeof obj.progress !== 'object') return toast('文件内容不是学习记录');
    if (!confirm(`将用文件中的记录覆盖当前设备：${Object.keys(obj.progress).length} 条题目记录、${(obj.log || []).length} 条练习记录。确定恢复？`)) return;
    S.progress = obj.progress || {};
    S.log = obj.log || [];
    await idbSet('progress', S.progress);
    await idbSet('log', S.log);
    toast('已恢复学习记录');
    render();
  });

  /* ---------------- 启动 ---------------- */
  async function boot() {
    try {
      const res = await fetch('data/questions.json', { cache: 'no-cache' });
      S.data = await res.json();
      S.data.questions.forEach(q => { S.byId[q.question_id] = q; });
      try {
        const g = await fetch('data/gallery.json', { cache: 'no-cache' });
        S.gallery = await g.json();
      } catch (e) { S.gallery = []; }
    } catch (e) {
      $('#view').innerHTML = '<div class="empty">题库加载失败：请检查网络后重试。<br>如果是离线打开，请先联网打开过一次。</div>';
      return;
    }
    S.progress = (await idbGet('progress')) || {};
    S.log = (await idbGet('log')) || [];
    if (!location.hash) location.hash = '#/';
    render();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  boot();
})();
