'use strict';

const main = document.querySelector('#main');
const modal = document.querySelector('#modal');
const modalContent = document.querySelector('#modal-content');
const offline = Array.isArray(window.PRACTICE_PREVIEW);
const canShare = !offline || location.protocol === 'https:';
const labels = {mcq:'I. Trắc nghiệm nhiều lựa chọn', tf:'II. Đúng – Sai', short:'III. Trả lời ngắn', essay:'IV. Tự luận'};
const typeNames = {mcq:'Nhiều lựa chọn', tf:'Đúng – Sai', short:'Trả lời ngắn', essay:'Tự luận'};
const order = Object.keys(labels);
const letters = 'ABCD';
const flags = 'abcd';
const local = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch { /* A blocked storage API must not prevent submitting. */ }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* optional draft */ }
  }
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const plain = value => esc(value).replace(/\n/g, '<br>');
const decimal = value => Number(value).toLocaleString('vi-VN',{maximumFractionDigits:2});
const timestamp = value => new Date(value).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
const text = (id, value) => { const node = document.getElementById(id); if (node) node.textContent = value; };
const at = selector => document.querySelector(selector);
let catalog = [];
let active = null;
let timer = null;
let teacher = false;
let draftExam = null;
let view = 0;
let mathReady = null;

function newID() {
  if (window.crypto.randomUUID) return window.crypto.randomUUID();
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const s = Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
  return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');
}

async function api(path, value, body) {
  if (offline) return previewApi(path,value);
  const options = body ? {method:'POST',body} : value !== undefined ?
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)} : {};
  const response = await fetch(path,options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Không kết nối được máy chủ.');
  return result;
}

function previewApi(path, value) {
  const summarize = exam => ({
    id:exam.id,title:exam.title,origin:exam.origin,minutes:exam.minutes,
    counts:Object.fromEntries(order.map(kind => [kind,exam.questions.filter(q => q.type===kind).length]))
  });
  if (path === '/api/exams') return window.PRACTICE_PREVIEW.map(summarize);
  if (path.startsWith('/api/exams/')) {
    const exam = window.PRACTICE_PREVIEW.find(x => x.id === decodeURIComponent(path.split('/').pop()));
    if (!exam) throw new Error('Không tìm thấy đề.');
    return {...summarize(exam),questions:exam.questions.map(({key,...q}) => q)};
  }
  if (path === '/api/attempts') {
    const exam = window.PRACTICE_PREVIEW.find(x => x.id===value.exam_id);
    const score = gradePreview(exam,value.answers);
    return {...value,...score,created_at:new Date().toISOString()};
  }
  return {teacher:false};
}

function typeset(scope) {
  if (!scope || (offline && location.protocol === 'file:') || !/\$[^$]+\$|\\\(|\\\[/.test(scope.textContent)) return;
  if (!mathReady) {
    window.MathJax = {startup:{typeset:false},tex:{inlineMath:[['$','$'],['\\(','\\)']], packages:{'[-]':['autoload','require']}},options:{skipHtmlTags:['script','noscript','style','textarea','pre','code']}};
    mathReady = new Promise(resolve => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-chtml.js';
      s.onload = () => window.MathJax.startup.promise.then(resolve,resolve);
      s.onerror = resolve;
      document.head.append(s);
    });
  }
  mathReady.then(() => {
    if (scope.isConnected) window.MathJax.typesetPromise?.([scope]).catch(() => {});
  });
}

function modalShow(markup,wide=false) {
  modal.classList.toggle('wide',wide);
  modalContent.innerHTML = '<button class="dialog-close" aria-label="Đóng" id="dialog-close">×</button>'+markup;
  at('#dialog-close').onclick = () => modal.close();
  if (!modal.open) modal.showModal();
}

function setPage(html,tab='student') {
  main.innerHTML = html;
  for (const id of ['student','teacher']) {
    document.getElementById(id).classList.toggle('active',id===tab);
    document.getElementById(id).toggleAttribute('aria-current',id===tab);
  }
  window.scrollTo({top:0,behavior:'instant'});
  main.focus();
}

function shareURL(id) {
  const url = new URL(location.href);
  url.search = id ? '?de='+encodeURIComponent(id) : '';
  url.hash = '';
  return url.href;
}

async function copyURL(id) {
  const url = shareURL(id);
  try { await navigator.clipboard.writeText(url); }
  catch {
    modalShow(`<h2>Liên kết đề</h2><input id="share-url" aria-label="Liên kết đề" readonly value="${esc(url)}">`);
    at('#share-url').select();
    return;
  }
  modalShow('<h2>Đã sao chép liên kết đề</h2>');
}

async function home(clear=true) {
  const ticket = ++view;
  clearInterval(timer);
  active = null;
  if (clear && canShare && location.search) history.replaceState(null,'',shareURL());
  setPage('<p class="loading">Đang tải đề luyện tập…</p>');
  try {
    catalog = await api('/api/exams');
    if (ticket!==view) return;
    const cards = catalog.map((e,i) => `
      <article class="exam">
        <span class="badge">${e.id.startsWith('de-12-') ? 'Toán 12' : 'Đề bổ sung'}</span>
        <h3>${esc(e.title)}</h3>
        <div class="meta">${Object.values(e.counts).reduce((a,b)=>a+b,0)} câu · ${e.minutes} phút</div>
        <div class="actions">
          <button class="primary" data-start="${esc(e.id)}">Làm bài <span aria-hidden="true">→</span></button>
          ${canShare ? `<button class="secondary" data-share="${esc(e.id)}" aria-label="Sao chép liên kết ${esc(e.title)}">Chép link</button>` : ''}
        </div>
      </article>`).join('');
    setPage(`<section class="hero">
      <div class="kicker">Toán 12 · Ôn tập cuối kì I</div>
      <h1>Ôn tập cuối học kì I</h1>
      <p>Chọn đề, nhập họ và tên rồi làm bài. Điểm trắc nghiệm được hiển thị ngay sau khi nộp.</p>
      <span class="hero-art" aria-hidden="true">∑ &nbsp; π</span>
      </section>
      ${offline ? '<div class="notice">Bản mở thử. Bài làm và kết quả hiển thị trong phiên này.</div>' : ''}
      <div class="hgroup between"><h2>Bộ đề luyện tập</h2><span class="meta">${catalog.length} đề</span></div>
      <div class="grid">${cards}</div>`);
    main.querySelectorAll('[data-start]').forEach(b => b.onclick = () => askName(b.dataset.start));
    main.querySelectorAll('[data-share]').forEach(b => b.onclick = () => copyURL(b.dataset.share));
    const id = new URLSearchParams(location.search).get('de');
    if (!clear && id) {
      if (!catalog.some(e => e.id===id)) {
        try { catalog.push(await api('/api/exams/'+encodeURIComponent(id))); }
        catch { return; }
      }
      if (ticket===view) await askName(id);
    }
  } catch (err) {
    if (ticket===view) setPage(`<p role="alert" class="notice error">${esc(err.message)}</p><button id="reload" class="primary">Thử lại</button>`);
    at('#reload')?.addEventListener('click',()=>home(clear));
  }
}

async function askName(id) {
  const item = catalog.find(e => e.id===id);
  if (!item) return;
  const saved = local.get('pdm-draft-'+id,null);
  modalShow(`<div class="kicker">Ôn tập cuối học kì I</div>
    <h2>${esc(item.title)}</h2>
    <p class="muted">Thời gian tham khảo ${item.minutes} phút.</p>
    <form id="name-form"><label class="form-label" for="full-name">Họ và tên</label>
    <input id="full-name" name="full-name" autocomplete="name" required minlength="2" maxlength="100"
      placeholder="Nhập họ và tên" value="${esc(saved?.name || local.get('pdm-name',''))}">
    <p id="name-status" class="status" role="alert"></p>
    <div class="actions dialog-actions"><button class="primary" type="submit">${saved?'Tiếp tục hoặc bắt đầu bài':'Bắt đầu làm bài'}</button></div></form>`);
  at('#name-form').onsubmit = async e => {
    e.preventDefault();
    const name = at('#full-name').value.trim().replace(/\s+/g,' ');
    if (name.length<2 || !/\p{L}/u.test(name)) return text('name-status','Nhập họ và tên hợp lệ.');
    const submit = e.submitter;
    submit.disabled = true;
    try {
      const exam = await api('/api/exams/'+encodeURIComponent(id));
      local.set('pdm-name',name);
      active = {exam, name, id:saved?.name===name ? saved.id : newID(),
        started:saved?.name===name ? saved.started : Date.now(),
        answers:saved?.name===name && saved.answers.length===exam.questions.length ?
          saved.answers : exam.questions.map(() => null)};
      if (canShare) history.replaceState(null,'',shareURL(id));
      modal.close();
      renderExam();
    } catch (err) {
      text('name-status',err.message);
      submit.disabled = false;
    }
  };
}

function questionList(exam) {
  const count = Object.fromEntries(order.map(t=>[t,0]));
  return exam.questions.map((q,i) => ({q,i,n:++count[q.type]}));
}

function questionMarkup(q,i,n,value,writable) {
  let inputs = '';
  if (q.type==='mcq' && writable) {
    inputs = '<div class="choice-grid">'+q.options.map((o,j) => `
      <label class="option"><input type="radio" name="q${i}" data-index="${i}" value="${j}" ${value===j?'checked':''}
        aria-label="Câu ${n}, phương án ${letters[j]}"><b>${letters[j]}.</b><span class="rich">${o}</span></label>`).join('')+'</div>';
  }
  if (q.type==='tf' && writable) {
    inputs = q.options.map((o,j) => `<div class="statement"><b>${flags[j]})</b><div class="rich">${o}</div>
      <div class="tf-options">${[true,false].map(flag => `<label><input type="radio" name="q${i}-${j}" data-index="${i}" data-item="${j}"
        value="${flag}" ${value?.[j]===flag?'checked':''} aria-label="Câu ${n}, ý ${flags[j]}, ${flag?'Đúng':'Sai'}">${flag?'Đúng':'Sai'}</label>`).join('')}</div></div>`).join('');
  }
  if (q.type==='short' && writable) {
    inputs = `<input class="short" type="text" inputmode="decimal" maxlength="32" data-index="${i}" aria-label="Đáp án câu ${n}" value="${esc(value)}" placeholder="Nhập kết quả">`;
  }
  if (q.type==='essay' && writable) {
    inputs = `<textarea placeholder="Nhập lời giải" aria-label="Lời giải câu ${n}" data-index="${i}" maxlength="12000">${esc(value)}</textarea>`;
  }
  return `<article class="question" id="q-${i}"><h3>Câu ${n} ${q.excluded?'<span class="badge">Luyện thêm</span>':''}</h3><div class="rich">${q.prompt}</div>${inputs}</article>`;
}

function answered(q,value) {
  if (q.type==='tf') return Array.isArray(value) && value.filter(x=>typeof x==='boolean').length===4;
  return value != null && String(value).trim()!=='';
}

function progress()
{
  if (!active) return;
  const {exam,answers} = active;
  let count = 0;
  exam.questions.forEach((q,i) => {
    const done = answered(q,answers[i]);
    if (done) count++;
    document.getElementById('jump-'+i)?.classList.toggle('done',done);
  });
  at('#progress').value = count;
  text('progress-text',count+'/'+exam.questions.length+' câu');
}

function tick() {
  if (!active) return;
  const remaining = Math.max(0,active.exam.minutes*60-Math.floor((Date.now()-active.started)/1000));
  const m = String(Math.floor(remaining/60)).padStart(2,'0');
  const s = String(remaining%60).padStart(2,'0');
  text('clock',remaining ? m+':'+s : 'Hết giờ tham khảo');
}

function saveDraft() {
  const {exam,...rest} = active;
  local.set('pdm-draft-'+exam.id,rest);
}

function renderExam() {
  ++view;
  const {exam,name,answers} = active;
  const entries = questionList(exam);
  const sections = order.map(kind => {
    const found = entries.filter(x=>x.q.type===kind);
    if (!found.length) return '';
    return `<section><h2 class="part-head">${labels[kind]}</h2>${found.map(x=>questionMarkup(x.q,x.i,x.n,answers[x.i],true)).join('')}</section>`;
  }).join('');
  setPage(`<button class="link-btn" id="back">← Bộ đề</button>
    <header class="quiz-head"><div class="kicker">Bài làm của ${esc(name)}</div><h1>${esc(exam.title)}</h1>
    <p class="muted">${entries.length} câu · ${exam.minutes} phút tham khảo</p></header>
    <div class="quiz-layout"><div class="quiz-questions">${sections}
      <button class="primary mobile-submit" id="bottom-submit">Nộp bài</button></div>
    <aside class="panel jump-panel"><div class="between"><b>Tiến độ</b><span id="clock" class="clock"></span></div>
      <progress class="progress" id="progress" max="${entries.length}" aria-label="Tiến độ làm bài"></progress>
      <p class="meta" id="progress-text"></p>
      <div class="jump-grid">${order.flatMap(k=>entries.filter(x=>x.q.type===k)).map(({i,n,q})=>
        `<a class="jump" id="jump-${i}" href="#q-${i}" aria-label="${typeNames[q.type]}, câu ${n}">${i+1}</a>`).join('')}</div>
      <button class="primary" id="submit">Nộp bài</button></aside></div>`);
  main.oninput = event => {
    const control = event.target;
    if (control.dataset.index === undefined || !active) return;
    const i = Number(control.dataset.index);
    if (control.dataset.item !== undefined) {
      const items = answers[i] || Array(4).fill(null);
      items[Number(control.dataset.item)] = control.value==='true';
      answers[i] = items;
    } else {
      answers[i] = control.type==='radio' ? Number(control.value) : control.value;
    }
    saveDraft();
    progress();
  };
  at('#back').onclick = () => home();
  at('#submit').onclick = confirmSubmit;
  at('#bottom-submit').onclick = confirmSubmit;
  saveDraft();
  progress();
  tick();
  clearInterval(timer);
  timer = setInterval(tick,1000);
  typeset(main);
}

function confirmSubmit() {
  const {exam,answers} = active;
  const missing = exam.questions.filter((q,i) => !answered(q,answers[i])).length;
  modalShow(`<h2>Nộp bài?</h2><p>${missing ? `Còn ${missing} câu chưa trả lời đầy đủ.` : 'Bạn đã điền đủ các câu.'}</p>
    <p id="submit-status" class="status" role="alert"></p><div class="actions dialog-actions">
    <button class="secondary" id="keep">Làm tiếp</button><button class="primary" id="send">Xác nhận nộp</button></div>`);
  at('#keep').onclick = () => modal.close();
  at('#send').onclick = async e => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      const result = await api('/api/attempts',{exam_id:exam.id,answers,name:active.name,id:active.id});
      local.remove('pdm-draft-'+exam.id);
      clearInterval(timer);
      active = null;
      modal.close();
      renderResult(exam,result);
    } catch(err) {
      text('submit-status',err.message);
      button.disabled = false;
    }
  };
}

function keyText(q,key) {
  if (q.type==='mcq') return key==null?'—':letters[key];
  if (q.type==='tf') return (key || [null,null,null,null]).map(v=>v==null?'—':v?'Đ':'S').join(' / ');
  return String(key || '—');
}

function renderResult(exam,result) {
  ++view;
  const complete = result.essay!=null;
  const score = complete ? result.auto+result.essay : result.auto;
  const max = complete ? 10 : result.auto_max;
  function review({q,i,n}) {
    const d = result.details[i];
    if (!d) return '';
    const perfect = d.correct===d.outOf;
    return `<article class="question review">
      <div class="between"><h3>${typeNames[q.type]} · Câu ${n}</h3><span class="${perfect?'good':'bad'}">${d.correct}/${d.outOf} đúng</span></div>
      <div class="rich">${q.prompt}</div>
      ${q.options.length ? `<details><summary class="meta">Xem ${q.type==='tf'?'các mệnh đề':'các phương án'}</summary>
        <ol type="${q.type==='tf'?'a':'A'}" class="rich">${q.options.map(option=>`<li>${option}</li>`).join('')}</ol>
        </details>`:''}
      <div class="meta">Bài làm ${esc(keyText(q,result.answers[i]))} · Đáp án ${esc(keyText(q,d.key))}</div></article>`;
  }
  setPage(`<button class="link-btn" id="back">← Bộ đề</button>
    <header class="quiz-head"><div class="kicker">Kết quả luyện tập</div><h1>${esc(exam.title)}</h1><p class="muted">${esc(result.name)}</p></header>
    <div class="score-hero"><span class="score">${decimal(score)}/${max}</span>
      <div><div class="kicker">${complete?'Tổng điểm':'Điểm chấm tự động'}</div>
      <div>${complete?'Đã chấm xong':offline?'Tự luận dành cho giáo viên chấm ở bản máy chủ':'Tự luận đang chờ giáo viên chấm'}</div></div></div>
    <div class="actions"><button class="secondary" id="try-again">Làm lại đề</button>
    ${!complete && !offline ? '<button class="secondary" id="refresh-score">Cập nhật điểm tự luận</button>' : ''}</div>
    <p class="status" id="result-status" role="alert"></p>
    <h2>Đối chiếu đáp án</h2>${questionList(exam).map(review).join('')}`);
  at('#back').onclick = () => home();
  at('#try-again').onclick = () => askName(exam.id);
  at('#refresh-score')?.addEventListener('click',async () => {
    try { renderResult(exam,await api('/api/results/'+result.id)); }
    catch (err) { text('result-status',err.message); }
  });
  typeset(main);
}

function login() {
  modalShow(`<h2>Giáo viên</h2><form id="login-form">
    <label for="password" class="form-label">Mật khẩu giáo viên</label>
    <input type="password" id="password" required autocomplete="current-password">
    <p class="status" id="login-status" role="alert"></p>
    <button class="primary" type="submit">Đăng nhập</button></form>`);
  at('#login-form').onsubmit = async e => {
    e.preventDefault();
    e.submitter.disabled = true;
    try {
      await api('/api/login',{password:at('#password').value});
      teacher = true;
      modal.close();
      dashboard();
    } catch(err) {
      text('login-status',err.message);
      e.submitter.disabled = false;
    }
  };
}

function dashboardHeader(tab) {
  return `<div class="dash-head between"><div><div class="kicker">Phúc Đức Math</div><h1>Giáo viên</h1></div>
    <button id="logout" class="secondary">Đăng xuất</button></div>
    <div class="actions tabs"><button id="stats-tab" class="${tab==='stats'?'primary':'secondary'}">Thống kê</button>
    <button id="import-tab" class="${tab==='import'?'primary':'secondary'}">Thêm đề</button></div>`;
}

function dashboardTabs() {
  at('#stats-tab').onclick = () => dashboard();
  at('#import-tab').onclick = editor;
  at('#logout').onclick = async () => {
    try { await api('/api/logout',{}); teacher=false; draftExam=null; await home(); }
    catch (err) { modalShow(`<p role="alert">${esc(err.message)}</p>`); }
  };
}

async function dashboard(selection='') {
  const ticket = ++view;
  clearInterval(timer);
  active = null;
  main.oninput = null;
  setPage(dashboardHeader('stats')+'<p class="loading">Đang tải kết quả…</p>','teacher');
  dashboardTabs();
  try {
    const [all,rows] = await Promise.all([api('/api/exams?scope=all'),api('/api/admin/attempts?exam='+encodeURIComponent(selection))]);
    if (ticket!==view) return;
    catalog = all;
    const selectOptions = all.map(exam=>`<option value="${esc(exam.id)}" ${selection===exam.id?'selected':''}>${esc(exam.title)}</option>`).join('');
    setPage(dashboardHeader('stats')+`<section class="panel">
      <h2>Kết quả bài làm</h2>
      <div class="toolbar"><label>Đề luyện tập<select id="exam-filter"><option value="">Tất cả đề</option>${selectOptions}</select></label>
      <label>Họ và tên<input id="name-filter" type="search" placeholder="Tìm học sinh"></label>
      <a class="secondary nav-button" href="/api/admin/export?exam=${esc(encodeURIComponent(selection))}">Tải CSV</a></div>
      <div id="stats"></div></section>`,'teacher');
    dashboardTabs();
    at('#exam-filter').onchange = e => dashboard(e.target.value);
    at('#name-filter').oninput = () => showStats(rows,all,selection);
    showStats(rows,all,selection);
  } catch(err) {
    if (ticket===view) {
      if (err.message.includes('đăng nhập')) { teacher=false; login(); }
      main.insertAdjacentHTML('beforeend',`<p class="notice error" role="alert">${esc(err.message)}</p>`);
    }
  }
}

function showStats(rows,all,selection) {
  const fold = s => s.toLocaleLowerCase('vi-VN').normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');
  const term = fold(at('#name-filter').value.trim());
  const matched = rows.filter(x=>fold(x.name).includes(term));
  const finalized = matched.filter(x=>x.essay!=null);
  const points = finalized.map(x=>x.auto+x.essay);
  const avg = points.length ? decimal(points.reduce((a,b)=>a+b,0)/points.length) : '—';
  const n = new Set(matched.map(x=>x.name.normalize('NFC').toLocaleLowerCase('vi-VN'))).size;
  const bins = [[0,2],[2,4],[4,6],[6,8],[8,10]].map(([a,b])=>[a,b,points.filter(x=>x>=a && (b===10?x<=b:x<b)).length]);
  const titles = Object.fromEntries(all.map(x=>[x.id,x.title]));
  const display = matched.map(x=>`<tr><td>${esc(x.name)}</td><td>${esc(titles[x.exam_id])}</td><td>${timestamp(x.created_at)}</td>
    <td>${decimal(x.auto)}/${x.auto_max}</td><td>${x.essay==null?'Chờ chấm':decimal(x.auto+x.essay)+'/10'}</td>
    <td><button class="secondary" data-attempt="${esc(x.id)}">Xem bài</button></td></tr>`).join('');
  at('#stats').innerHTML = `<div class="stats">
    <div class="stat"><b>${matched.length}</b>Lượt nộp</div><div class="stat"><b>${n}</b>Họ tên khác nhau</div>
    <div class="stat"><b>${avg}</b>Điểm TB đã chấm</div><div class="stat"><b>${matched.length-finalized.length}</b>Chờ chấm tự luận</div></div>
    ${points.length?`<div class="panel"><h3>Phân bố tổng điểm</h3><div class="chart">${bins.map(([a,b,m])=>
      `<div class="bar-line"><span>${a}–${b===10?'10':'&lt;'+b}</span><div class="bar-track"><div class="bar-value" style="width:${m/points.length*100}%"></div></div><b>${m}</b></div>`).join('')}</div></div>`:''}
    ${display?`<div class="table-wrap"><table><thead><tr><th>Họ và tên</th><th>Đề</th><th>Thời điểm nộp</th><th>Tự động</th><th>Tổng điểm</th><th>Bài làm</th></tr></thead><tbody>${display}</tbody></table></div>`:'<p class="notice">Chưa có bài làm phù hợp.</p>'}`;
  at('#stats').querySelectorAll('[data-attempt]').forEach(b=>b.onclick=()=>gradeAttempt(b.dataset.attempt,selection));
}

async function gradeAttempt(id,selection) {
  modalShow('<p>Đang tải bài làm…</p>',true);
  try {
    const result = await api('/api/results/'+encodeURIComponent(id));
    const exam = await api('/api/exams/'+encodeURIComponent(result.exam_id));
    const essays = questionList(exam).filter(x=>x.q.type==='essay' && !x.q.excluded);
    const cap = essays.length ? result.essay_max/essays.length : 0;
    const answers = questionList(exam).filter(x=>result.details[x.i]).map(({q,i,n})=>
      `<li>${typeNames[q.type]} · Câu ${n} — ${esc(keyText(q,result.answers[i]))} · Đáp án ${esc(keyText(q,result.details[i].key))}</li>`).join('');
    modalShow(`<h2>${esc(result.name)}</h2><p class="meta">${esc(exam.title)} · ${timestamp(result.created_at)}</p>
      <p>Điểm tự động ${decimal(result.auto)}/${result.auto_max}${result.essay==null?'':` · Điểm tự luận đã lưu ${decimal(result.essay)}/${result.essay_max}`}</p>
      <details class="review"><summary>Phiếu trả lời trắc nghiệm</summary><ul>${answers}</ul></details>
      ${essays.length?`<form id="grade-form">${essays.map(({q,i,n})=>`<article class="question">
        <h3>Tự luận · Câu ${n}</h3><div class="rich">${q.prompt}</div><p class="notice">${result.answers[i]?plain(result.answers[i]):'Bỏ trống'}</p>
        <label class="form-label">Điểm (tối đa ${decimal(cap)})<input name="point" required type="number" min="0" max="${cap}" step="any"></label>
        </article>`).join('')}<p class="status" id="grade-status" role="alert"></p>
        <button class="primary" type="submit">Lưu điểm tự luận</button></form>`:''}`,true);
    at('#grade-form')?.addEventListener('submit',async e=>{
      e.preventDefault();
      e.submitter.disabled = true;
      try {
        await api('/api/admin/grade',{id,scores:new FormData(e.target).getAll('point')});
        modal.close();
        dashboard(selection);
      } catch(err) {
        e.submitter.disabled = false;
        text('grade-status',err.message);
      }
    });
    typeset(modalContent);
  } catch(err) { modalShow(`<p class="notice error">${esc(err.message)}</p>`); }
}

function editCard(q,i) {
  const options = q.type==='mcq'||q.type==='tf';
  const keyForm = q.type==='mcq' ? `<label>Đáp án<select data-key><option value="">Chọn đáp án</option>${Array.from(letters,(c,j)=>`<option value="${j}" ${q.key===j?'selected':''}>${c}</option>`).join('')}</select></label>`
    : q.type==='short'?`<label>Đáp án số<input data-key value="${esc(q.key)}" inputmode="decimal"></label>`:'';
  return `<details class="edit-card" data-card="${i}"><summary>Câu ${i+1} · ${typeNames[q.type]}</summary>
    <div class="form-grid"><label>Loại câu<select data-type>${order.map(t=>`<option value="${t}" ${q.type===t?'selected':''}>${typeNames[t]}</option>`).join('')}</select></label>
    ${keyForm}</div>
    <label class="form-label" id="prompt-${i}">Nội dung câu</label><div class="editable rich" role="textbox" aria-labelledby="prompt-${i}" aria-multiline="true" contenteditable="true" data-prompt>${q.prompt}</div>
    ${options?Array.from({length:4},(_,j)=>`<div class="form-grid"><div>
      <label class="form-label" id="option-${i}-${j}">${q.type==='mcq'?'Phương án '+letters[j]:'Mệnh đề '+flags[j]}</label>
      <div class="editable rich" role="textbox" aria-labelledby="option-${i}-${j}" contenteditable="true" data-option="${j}">${q.options[j]||''}</div></div>
      ${q.type==='tf'?`<label class="form-label">Đáp án ${flags[j]}<select data-tf="${j}"><option value="">Chưa chọn</option>
          <option value="true" ${q.key?.[j]===true?'selected':''}>Đúng</option><option value="false" ${q.key?.[j]===false?'selected':''}>Sai</option></select></label>`:''}
      </div>`).join(''):''}
    <div class="actions">
      <label class="form-label"><input type="checkbox" data-excluded ${q.excluded?'checked':''}> Luyện thêm, không tính điểm</label>
      <label class="form-label">Chèn ảnh vào nội dung <input type="file" accept="image/png,image/jpeg,image/webp" data-image></label>
      <button class="secondary" data-remove="${i}">Xóa câu</button></div></details>`;
}

function syncEditor() {
  if (!draftExam || !at('#draft-title')) return;
  draftExam.title = at('#draft-title').value;
  draftExam.minutes = Number(at('#draft-minutes').value);
  main.querySelectorAll('[data-card]').forEach(card=>{
    const q = draftExam.questions[Number(card.dataset.card)];
    q.prompt = card.querySelector('[data-prompt]').innerHTML;
    q.options = Array.from(card.querySelectorAll('[data-option]'),x=>x.innerHTML);
    q.excluded = card.querySelector('[data-excluded]').checked;
    if (q.type==='mcq'||q.type==='short') {
      const choice = card.querySelector('[data-key]').value;
      q.key = choice==='' ? null : q.type==='mcq'?Number(choice):choice;
    }
    if (q.type==='tf') q.key = Array.from(card.querySelectorAll('[data-tf]'),x=>x.value===''?null:x.value==='true');
  });
}

function bindEditorCards() {
  main.querySelectorAll('[data-card]').forEach(card=>{
    const i = Number(card.dataset.card);
    card.querySelector('[data-type]').onchange = e=>{
      syncEditor();
      const q = draftExam.questions[i];
      q.type = e.target.value;
      q.key = null;
      card.outerHTML = editCard(q,i).replace('<details ','<details open ');
      bindEditorCards();
    };
    card.querySelector('[data-image]').onchange = e=>{
      const file = e.target.files[0];
      if (!file || !['image/png','image/jpeg','image/webp'].includes(file.type)) return;
      if (file.size>1_800_000) return text('edit-status','Ảnh cần dưới 1,8 MB.');
      const reader = new FileReader();
      reader.onload = () => {
        const image = new Image();
        image.className = 'diagram';
        image.src = reader.result;
        image.alt = 'Hình minh họa';
        card.querySelector('[data-prompt]').append(image);
      };
      reader.readAsDataURL(file);
    };
    card.onpaste = e=>{
      if (!e.target.isContentEditable) return;
      e.preventDefault();
      const selection = window.getSelection();
      if (!selection.rangeCount) return;
      const range = selection.getRangeAt(0);
      const pasted = document.createTextNode(e.clipboardData.getData('text/plain'));
      range.deleteContents();
      range.insertNode(pasted);
      range.setStartAfter(pasted);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    };
    card.querySelector('[data-remove]').onclick = ()=>{
      syncEditor();
      draftExam.questions.splice(i,1);
      displayDraft();
    };
  });
}

function editor() {
  ++view;
  main.oninput = null;
  setPage(dashboardHeader('import')+`<section class="panel"><h2>Nhập đề luyện tập</h2>
    <p class="muted">Chọn Word (.doc, .docx), TeX (.tex) hoặc PDF. Kiểm tra câu hỏi và đáp án trong bản nháp rồi đăng đề.</p>
    <form id="upload-form" class="actions"><input type="file" id="upload" accept=".doc,.docx,.tex,.pdf" required>
    <button type="submit" class="primary">Tạo bản nháp từ tệp</button>
    <button type="button" id="blank" class="secondary">Tạo đề trống</button></form>
    <p id="upload-status" class="status" role="status"></p></section><div id="draft"></div>`,'teacher');
  dashboardTabs();
  at('#upload-form').onsubmit = async e=>{
    e.preventDefault();
    const file = at('#upload').files[0];
    if (!file) return;
    if (file.size>9_000_000) return text('upload-status','Tệp cần dưới 9 MB.');
    e.submitter.disabled = true;
    text('upload-status','Đang chuyển nội dung đề…');
    try {
      draftExam = await api('/api/admin/import?file='+encodeURIComponent(file.name),undefined,file);
      text('upload-status','');
      displayDraft();
    } catch(err) { text('upload-status',err.message); }
    finally { e.submitter.disabled=false; }
  };
  at('#blank').onclick = ()=>{
    draftExam={title:'',minutes:90,origin:'',questions:[],warnings:[],pages:[]};
    displayDraft();
  };
  if (draftExam) displayDraft();
}

function displayDraft() {
  const d = draftExam;
  at('#draft').innerHTML = `<section class="panel"><h2>Biên tập đề</h2>
    <div class="form-grid"><label>Tên đề<input id="draft-title" maxlength="100" value="${esc(d.title)}"></label>
      <label>Thời gian (phút)<input id="draft-minutes" type="number" min="1" max="240" value="${d.minutes}"></label></div>
    ${d.warnings?.length?`<ul class="notice">${d.warnings.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:''}
    ${d.pages?.length?'<button class="secondary" id="pdf-source">Xem trang PDF gốc</button>':''}
    <div id="edit-cards">${d.questions.map(editCard).join('')}</div>
    <div class="editor-actions"><p id="edit-status" class="status" role="alert"></p>
      <div class="actions"><button id="add-q" class="secondary">Thêm câu</button>
      <button id="publish" class="primary">Đăng đề</button></div></div></section>`;
  bindEditorCards();
  at('#pdf-source')?.addEventListener('click',()=>modalShow(`<h2>Trang PDF gốc</h2>${d.pages.map((p,i)=>
    `<details class="source-page rich" ${i===0?'open':''}><summary>Trang ${i+1}</summary>${p}</details>`).join('')}`,true));
  at('#add-q').onclick = ()=>{
    syncEditor();
    d.questions.push({type:'mcq',prompt:'',options:[],key:null,excluded:false});
    displayDraft();
    const added = at('[data-card="'+(d.questions.length-1)+'"]');
    added.open = true;
    added.querySelector('[data-prompt]').focus();
  };
  at('#publish').onclick = async e=>{
    syncEditor();
    const button = e.currentTarget;
    button.disabled = true;
    try {
      const newExam = await api('/api/admin/publish',{title:d.title,minutes:d.minutes,origin:d.origin,questions:d.questions});
      draftExam = null;
      await dashboard();
      modalShow(`<h2>Đã đăng ${esc(newExam.title)}</h2><p>Liên kết để gửi học sinh</p>
        <input aria-label="Liên kết đề" readonly value="${esc(shareURL(newExam.id))}">
        <button class="primary" id="copy-new">Sao chép liên kết</button>`);
      at('#copy-new').onclick = ()=>copyURL(newExam.id);
    } catch(err) {
      button.disabled = false;
      text('edit-status',err.message);
    }
  };
}

at('#home').onclick = e => { e.preventDefault(); home(); };
at('#student').onclick = () => home();
at('#teacher').onclick = async () => {
  if (offline) {
    modalShow('<h2>Chế độ giáo viên</h2><p>Nhập đề, chấm tự luận và tổng hợp bài làm cần chạy bản máy chủ.</p>');
    return;
  }
  try {
    teacher = (await api('/api/session')).teacher;
    if (teacher) dashboard();
    else login();
  } catch(err) { modalShow(`<p class="notice error">${esc(err.message)}</p>`); }
};
home(false);
