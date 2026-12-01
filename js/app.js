(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const ALL = window.SORT_DATA || {};
  const STORE_VER = 'v3';

  // キャンフェスと磁石祭をひとつのリストにまとめる（どれを入れるかはスタート画面で選ぶ）
  const SERIES = [ALL.cf, ALL.mag].filter(Boolean).map((d) => ({
    id: d.id, name: d.short.replace(/マスコット$/, ''), theme: d.theme, src: d,
  }));
  const data = {
    id: 'all',
    title: 'キャンフェス・磁石祭 マスコットソート',
    short: 'マスコット',
    tag: 'キャンフェス磁石祭マスコットソート', // ハッシュタグ用（空白・記号なし）
    theme: '#d6453d',
    groups: SERIES.flatMap((s) => s.src.groups.map((g) => ({
      id: `${s.id}:${g.id}`, name: g.name, series: s.id, note: g.note,
    }))),
    characters: SERIES.flatMap((s) => s.src.characters.map((c) =>
      Object.assign({}, c, { group: `${s.id}:${c.group}`, series: s.id }))),
  };
  const setId = data.id;

  // ---------------------------------------------------------------- 保存
  const store = {
    get(key) {
      try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return null; }
    },
    set(key, val) {
      try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) { /* 保存できない環境でも動かす */ }
    },
    del(key) {
      try { localStorage.removeItem(key); } catch (_) { /* noop */ }
    },
  };

  function show(id) {
    document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== id; });
    window.scrollTo(0, 0);
  }

  const chars = new Map(data.characters.map((c) => [c.id, c]));
  const KEY = `mascotsort:${STORE_VER}:${setId}`;
  const PREF_KEY = `mascotsort:${STORE_VER}:prefs`;
  document.documentElement.style.setProperty('--accent', data.theme);
  document.title = data.title;
  $('#brand').textContent = data.title;
  $('#start-title').textContent = data.title;
  $('#hero-icons').innerHTML = shuffle(data.characters.filter((c) => c.official !== false)).slice(0, 7)
    .map((c) => `<img src="${c.icon}" alt="" style="--c:${c.color}">`).join('');
  // 読み込みが終わるまでは背景と同じ色にしておき、読み込めたらキャラの色と一緒に表示する
  document.querySelectorAll('#hero-icons img').forEach((img) => {
    const done = () => img.classList.add('loaded');
    if (img.complete && img.naturalWidth) done();
    else img.addEventListener('load', done, { once: true });
  });

  let sorter = null;
  let state = null; // { groups, entries, mode, thorough, topN, seed, history }
  let twoMode = false;
  let twoSel = new Set();
  let busy = false;
  let shownProgress = 0;

  // ---------- スタート画面: 作品ごとに「入れる/入れない」と年度を選ぶ
  const seriesEl = $('#series-list');
  let entryBox = null;
  for (const s of SERIES) {
    const sChars = data.characters.filter((c) => c.series === s.id);
    const box = document.createElement('div');
    box.className = 'series';
    box.style.setProperty('--c', s.theme);
    box.innerHTML = `
      <label class="series-toggle"><input type="checkbox" checked>
        <span class="series-name">${esc(s.name)}</span><span class="n">${sChars.length}人</span></label>
      <div class="chips years"></div>`;
    const yearsEl = box.querySelector('.years');
    const sGroups = data.groups.filter((x) => x.series === s.id);
    if (sGroups.length <= 1) {
      // 年度が1つしかない作品は、作品のチェックだけで選ぶ
      yearsEl.hidden = true;
      box.classList.add('single');
    }
    for (const g of sGroups) {
      const n = sChars.filter((c) => c.group === g.id).length;
      const label = document.createElement('label');
      label.className = 'chip';
      label.innerHTML = `<input type="checkbox" class="year" value="${g.id}" checked><span>${esc(g.name)}<span class="n">${n}</span></span>`;
      if (g.note) {
        // 補足がある年度は i マークを付け、カーソルを合わせる（スマホはタップ）と説明を出す
        const wrap = document.createElement('span');
        wrap.className = 'chip-wrap';
        wrap.append(label);
        wrap.insertAdjacentHTML('beforeend',
          `<button type="button" class="info" aria-label="${esc(g.note)}">i</button>` +
          `<span class="tip" role="tooltip">${esc(g.note)}</span>`);
        wrap.querySelector('.info').addEventListener('click', (ev) => {
          ev.stopPropagation();
          wrap.classList.toggle('open');
        });
        yearsEl.appendChild(wrap);
      } else {
        yearsEl.appendChild(label);
      }
    }
    if (sChars.some((c) => c.official === false)) {
      const label = document.createElement('label');
      label.className = 'chip sub';
      label.innerHTML = '<input type="checkbox" checked><span>公式マスコット以外の応募作品も入れる</span>';
      yearsEl.after(label);
      entryBox = label.querySelector('input');
    }
    const toggle = box.querySelector('.series-toggle input');
    const years = [...box.querySelectorAll('input.year')];
    const sync = () => {
      const on = years.filter((y) => y.checked).length;
      toggle.checked = on > 0;
      toggle.indeterminate = on > 0 && on < years.length;
      box.classList.toggle('off', on === 0);
    };
    toggle.addEventListener('change', () => {
      years.forEach((y) => { y.checked = toggle.checked; });
      sync();
      updateCount();
    });
    years.forEach((y) => y.addEventListener('change', () => { sync(); updateCount(); }));
    box.sync = sync;
    seriesEl.appendChild(box);
  }

  document.addEventListener('click', () => {
    document.querySelectorAll('.chip-wrap.open').forEach((w) => w.classList.remove('open'));
  });

  function selectedGroups() {
    return [...seriesEl.querySelectorAll('input.year:checked')].map((i) => i.value);
  }
  function radio(name) { return document.querySelector(`input[name=${name}]:checked`).value; }
  function setRadio(name, val) {
    const el = document.querySelector(`input[name=${name}][value="${val}"]`);
    if (el) el.checked = true;
  }
  function includeEntries() { return !entryBox || entryBox.checked; }
  function targetIds(groups, withEntries = true) {
    return data.characters
      .filter((c) => groups.includes(c.group) && (withEntries || c.official !== false))
      .map((c) => c.id);
  }
  if (entryBox) entryBox.addEventListener('change', updateCount);
  function updateCount() {
    const n = targetIds(selectedGroups(), includeEntries()).length;
    const k = Math.min(+radio('topn'), n);
    $('#target-count').textContent = n >= 2 ? `対象 ${n}人 から ベスト${k} を決めます` : '2人以上選んでください';
    $('#btn-start').disabled = n < 2;
  }
  document.querySelectorAll('input[name=topn]').forEach((el) => el.addEventListener('change', updateCount));

  function enterStart() {
    let saved = store.get(KEY);
    // キャラや年度の構成が変わった後の古い途中データは使わない
    if (saved && !(Array.isArray(saved.groups) &&
        saved.groups.every((g) => data.groups.some((x) => x.id === g)))) {
      store.del(KEY);
      saved = null;
    }
    if (saved) {
      if (saved.groups) {
        seriesEl.querySelectorAll('input.year').forEach((i) => { i.checked = saved.groups.includes(i.value); });
        seriesEl.querySelectorAll('.series').forEach((b) => b.sync());
      }
      setRadio('mode', saved.mode);
      setRadio('topn', saved.topN);
      if (entryBox) entryBox.checked = saved.entries !== false;
    }
    if (saved && saved.history && saved.history.length) {
      const s = makeSorter(saved);
      $('#resume-text').textContent = s.done
        ? '前回の結果が残っています。'
        : `前回の続きがあります（${s.count}問回答・約${Math.round(s.progress * 100)}%）`;
      $('#btn-resume').textContent = s.done ? '結果を見る' : '続きから再開';
      $('#resume-panel').hidden = false;
    } else {
      $('#resume-panel').hidden = true;
    }
    updateCount();
    show('screen-start');
  }

  function makeSorter(st) {
    return new Sorter(targetIds(st.groups, st.entries !== false), {
      topN: st.topN, maxChoices: st.mode, seed: st.seed, history: st.history,
      thorough: true, // 選ばれなかった人どうしも続けて比べる
    });
  }

  function save() {
    state.history = sorter.history;
    store.set(KEY, state);
  }

  $('#btn-start').addEventListener('click', () => {
    state = {
      groups: selectedGroups(),
      entries: includeEntries(),
      mode: +radio('mode'),
      topN: +radio('topn'),
      seed: (Math.random() * 2 ** 31) | 0,
      history: [],
    };
    sorter = makeSorter(state);
    shownProgress = sorter.progress;
    save();
    preload();
    next();
  });
  $('#btn-resume').addEventListener('click', () => {
    state = store.get(KEY);
    sorter = makeSorter(state);
    shownProgress = sorter.progress;
    preload();
    next();
  });
  $('#btn-discard').addEventListener('click', () => {
    store.del(KEY);
    $('#resume-panel').hidden = true;
  });

  function preload() {
    for (const id of sorter.ids) ResultRenderer.loadImage(chars.get(id).image);
  }

  // ---------- 比較画面
  const choicesEl = $('#choices');

  function next() {
    if (sorter.done) { enterResult(); return; }
    setTwoMode(false);
    renderChoices();
    show('screen-sort');
  }

  function renderChoices() {
    const cur = sorter.current;
    const n = cur.length;
    choicesEl.className = `choices n${n}`;
    choicesEl.style.setProperty('--n', n);
    choicesEl.innerHTML = '';
    cur.forEach((group, i) => {
      const b = document.createElement('button');
      b.className = 'choice';
      b.type = 'button';
      const names = group.map((id) => chars.get(id).name).join('・');
      b.setAttribute('aria-label', names);
      b.innerHTML = `<span class="key">${i + 1}</span><span class="imgs">${
        group.map((id) => `<img src="${chars.get(id).image}" alt="" draggable="false">`).join('')
      }</span><span class="name">${esc(names)}</span>`;
      b.addEventListener('click', () => choose(i, b));
      choicesEl.appendChild(b);
    });
    $('#question').textContent = questionText();
    $('#btn-two').hidden = !(sorter.maxChoices > 2 && n >= 3);
    $('#btn-undo').disabled = sorter.count === 0;
    $('#q-num').textContent = `${sorter.count + 1}問目`;
    // 見積もりが揺れても、回答を進めたときにバーが戻らないようにする
    shownProgress = Math.max(shownProgress, sorter.progress);
    const pct = Math.round(shownProgress * 100);
    $('#q-pct').textContent = `${pct}%`;
    $('#progress-fill').style.width = `${pct}%`;
    $('#progress').setAttribute('aria-valuenow', pct);
  }

  function choose(i, el) {
    if (busy) return;
    if (twoMode) {
      if (twoSel.has(i)) twoSel.delete(i);
      else if (twoSel.size < 2) twoSel.add(i);
      el.classList.toggle('selected', twoSel.has(i));
      $('#btn-two-ok').disabled = twoSel.size !== 2;
      return;
    }
    busy = true;
    el.classList.add('selected', 'pop');
    setTimeout(() => {
      sorter.choose([i]);
      save();
      busy = false;
      next();
    }, 160);
  }

  function setTwoMode(on) {
    twoMode = on;
    twoSel = new Set();
    $('#actions-normal').hidden = on;
    $('#actions-two').hidden = !on;
    $('#btn-two-ok').disabled = true;
    choicesEl.querySelectorAll('.choice').forEach((c) => c.classList.remove('selected'));
    $('#question').textContent = questionText();
  }

  $('#btn-tie').addEventListener('click', () => {
    if (busy) return;
    sorter.same();
    save();
    next();
  });
  $('#btn-two').addEventListener('click', () => setTwoMode(true));
  $('#btn-two-cancel').addEventListener('click', () => setTwoMode(false));
  $('#btn-two-ok').addEventListener('click', () => {
    if (twoSel.size !== 2) return;
    sorter.choose([...twoSel]);
    save();
    next();
  });
  $('#btn-undo').addEventListener('click', undo);
  $('#btn-quit').addEventListener('click', () => { save(); enterStart(); });

  function undo() {
    if (sorter.undo()) { shownProgress = sorter.progress; save(); next(); }
  }
  function questionText() {
    if (twoMode) return '好きな2人を選んでください';
    return sorter.current && sorter.current.length === 2 ? 'どっちが好き？' : 'いちばん好きなのは？';
  }

  document.addEventListener('keydown', (e) => {
    if ($('#screen-sort').hidden) return;
    if (e.target instanceof Element && e.target.matches('input, textarea')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= (sorter.current || []).length) {
      choose(n - 1, choicesEl.children[n - 1]);
    } else if (e.key === 'z' || e.key === 'Z' || e.key === 'Backspace') {
      e.preventDefault();
      undo();
    } else if (e.key === 'Escape' && twoMode) {
      setTwoMode(false);
    }
  });

  // ---------- 結果画面
  const canvas = $('#result-canvas');
  const prefs = Object.assign({ layout: 'ranking', bg: 'light', font: 'maru', name: '' }, store.get(PREF_KEY) || {});
  setRadio('layout', prefs.layout);
  $('#name-input').value = prefs.name;

  let drawToken = 0;
  async function redraw() {
    const token = ++drawToken;
    const tmp = document.createElement('canvas');
    await ResultRenderer.draw(tmp, {
      data, chars, ranking: sorter.ranking, topN: sorter.topN,
      layout: prefs.layout, bg: 'light', font: 'maru', name: prefs.name.trim(),
      tag: data.tag,
    });
    if (token !== drawToken) return;
    canvas.width = tmp.width;
    canvas.height = tmp.height;
    canvas.getContext('2d').drawImage(tmp, 0, 0);
  }

  function enterResult() {
    $('#save-note').hidden = true;
    show('screen-result');
    redraw();
  }

  function onPref() {
    prefs.layout = radio('layout');
    prefs.name = $('#name-input').value;
    store.set(PREF_KEY, prefs);
    redraw();
  }
  ['layout'].forEach((n) =>
    document.querySelectorAll(`input[name=${n}]`).forEach((el) => el.addEventListener('change', onPref)));
  let nameTimer = 0;
  $('#name-input').addEventListener('input', () => {
    clearTimeout(nameTimer);
    nameTimer = setTimeout(onPref, 250);
  });

  function toBlob() {
    return new Promise((resolve, reject) => {
      try {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/png');
      } catch (err) { reject(err); }
    });
  }
  function saveNote(msg) {
    const el = $('#save-note');
    el.textContent = msg;
    el.hidden = false;
  }
  const BLOCKED_MSG = 'ファイルを直接開いているため、画像を保存できません。Webサーバー経由で開いてください（README参照）。';

  $('#btn-save').addEventListener('click', async () => {
    try {
      const blob = await toBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${data.id}-ranking.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (_) {
      saveNote(BLOCKED_MSG);
    }
  });

  function shareText() {
    const lines = sorter.ranking.slice(0, 3).map((r) =>
      `${r.rank}位 ${r.ids.map((id) => chars.get(id).name).join('・')}`);
    return `${prefs.name.trim() ? prefs.name.trim() + 'の' : ''}推し${data.short}\n${lines.join('\n')}\n#${data.tag}`;
  }
  function siteUrl() {
    // 末尾の ?s=3 は、Xが以前に保存した（画像なしの）カードを使わず読み直させるため
    return location.protocol.startsWith('http') ? `${location.origin}${location.pathname}?s=3` : '';
  }
  function xIntentUrl() {
    const q = new URLSearchParams({ text: shareText() });
    if (siteUrl()) q.set('url', siteUrl());
    return `https://x.com/intent/post?${q}`;
  }

  // Xで共有: 結果画像をクリップボードにコピーしてから、Xの投稿画面を開く
  $('#btn-x').addEventListener('click', async () => {
    let copied = false;
    try {
      // Safari はクリック直後に write を呼ぶ必要があるので、画像は Promise のまま渡す
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': toBlob() })]);
      copied = true;
    } catch (_) { /* 非対応ブラウザ・ファイル直開きなど */ }
    const intent = xIntentUrl();
    const w = window.open(intent, '_blank');
    if (w) w.opener = null;
    const el = $('#save-note');
    el.textContent = copied
      ? '結果画像をコピーしました。Xの投稿画面で貼り付けて（長押し→ペースト / ⌘V・Ctrl+V）投稿してください。'
      : '画像をコピーできませんでした。「画像保存」で保存してから、Xの投稿に添付してください。';
    if (!w) {
      const a = document.createElement('a');
      a.href = intent;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = ' Xを開く';
      el.appendChild(a);
    }
    el.hidden = false;
  });

  $('#btn-share').addEventListener('click', async () => {
    const text = shareText();
    const url = siteUrl();
    try {
      const blob = await toBlob();
      const file = new File([blob], `${data.id}-ranking.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text: url ? `${text}\n${url}` : text });
        return;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
    window.open(xIntentUrl(), '_blank', 'noopener');
  });

  $('#btn-retry').addEventListener('click', () => {
    store.del(KEY);
    enterStart();
  });

  // ---------------------------------------------------------------- util
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  enterStart();
})();
