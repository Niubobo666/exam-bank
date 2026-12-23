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
      <div class="sec-title">新增模块</div>
      <button class="card tap" data-nav="#/wb">
        <div class="grow"><div class="name">公司金融单词本</div>
        <div class="desc">201 个专业术语 · 英文看中文 · 不会/模糊/已掌握</div></div><div class="chev">›</div></button>
      <button class="card tap" data-nav="#/mcq">
        <div class="grow"><div class="name">金融政策选择题</div>
        <div class="desc">229 道四选一 · 错题本 · 收藏 · 模拟测试</div></div><div class="chev">›</div></button>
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
    else if (seg === 'wb') { html = viewWB(); title = '公司金融单词本'; showBack = true; }
    else if (seg === 'wbs') { html = viewWBS(); title = '单词本 · 背诵'; showBack = true; }
    else if (seg === 'wbb') { html = viewWBB(); title = '单词本 · 快速浏览'; showBack = true; }
    else if (seg === 'mcq') { html = viewMCQ(); title = '金融政策选择题'; showBack = true; }
    else if (seg === 'mcqq') { html = viewMCQQ(); title = '选择题练习'; showBack = true; }
    else if (seg === 'mcqw') { html = viewMCQW(); title = '选择题错题本'; showBack = true; }
    else if (seg === 'mcqf') { html = viewMCQF(); title = '选择题收藏'; showBack = true; }
    else if (seg === 'mock') { html = viewMockSetup(); title = '模拟测试'; showBack = true; }
    else if (seg === 'mockrun') { html = viewMockRun(); title = '模拟测试'; showBack = true; }
    else if (seg === 'mockres') { html = viewMockRes(); title = '测试结果'; showBack = true; }
    else { html = viewHome(); }

    $('#view').innerHTML = html;
    $('#title').textContent = title;
    $('#back').hidden = !showBack;
    document.body.classList.toggle('no-foot', ['p', 'wbs', 'mcqq', 'mockrun'].includes(seg));

    // 计数器
    const s = S.session;
    let cnt = '';
    if (seg === 'p' && s && s.ids.length) cnt = `${s.idx + 1}/${s.ids.length}`;
    if (seg === 'wbs' && WB.sess && WB.sess.ids.length) cnt = `${WB.sess.idx + 1}/${WB.sess.ids.length}`;
    if (seg === 'mcqq' && MQ.sess && MQ.sess.ids.length) cnt = `${MQ.sess.idx + 1}/${MQ.sess.ids.length}`;
    if (seg === 'mockrun' && MQ.mock) cnt = `${MQ.mock.idx + 1}/${MQ.mock.ids.length}`;
    $('#counter').textContent = cnt;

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
    const payload = {
      app: 'exam-bank', version: 2, exportedAt: new Date().toISOString(),
      progress: S.progress, log: S.log,
      wbProgress: WB.prog, mcqProgress: MQ.prog, mockLog: MQ.mockLog
    };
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
    const wbN = obj.wbProgress ? Object.keys(obj.wbProgress).length : 0;
    const mqN = obj.mcqProgress ? Object.keys(obj.mcqProgress).length : 0;
    if (!confirm(`将用文件中的记录覆盖当前设备：${Object.keys(obj.progress).length} 条原有题库记录、${wbN} 个单词、${mqN} 道选择题记录。确定恢复？`)) return;
    S.progress = obj.progress || {};
    S.log = obj.log || [];
    if (obj.wbProgress) { WB.prog = obj.wbProgress; await idbSet('wbProgress', WB.prog); }
    if (obj.mcqProgress) { MQ.prog = obj.mcqProgress; await idbSet('mcqProgress', MQ.prog); }
    if (obj.mockLog) { MQ.mockLog = obj.mockLog; await idbSet('mockLog', MQ.mockLog); }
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
      const wb = await (await fetch('data/wordbook.json', { cache: 'no-cache' })).json();
      WB.terms = wb.terms || [];
      WB.chapters = (wb.meta && wb.meta.chapters) || [];
      WB.terms.forEach(t => { WB.byId[t.id] = t; });
      const mq = await (await fetch('data/policy_mcq.json', { cache: 'no-cache' })).json();
      MQ.items = mq || [];
      MQ.items.forEach(q => { MQ.byId[q.id] = q; });
    } catch (e) {
      $('#view').innerHTML = '<div class="empty">题库加载失败：请检查网络后重试。<br>如果是离线打开，请先联网打开过一次。</div>';
      return;
    }
    S.progress = (await idbGet('progress')) || {};
    S.log = (await idbGet('log')) || [];
    WB.prog = (await idbGet('wbProgress')) || {};
    MQ.prog = (await idbGet('mcqProgress')) || {};
    MQ.mockLog = (await idbGet('mockLog')) || [];
    if (!location.hash) location.hash = '#/';
    render();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  /* =========================================================
     新增模块一：公司金融单词本
     ========================================================= */
  const WB = { terms: [], byId: {}, prog: {}, sess: null };

  const WB_STATUS = { new: '未学', unknown: '不会', vague: '模糊', mastered: '已掌握' };

  function wbStatus(id) { const r = WB.prog[id]; return r ? r.status : 'new'; }

  function wbSetStatus(id, st) {
    const old = WB.prog[id] || {};
    WB.prog[id] = { status: st, lastReviewed: Date.now(), reviews: (old.reviews || 0) + 1 };
    idbSet('wbProgress', WB.prog);
  }

  function wbStats() {
    const s = { total: WB.terms.length, seen: 0, mastered: 0, vague: 0, unknown: 0 };
    WB.terms.forEach(t => {
      const st = wbStatus(t.id);
      if (st !== 'new') s.seen++;
      if (st === 'mastered') s.mastered++;
      else if (st === 'vague') s.vague++;
      else if (st === 'unknown') s.unknown++;
    });
    s.rate = s.seen ? Math.round(100 * s.mastered / s.seen) : 0;
    return s;
  }

  function wbList(scope, ch) {
    let arr = WB.terms.slice();
    if (ch) arr = arr.filter(t => t.chapter === ch);
    if (scope === 'star') arr = arr.filter(t => t.importance === '必背');
    if (scope === 'weak') arr = arr.filter(t => ['unknown', 'vague'].includes(wbStatus(t.id)));
    return arr;
  }

  function viewWB() {
    const s = wbStats();
    const chapters = WB.chapters || [];
    const opts = chapters.map(c => `<option value="${esc(c.name)}">${esc(c.name)}（${c.count}）</option>`).join('');
    return `
      <div class="card">
        <div class="name">公司金融单词本</div>
        <div class="desc">共 ${s.total} 个术语 · 英文 → 想中文 → 点开看答案</div>
        <div class="bar"><i style="width:${s.rate}%"></i></div>
        <div class="row wrap" style="margin-top:8px;gap:14px">
          <div><b>${s.seen}</b> <span class="muted">已学</span></div>
          <div><b>${s.mastered}</b> <span class="muted">已掌握</span></div>
          <div><b>${s.vague}</b> <span class="muted">模糊</span></div>
          <div><b>${s.unknown}</b> <span class="muted">不会</span></div>
          <div><b>${s.rate}%</b> <span class="muted">掌握率</span></div>
        </div>
      </div>

      <div class="row" style="gap:10px;margin-bottom:12px">
        <button class="btn" style="flex:1" data-wb-start="order|all|">顺序背诵</button>
        <button class="btn soft" style="flex:1" data-wb-start="random|all|">随机背诵</button>
      </div>

      <div class="card">
        <div class="name" style="font-size:15px">按章节 / 主题背</div>
        <div class="row" style="margin-top:8px;gap:8px">
          <select id="wb-ch" class="input" style="min-height:42px;padding:8px;flex:1">
            <option value="">全部章节</option>${opts}
          </select>
          <button class="btn sm" data-wb-chapter>开始</button>
        </div>
      </div>

      <div class="card">
        <div class="row wrap" style="gap:8px">
          <button class="btn sm soft" data-wb-start="order|star|">重点词汇（必背 ${WB.terms.filter(t => t.importance === '必背').length}）</button>
          <button class="btn sm warn" data-wb-start="order|weak|">薄弱词汇（${s.unknown + s.vague}）</button>
          <button class="btn sm ghost" data-nav="#/wbb">快速浏览</button>
        </div>
        <div class="desc" style="margin-top:8px">重点词汇＝原表标 ★★★「必背」的术语；薄弱词汇＝标记过「不会/模糊」的术语。</div>
      </div>`;
  }

  function wbEnsureSess() {
    const mode = S.query.get('mode') || 'order';
    const scope = S.query.get('scope') || 'all';
    const ch = S.query.get('ch') || '';
    const s = WB.sess;
    if (!s || s.scope !== scope || s.ch !== ch || s.mode !== mode) {
      let ids = wbList(scope, ch).map(t => t.id);
      if (mode === 'random') ids = ids.slice().sort(() => Math.random() - 0.5);
      WB.sess = { ids, idx: 0, revealed: false, mode, scope, ch };
    }
    return WB.sess;
  }

  function viewWBS() {
    const s = wbEnsureSess();
    if (!s.ids.length) {
      return `<div class="empty">这一组没有术语。<br><br><button class="btn ghost" data-nav="#/wb">返回单词本</button></div>`;
    }
    if (s.idx >= s.ids.length) s.idx = s.ids.length - 1;
    const t = WB.byId[s.ids[s.idx]];
    const st = wbStatus(t.id);
    return `
      <div class="qmeta">
        <span class="pill">${esc(t.chapter)}</span>
        <span class="pill ${t.importance === '必背' ? 'r' : 'g'}">${esc(t.importance)}</span>
        ${t.abbr ? `<span class="pill">${esc(t.abbr)}</span>` : ''}
        <span class="muted">第 ${t.num} / ${WB.terms.length} 词</span>
      </div>
      <div class="card" id="wb-card" data-wb-toggle>
        <div class="wb-en">${esc(t.english)}</div>
        ${s.revealed ? `
          <div class="wb-cn">${esc(t.chinese)}</div>
          <div class="wb-note">${esc(t.note)}</div>` : `
          <div class="wb-hint">先想出中文意思，再点这里看答案</div>`}
      </div>
      <div class="mark-row">
        <button class="btn bad ${st === 'unknown' ? '' : 'ghost'}" data-wb-mark="unknown">不会</button>
        <button class="btn warn ${st === 'vague' ? '' : 'ghost'}" data-wb-mark="vague">模糊</button>
        <button class="btn ok ${st === 'mastered' ? '' : 'ghost'}" data-wb-mark="mastered">已掌握</button>
      </div>
      <div class="controls">
        <button class="btn ghost" data-wb-step="-1">上一个</button>
        <button class="btn" data-wb-toggle>${s.revealed ? '收起中文' : '显示中文'}</button>
        <button class="btn ghost" data-wb-step="1">下一个</button>
      </div>`;
  }

  function viewWBB() {
    const ch = S.query.get('ch') || '';
    const chapters = WB.chapters || [];
    const opts = chapters.map(c => `<option value="${esc(c.name)}" ${c.name === ch ? 'selected' : ''}>${esc(c.name)}（${c.count}）</option>`).join('');
    const arr = wbList('all', ch);
    const rows = arr.map(t => `<div class="list-item">
        <div class="row" style="align-items:baseline;gap:8px">
          <b style="font-size:16px">${esc(t.english)}</b>
          ${t.abbr ? `<span class="muted">${esc(t.abbr)}</span>` : ''}
          <span class="pill ${t.importance === '必背' ? 'r' : 'g'}">${esc(t.importance)}</span>
        </div>
        <div style="margin-top:4px">${esc(t.chinese)}</div>
        <div class="muted" style="margin-top:3px">${esc(t.note)}</div>
      </div>`).join('');
    return `
      <div class="row" style="gap:8px;margin-bottom:10px">
        <select id="wb-ch" class="input" style="min-height:42px;padding:8px;flex:1">
          <option value="">全部章节</option>${opts}
        </select>
      </div>
      <div class="muted" style="margin-bottom:8px">共 ${arr.length} 条，英文与中文一起显示，适合考前快速过一遍。</div>
      ${rows}`;
  }

  /* =========================================================
     新增模块二：金融政策选择题
     ========================================================= */
  const MQ = { items: [], byId: {}, prog: {}, sess: null, mock: null, mockLog: [] };

  function mqRec(id) { return MQ.prog[id] || null; }
  function mqIsWrong(id) { const r = mqRec(id); return !!(r && r.wrong); }
  function mqIsFav(id) { const r = mqRec(id); return !!(r && r.fav); }
  function mqStatus(id) { const r = mqRec(id); return r ? r.status : 'new'; }

  function mqMark(id, ok) {
    const r = MQ.prog[id] || { status: 'new', wrong: false, wrongCount: 0, correct: 0, fav: false };
    r.lastSeenAt = Date.now();
    if (ok) {
      r.correct = (r.correct || 0) + 1;
      if (r.status === 'new') r.status = 'learning';
    } else {
      r.wrong = true;
      r.wrongCount = (r.wrongCount || 0) + 1;
      r.lastWrongAt = Date.now();
      r.status = 'learning';
    }
    MQ.prog[id] = r;
    idbSet('mcqProgress', MQ.prog);
  }

  function mqSetMaster(id, val) {
    const r = MQ.prog[id] || { status: 'new', wrong: false, wrongCount: 0, correct: 0, fav: false };
    r.status = val ? 'mastered' : 'learning';
    if (val) r.wrong = false;
    r.updated = Date.now();
    MQ.prog[id] = r;
    idbSet('mcqProgress', MQ.prog);
  }

  function mqToggleFav(id) {
    const r = MQ.prog[id] || { status: 'new', wrong: false, wrongCount: 0, correct: 0 };
    r.fav = !r.fav;
    MQ.prog[id] = r;
    idbSet('mcqProgress', MQ.prog);
    return r.fav;
  }

  function mqStats() {
    const s = { total: MQ.items.length, seen: 0, correct: 0, wrong: 0, fav: 0, mastered: 0 };
    MQ.items.forEach(q => {
      const r = mqRec(q.id);
      if (r && (r.correct || r.wrongCount)) s.seen++;
      if (r && r.wrong) s.wrong++;
      if (r && r.fav) s.fav++;
      if (r && r.status === 'mastered') s.mastered++;
    });
    return s;
  }

  function mqLectures() {
    const m = new Map();
    MQ.items.forEach(q => { m.set(q.lecture, (m.get(q.lecture) || 0) + 1); });
    return Array.from(m.entries());
  }

  function viewMCQ() {
    const s = mqStats();
    const lecs = mqLectures();
    const opts = lecs.map(([k, n]) => `<option value="${esc(k)}">${esc(k)}（${n} 题）</option>`).join('');
    return `
      <div class="card">
        <div class="name">金融政策选择题</div>
        <div class="desc">229 道四选一，覆盖名词解释 / 简答 / 论述考点，答完可回看原知识点</div>
        <div class="row wrap" style="margin-top:8px;gap:14px">
          <div><b>${s.total}</b> <span class="muted">总题数</span></div>
          <div><b>${s.seen}</b> <span class="muted">已做</span></div>
          <div><b>${s.wrong}</b> <span class="muted">错题</span></div>
          <div><b>${s.fav}</b> <span class="muted">收藏</span></div>
        </div>
      </div>

      <div class="row" style="gap:10px;margin-bottom:12px">
        <button class="btn" style="flex:1" data-mq-start="all">全部顺序</button>
        <button class="btn soft" style="flex:1" data-mq-start="random">随机练习</button>
      </div>

      <div class="card">
        <div class="name" style="font-size:15px">按讲 / 章节练习</div>
        <div class="row" style="margin-top:8px;gap:8px">
          <select id="mq-lec" class="input" style="min-height:42px;padding:8px;flex:1">${opts}</select>
          <button class="btn sm" data-mq-chapter>开始</button>
        </div>
      </div>

      <div class="card">
        <div class="name" style="font-size:15px">专项</div>
        <div class="row wrap" style="gap:8px;margin-top:8px">
          <button class="btn sm bad" data-nav="#/mcqw">错题本（${s.wrong}）</button>
          <button class="btn sm warn" data-nav="#/mcqf">收藏（${s.fav}）</button>
          <button class="btn sm soft" data-nav="#/mock">模拟测试</button>
        </div>
      </div>`;
  }

  function mqFiltered(mode, ch) {
    let arr = MQ.items.slice();
    if (mode === 'chapter') arr = arr.filter(q => q.lecture === ch);
    if (mode === 'wrong') arr = arr.filter(q => mqIsWrong(q.id));
    if (mode === 'fav') arr = arr.filter(q => mqIsFav(q.id));
    return arr;
  }

  function mqStart(mode, ch) {
    let ids = mqFiltered(mode, ch).map(q => q.id);
    if (mode === 'random') ids = ids.sort(() => Math.random() - 0.5);
    MQ.sess = { mode, ch: ch || '', ids, idx: 0, picked: null, revealed: false, relOpen: false };
    go(`#/mcqq?mode=${mode}${ch ? '&ch=' + encodeURIComponent(ch) : ''}`);
  }

  function mqEnsureSess() {
    const mode = S.query.get('mode') || 'all';
    const ch = S.query.get('ch') || '';
    const s = MQ.sess;
    if (!s || s.mode !== mode || s.ch !== ch) {
      let ids = mqFiltered(mode, ch).map(q => q.id);
      if (mode === 'random') ids = ids.sort(() => Math.random() - 0.5);
      MQ.sess = { mode, ch, ids, idx: 0, picked: null, revealed: false, relOpen: false };
    }
    return MQ.sess;
  }

  function mqRelBlock(q) {
    if (!q.related_subjective) return '';
    const rel = S.byId[q.related_subjective];
    if (!rel) return '';
    const type = rel.question_type;
    const label = { '名词解释': '名词解释', '简答题': '简答题', '论述题': '论述题', '知识点': '知识点' }[type] || '知识点';
    return `<div class="card rel">
      <div class="row" style="justify-content:space-between;align-items:flex-start;gap:8px">
        <div class="grow">
          <div class="muted">本题对应 ${esc(label)}</div>
          <div style="font-weight:600;margin-top:2px">${esc(rel.question)}</div>
        </div>
        <button class="btn sm ghost" data-mq-rel>${MQ.relOpen ? '收起' : '查看原知识点'}</button>
      </div>
      ${MQ.relOpen ? `<div class="divider"></div>
        <div class="txt" style="white-space:pre-wrap;font-size:15px">${esc(rel.answer)}</div>` : ''}
    </div>`;
  }

  function mqOptionClass(q, k, picked, revealed) {
    let cls = 'opt';
    if (revealed && picked) {
      if (k === q.correct) cls += ' correct';
      else if (k === picked) cls += ' wrong';
    }
    return cls;
  }

  function viewMCQQ() {
    const s = mqEnsureSess();
    if (!s.ids.length) {
      return `<div class="empty">这一组没有题目。<br><br><button class="btn ghost" data-nav="#/mcq">返回</button></div>`;
    }
    if (s.idx >= s.ids.length) s.idx = s.ids.length - 1;
    const q = MQ.byId[s.ids[s.idx]];
    const revealed = !!s.picked;
    const ok = s.picked === q.correct;

    return `
      <div class="qmeta">
        <span class="pill">${esc(q.lecture)}</span>
        <span class="pill">${esc((q.tags && q.tags[0]) || q.subjective_type)}</span>
        <span class="muted">第 ${s.idx + 1} / ${s.ids.length} 题</span>
        <button class="fav-btn" data-mq-fav="${q.id}">${mqIsFav(q.id) ? '★ 已收藏' : '☆ 收藏'}</button>
      </div>
      <div class="card">
        <div class="qtext" style="font-size:16.5px">${esc(q.question)}</div>
        <div class="opts">
          ${'ABCD'.split('').map(k => `<button class="${mqOptionClass(q, k, s.picked, revealed)}" data-mq-opt="${k}">
            <span class="k">${k}</span><span>${esc(q.options[k])}</span></button>`).join('')}
        </div>
      </div>
      ${revealed ? `
        <div class="card" style="border-color:${ok ? '#bfe0cf' : '#ecc4c4'};background:${ok ? 'var(--ok-soft)' : 'var(--bad-soft)'}">
          <div class="name" style="color:${ok ? 'var(--ok)' : 'var(--bad)'}">${ok ? '回答正确' : '回答错误'} · 正确答案 ${q.correct}</div>
          <div class="desc">${esc(q.source_kp)}</div>
        </div>
        <div class="answer">
          <h4>解析</h4>
          <div class="txt">${esc(q.explanation)}</div>
          <div class="divider"></div>
          ${'ABCD'.split('').map(k => `<div class="step"><span class="b">${k}</span><span>${esc(q.option_explanations[k] || '')}</span></div>`).join('')}
        </div>
        ${mqRelBlock(q)}` : `<div class="muted" style="margin:6px 2px">选一个选项，立刻看对错和解析。</div>`}
      <div class="controls">
        <button class="btn ghost" data-mq-step="-1">上一题</button>
        <button class="btn" data-mq-step="1">${s.idx + 1 >= s.ids.length ? '完成' : '下一题'}</button>
        <button class="btn ghost" data-nav="#/mcq">返回</button>
      </div>`;
  }

  function viewMCQW() {
    const items = MQ.items.filter(q => mqIsWrong(q.id));
    const learning = items.filter(q => mqStatus(q.id) !== 'mastered');
    const mastered = items.length - learning.length;
    const list = items.length ? items.map(q => {
      const r = mqRec(q.id) || {};
      return `<div class="list-item">
        <div class="t">${esc(q.question)}</div>
        <div class="m">
          <span class="pill">${esc(q.lecture)}</span>
          ${mqStatus(q.id) === 'mastered' ? '<span class="pill g">已掌握</span>' : '<span class="pill y">待复习</span>'}
          <span>错 ${r.wrongCount || 1} 次</span>
        </div>
        <div class="row wrap" style="margin-top:8px">
          <button class="btn sm soft" data-mq-one="${q.id}">做这道</button>
          ${mqStatus(q.id) === 'mastered'
            ? `<button class="btn sm warn" data-mq-master="0" data-id="${q.id}">移回待复习</button>`
            : `<button class="btn sm ok" data-mq-master="1" data-id="${q.id}">标为已掌握</button>`}
        </div>
      </div>`;
    }).join('') : '<div class="empty">还没有错题。答错的题会自动进来。</div>';
    return `
      <div class="card">
        <div class="row" style="justify-content:space-between">
          <div><div class="name">错题 ${items.length}</div>
            <div class="desc">待复习 ${learning.length} · 已掌握 ${mastered}</div></div>
          <button class="btn sm" data-mq-start="wrong">只练错题</button>
        </div>
        ${mastered ? `<button class="btn sm ghost" style="margin-top:8px" data-mq-clear>清除已掌握的错题（${mastered}）</button>` : ''}
      </div>
      ${list}`;
  }

  function viewMCQF() {
    const items = MQ.items.filter(q => mqIsFav(q.id));
    const list = items.length ? items.map(q => `<div class="list-item">
        <div class="t">${esc(q.question)}</div>
        <div class="m"><span class="pill">${esc(q.lecture)}</span><span>${esc(q.source_kp)}</span></div>
        <div class="row wrap" style="margin-top:8px">
          <button class="btn sm soft" data-mq-one="${q.id}">做这道</button>
          <button class="btn sm ghost" data-mq-fav="${q.id}">取消收藏</button>
        </div>
      </div>`).join('') : '<div class="empty">还没有收藏。做题时点右上角「☆ 收藏」。</div>';
    return `
      <div class="card"><div class="row" style="justify-content:space-between">
        <div><div class="name">收藏 ${items.length}</div><div class="desc">不熟悉或重点题目集中看</div></div>
        ${items.length ? '<button class="btn sm" data-mq-start="fav">只练收藏</button>' : ''}
      </div></div>
      ${list}`;
  }

  function viewMockSetup() {
    const opts = [10, 20, 30, 50].map(n => `<button class="btn ghost" data-mock-n="${n}">${n} 题</button>`).join('');
    return `
      <div class="card">
        <div class="name">模拟测试</div>
        <div class="desc">随机抽题，答题过程中不显示对错；交卷后给出总分、正确率和错题列表。错题会自动进入错题本。</div>
      </div>
      <div class="card">
        <div class="name" style="font-size:15px">选择题量</div>
        <div class="row wrap" style="gap:8px;margin-top:10px">${opts}</div>
      </div>
      <div class="muted">题库共 ${MQ.items.length} 题。</div>`;
  }

  function viewMockRun() {
    const m = MQ.mock;
    if (!m) return '<div class="empty">没有进行中的测试。<br><br><button class="btn ghost" data-nav="#/mock">去组卷</button></div>';
    const q = MQ.byId[m.ids[m.idx]];
    const picked = m.ans[q.id];
    return `
      <div class="qmeta">
        <span class="pill">模拟测试</span>
        <span class="pill">${esc(q.lecture)}</span>
        <span class="muted">第 ${m.idx + 1} / ${m.ids.length} 题</span>
      </div>
      <div class="card">
        <div class="qtext" style="font-size:16.5px">${esc(q.question)}</div>
        <div class="opts">
          ${'ABCD'.split('').map(k => `<button class="${picked === k ? 'opt correct' : 'opt'}" data-mock-opt="${k}">
            <span class="k">${k}</span><span>${esc(q.options[k])}</span></button>`).join('')}
        </div>
      </div>
      <div class="controls">
        <button class="btn ghost" data-mock-step="-1">上一题</button>
        <button class="btn" data-mock-step="1">${m.idx + 1 >= m.ids.length ? '交卷' : '下一题'}</button>
        <button class="btn ghost" data-mock-quit>退出</button>
      </div>`;
  }

  function viewMockRes() {
    const r = MQ.mockResult;
    if (!r) return '<div class="empty">还没有测试结果。</div>';
    const wrongIds = r.ids.filter(id => r.ans[id] !== MQ.byId[id].correct);
    const wrongList = wrongIds.map(id => {
      const q = MQ.byId[id];
      return `<div class="list-item">
        <div class="t">${esc(q.question)}</div>
        <div class="m"><span class="pill">${esc(q.lecture)}</span><span>你的答案 ${esc(r.ans[id] || '未答')} · 正确 ${esc(q.correct)}</span></div>
        <div class="m">${esc(q.answer_text)}</div>
      </div>`;
    }).join('');
    return `
      <div class="card">
        <div class="row wrap" style="gap:14px">
          <div><div class="name">${r.correct}/${r.ids.length}</div><div class="desc">正确题数</div></div>
          <div><div class="name">${r.ids.length - r.correct}</div><div class="desc">错误题数</div></div>
          <div><div class="name">${Math.round(100 * r.correct / r.ids.length)}%</div><div class="desc">正确率</div></div>
        </div>
      </div>
      <div class="row" style="gap:10px;margin-bottom:10px">
        <button class="btn" style="flex:1" data-nav="#/mock">再测一次</button>
        ${wrongIds.length ? '<button class="btn bad" style="flex:1" data-mq-mock-wrong>只练本次错题</button>' : ''}
      </div>
      ${wrongIds.length ? '<div class="sec-title">错题列表</div>' + wrongList : '<div class="card">全对，漂亮。</div>'}`;
  }

  /* ---------------- 新增模块交互 ---------------- */
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-wb-start],[data-wb-chapter],[data-wb-toggle],[data-wb-step],[data-wb-mark],[data-wb-ch],[data-mq-start],[data-mq-chapter],[data-mq-opt],[data-mq-step],[data-mq-fav],[data-mq-rel],[data-mq-master],[data-mq-clear],[data-mq-one],[data-mq-mock-wrong],[data-mock-n],[data-mock-opt],[data-mock-step],[data-mock-quit]');
    if (!el) return;

    // 单词本
    if (el.dataset.wbStart) {
      const [mode, scope, ch] = el.dataset.wbStart.split('|');
      WB.sess = null;
      go(`#/wbs?mode=${mode}&scope=${scope}${ch ? '&ch=' + encodeURIComponent(ch) : ''}`);
      return;
    }
    if (el.hasAttribute('data-wb-chapter')) {
      const ch = ($('#wb-ch') || {}).value || '';
      WB.sess = null;
      go(`#/wbs?mode=order&scope=all${ch ? '&ch=' + encodeURIComponent(ch) : ''}`);
      return;
    }
    if (el.hasAttribute('data-wb-toggle')) {
      if (!WB.sess) return;
      WB.sess.revealed = !WB.sess.revealed;
      render();
      return;
    }
    if (el.dataset.wbStep) {
      const s = WB.sess; if (!s) return;
      const n = s.idx + parseInt(el.dataset.wbStep, 10);
      if (n < 0) return toast('已经是第一个');
      if (n >= s.ids.length) { toast('这一组背完了'); return; }
      s.idx = n; s.revealed = false; render();
      return;
    }
    if (el.dataset.wbMark) {
      const s = WB.sess; if (!s) return;
      wbSetStatus(s.ids[s.idx], el.dataset.wbMark);
      toast(`已标记：${WB_STATUS[el.dataset.wbMark]}`);
      render();
      return;
    }

    // 选择题
    if (el.dataset.mqStart) { mqStart(el.dataset.mqStart, ''); return; }
    if (el.hasAttribute('data-mq-chapter')) {
      const v = ($('#mq-lec') || {}).value || '';
      mqStart('chapter', v);
      return;
    }
    if (el.dataset.mqOpt) {
      const s = MQ.sess; if (!s || s.picked) return;
      const q = MQ.byId[s.ids[s.idx]];
      s.picked = el.dataset.mqOpt;
      mqMark(q.id, s.picked === q.correct);
      render();
      return;
    }
    if (el.dataset.mqStep) {
      const s = MQ.sess; if (!s) return;
      const n = s.idx + parseInt(el.dataset.mqStep, 10);
      if (n < 0) return;
      if (n >= s.ids.length) {
        S.log.push({ ts: Date.now(), subject: '金融政策选择题', deck: s.mode + (s.ch ? '·' + s.ch : ''), count: s.ids.length });
        if (S.log.length > 60) S.log = S.log.slice(-60);
        saveProgress();
        toast('这一组做完了');
        go('#/mcq');
        return;
      }
      s.idx = n; s.picked = null; MQ.relOpen = false; render();
      return;
    }
    if (el.dataset.mqFav) {
      const on = mqToggleFav(el.dataset.mqFav);
      toast(on ? '已收藏' : '已取消收藏');
      render();
      return;
    }
    if (el.hasAttribute('data-mq-rel')) { MQ.relOpen = !MQ.relOpen; render(); return; }
    if (el.dataset.mqMaster) {
      mqSetMaster(el.dataset.id, el.dataset.mqMaster === '1');
      toast(el.dataset.mqMaster === '1' ? '已标为掌握' : '已移回待复习');
      render();
      return;
    }
    if (el.hasAttribute('data-mq-clear')) {
      let n = 0;
      Object.keys(MQ.prog).forEach(id => {
        if (MQ.prog[id].status === 'mastered' && MQ.prog[id].wrong) { MQ.prog[id].wrong = false; n++; }
      });
      idbSet('mcqProgress', MQ.prog);
      toast(`已清除 ${n} 道已掌握的错题`);
      render();
      return;
    }
    if (el.dataset.mqOne) {
      const id = el.dataset.mqOne;
      MQ.sess = { mode: 'one', ch: '', ids: [id], idx: 0, picked: null, revealed: false };
      go('#/mcqq?mode=one');
      return;
    }
    if (el.hasAttribute('data-mq-mock-wrong')) {
      const ids = MQ.mockResult.ids.filter(id => MQ.mockResult.ans[id] !== MQ.byId[id].correct);
      MQ.sess = { mode: 'mockwrong', ch: '', ids, idx: 0, picked: null, revealed: false };
      go('#/mcqq?mode=mockwrong');
      return;
    }

    // 模拟测试
    if (el.dataset.mockN) {
      const n = Math.min(parseInt(el.dataset.mockN, 10), MQ.items.length);
      const ids = MQ.items.map(q => q.id).sort(() => Math.random() - 0.5).slice(0, n);
      MQ.mock = { ids, idx: 0, ans: {} };
      go('#/mockrun');
      return;
    }
    if (el.dataset.mockOpt) {
      const m = MQ.mock; if (!m) return;
      m.ans[m.ids[m.idx]] = el.dataset.mockOpt;
      render();
      return;
    }
    if (el.dataset.mockStep) {
      const m = MQ.mock; if (!m) return;
      const n = m.idx + parseInt(el.dataset.mockStep, 10);
      if (n < 0) return;
      if (n >= m.ids.length) {
        const correct = m.ids.filter(id => m.ans[id] === MQ.byId[id].correct).length;
        m.ids.forEach(id => {
          if (m.ans[id] !== MQ.byId[id].correct) mqMark(id, false);
          else mqMark(id, true);
        });
        MQ.mockResult = { ids: m.ids.slice(), ans: Object.assign({}, m.ans), correct };
        MQ.mockLog.push({ ts: Date.now(), n: m.ids.length, correct });
        if (MQ.mockLog.length > 30) MQ.mockLog = MQ.mockLog.slice(-30);
        idbSet('mockLog', MQ.mockLog);
        MQ.mock = null;
        go('#/mockres');
        return;
      }
      m.idx = n; render();
      return;
    }
    if (el.hasAttribute('data-mock-quit')) {
      if (!confirm('退出后本次测试成绩不保存，确定退出？')) return;
      MQ.mock = null;
      go('#/mock');
      return;
    }
  });

  document.addEventListener('change', (ev) => {
    if (ev.target.id === 'wb-ch' && S.route[0] === 'wbb') {
      const v = ev.target.value;
      go('#/wbb' + (v ? '?ch=' + encodeURIComponent(v) : ''));
    }
  });

  boot();
})();
