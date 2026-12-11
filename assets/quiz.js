/* Sales quiz (18 short questions + contact step, mostly yes/no) - one shared file for all 8 language versions of quiz.html.
   Structure and scoring: quiz/quiz-tree.json (language independent) + assets/quiz-core.js (logic, also used by quiz/test-quiz.js).
   Texts: quiz/i18n/<lang>.json.  State (the list of answers) lives in sessionStorage, so a refresh or a language switch continues where the visitor stopped.
   GA4 events (through window.clubTrack): quiz_start, quiz_step, quiz_complete, quiz_lead_form, quiz_lead_telegram, quiz_lead_whatsapp. */
(function () {
  'use strict';
  var root = document.getElementById('quiz');
  if (!root || !window.QuizCore) return;

  var SELF = document.currentScript && document.currentScript.src;
  var BASE = SELF ? new URL('../quiz/', SELF).href : 'quiz/';

  var TG_USER = 'ayasinski';          // https://t.me/ayasinski
  var WA_NUMBER = '48731135317';      // +48 731 135 317
  // Google Apps Script web app that appends the lead to a Google Sheet / e-mail
  var LEAD_URL = 'https://script.google.com/macros/s/AKfycbzOHnNYF11QajbuW1K91f7YRMzxkn09bLJ7j450FTnG4tXCXwzK1l5VVrp1GhqwJ-8gdQ/exec';
  // Free guide for the "cold" result. Empty = no guide yet, the cold result shows the Telegram / WhatsApp buttons instead.
  var GUIDE_URL = '';
  var HOT_MARK = '🔥 ГОРЯЧИЙ — звонить в течение часа';   // first line of the Telegram / WhatsApp message for hot leads (read by the manager)
  var STORE = 'clubQuiz';

  var LANGS = ['ru', 'en', 'uk', 'pl', 'de', 'es', 'zh', 'hi'];
  var LANG = (document.documentElement.lang || 'ru').toLowerCase().slice(0, 2);
  if (LANGS.indexOf(LANG) < 0) LANG = 'ru';
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  var intro = document.getElementById('quizIntro'), stage = document.getElementById('quizStage');
  var core = null, D = null, RU = null;       // QuizCore instance, texts of this language, Russian texts (for the lead)
  var state = { path: [] }, sent = false, busy = false, sending = false;

  function track(name, params) { if (typeof window.clubTrack === 'function') window.clubTrack(name, params || {}); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function qn(id) { return parseInt(String(id).slice(1), 10); }

  /* ---------- storage ---------- */
  function save() { try { sessionStorage.setItem(STORE, JSON.stringify({ path: state.path, sent: sent })); } catch (e) {} }
  function load() {
    try {
      var v = JSON.parse(sessionStorage.getItem(STORE) || 'null');
      if (v && Array.isArray(v.path)) { state = { path: v.path.filter(function (p) { return p && p.q && p.o; }) }; sent = !!v.sent; }
    } catch (e) {}
    // a damaged or outdated path is dropped as a whole
    if (core && core.analyze(state).error) { state = { path: [] }; sent = false; }
  }
  function clearStore() { try { sessionStorage.removeItem(STORE); } catch (e) {} }

  /* ---------- UI pieces ---------- */
  stage.style.scrollMarginTop = '7.5rem';     // keep the card below the fixed header
  function show() { stage.hidden = false; stage.classList.remove('quiz-in'); void stage.offsetWidth; stage.classList.add('quiz-in'); }
  function focusHeading() { var h = stage.querySelector('[data-focus]'); if (h) h.focus({ preventScroll: true }); }
  function keepInView() {
    var r = stage.getBoundingClientRect();
    if (r.top < 70 || r.top > window.innerHeight * 0.55) stage.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  function progressHtml(pct) {
    var plane = (window.__ART && window.__ART.plane) || '';
    return '<div class="flex items-center justify-between text-sm font-semibold text-pale"><span class="sr-only" id="quizLabel">' + esc(D.ui.progress) + '</span>' +
        '<span aria-hidden="true"></span><span class="text-gold">' + pct + '%</span></div>' +
      '<div class="relative mt-3 h-3 rounded-full bg-pale/20" role="progressbar" aria-labelledby="quizLabel" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '">' +
        '<div class="h-3 rounded-full bg-gradient-to-r from-emerald to-gold" style="width:' + pct + '%;transition:width .45s ease"></div>' +
        '<div class="absolute -top-2 h-6 w-11" style="left:calc(' + pct + '% - 1.375rem);transition:left .45s ease" aria-hidden="true">' + plane + '</div>' +
      '</div>';
  }
  var CARD = 'rounded-3xl bg-ocean p-5 text-pale shadow-soft ring-1 ring-pale/20 sm:p-8';
  var BTN = 'quiz-opt flex min-h-[56px] w-full items-center justify-center gap-3 rounded-2xl bg-deep px-4 py-3.5 text-center font-semibold text-pale ring-1 ring-pale/20 transition hover:bg-gold hover:text-ocean hover:ring-gold focus-visible:bg-gold focus-visible:text-ocean';
  function backHtml() {
    return '<div class="mt-5 min-h-[44px]">' + (state.path.length ? '<button type="button" id="quizBack" class="min-h-[44px] rounded-full border-2 border-pale/50 px-5 py-2 text-sm font-semibold text-pale transition hover:border-gold hover:text-gold">← ' + esc(D.ui.back) + '</button>' : '') + '</div>';
  }

  /* ---------- render ---------- */
  function render(scroll) {
    var a = core.analyze(state);
    if (a.ended) { renderResult(a); }
    else if (a.atContact) { sent ? renderResult(a) : renderContact(); }
    else renderQuestion(a);
    show(); focusHeading();
    if (scroll) keepInView();
  }

  function renderQuestion(a) {
    var id = a.cur, n = core.node(id), text = D.q[id], opts = '';
    if (n.type === 'yes_no') {
      opts = '<div class="grid grid-cols-2 gap-3">' +
        '<button type="button" data-opt="yes" class="' + BTN + '">' + esc(D.ui.yes) + '</button>' +
        '<button type="button" data-opt="no" class="' + BTN + '">' + esc(D.ui.no) + '</button></div>';
    } else {
      opts = '<div class="grid gap-3">' + n.options.map(function (o) {
        return '<button type="button" data-opt="' + esc(o.id) + '" class="' + BTN + '">' + esc((D.o[id] || {})[o.id] || o.id) + '</button>';
      }).join('') + '</div>';
    }
    stage.innerHTML = '<div class="' + CARD + '">' + progressHtml(core.progress(state)) +
      '<h2 data-focus tabindex="-1" class="mt-6 font-display text-xl font-semibold leading-snug text-gold outline-none sm:text-2xl">' + esc(text) + '</h2>' +
      '<div class="mt-6" role="group" aria-label="' + esc(text) + '">' + opts + '</div>' + backHtml() + '</div>';
  }

  var FIELD = 'mt-1 block min-h-[48px] w-full rounded-xl bg-deep px-4 py-3 font-normal text-pale ring-1 ring-pale/30 transition placeholder:text-pale/60 focus:outline-none focus:ring-2 focus:ring-gold';
  function renderContact() {
    var u = D.ui;
    stage.innerHTML = '<div class="' + CARD + '">' + progressHtml(core.progress(state)) +
      '<h2 data-focus tabindex="-1" class="mt-6 font-display text-xl font-semibold leading-snug text-gold outline-none sm:text-2xl">' + esc(D.q.Q100) + '</h2>' +
      '<form id="quizForm" novalidate class="mt-5 text-left">' +
        '<div class="grid gap-3">' +
          '<label class="block text-sm font-semibold">' + esc(u.name) + ' <span aria-hidden="true">*</span><input type="text" name="name" required maxlength="80" autocomplete="given-name" class="' + FIELD + '"></label>' +
          '<label class="block text-sm font-semibold">' + esc(u.phone) + '<input type="tel" name="phone" maxlength="40" autocomplete="tel" inputmode="tel" class="' + FIELD + '"></label>' +
          '<label class="block text-sm font-semibold">' + esc(u.telegram) + '<input type="text" name="telegram" maxlength="60" autocomplete="off" placeholder="@" class="' + FIELD + '"></label>' +
        '</div>' +
        '<p class="mt-2 text-sm text-pale/80">' + esc(u.contactNote) + '</p>' +
        // honeypot: invisible for people, bots fill it in
        '<div style="position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden" aria-hidden="true"><label>Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>' +
        '<label class="mt-4 flex cursor-pointer items-start gap-3 text-sm"><input type="checkbox" name="consent" class="mt-0.5 h-6 w-6 shrink-0"><span>' + esc(u.consent) +
          ' (<a class="underline underline-offset-2 hover:text-gold" href="privacy.html" target="_blank" rel="noopener">' + esc(u.policy) + '</a>)</span></label>' +
        '<p id="quizFormErr" role="alert" hidden class="mt-3 rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-ocean"></p>' +
        '<button type="submit" class="mt-4 inline-flex min-h-[52px] w-full items-center justify-center rounded-full bg-gold px-6 py-3 font-semibold text-ocean shadow-gold transition hover:-translate-y-0.5 hover:bg-gold-dark disabled:cursor-not-allowed disabled:opacity-60">' + esc(u.send) + '</button>' +
      '</form>' + backHtml() + '</div>';
  }

  var ICON_TG = '<svg viewBox="0 0 24 24" class="h-5 w-5 shrink-0" aria-hidden="true"><path d="M21.5 3.5 2.8 10.7c-.9.4-.9 1.1-.2 1.3l4.8 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.5l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.8c.3-1.2-.5-1.8-1.5-1.5Z" fill="currentColor"/></svg>';
  var ICON_WA = '<svg viewBox="0 0 24 24" class="h-5 w-5 shrink-0" aria-hidden="true"><path d="M3 21l1.6-4.8A9 9 0 1 1 8 19.5Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.5-2-1-1 .8c-1-.4-2-1.4-2.4-2.4l.8-1-1-2Z" fill="currentColor"/></svg>';
  var EMOJI = { hot: '🔥', warm: '🌤', cold: '🧭', not_target: '🙂' };

  function messageText(sm) {
    var t = D.ui.msg.replace('{score}', sm.score);
    return sm.segment === 'hot' ? HOT_MARK + '\n' + t : t;
  }

  function renderResult(a) {
    var sm = core.summary(state), seg = sm.segment, r = D.res[seg], u = D.ui;
    var noContact = !!a.ended;                       // Q1 = NO: nobody to write to
    var text = messageText(sm);
    var tg = 'https://t.me/' + TG_USER + '?text=' + encodeURIComponent(text);
    var wa = 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(text);
    var btn = 'inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-full px-6 py-3 font-semibold text-ocean shadow-gold transition hover:-translate-y-0.5';
    var actions = '';
    if (seg === 'hot' || seg === 'warm' || (seg === 'cold' && !GUIDE_URL)) {
      actions = '<div class="mt-6 flex flex-col gap-3 sm:flex-row">' +
        '<a data-lead="telegram" href="' + tg + '" target="_blank" rel="noopener noreferrer" class="' + btn + ' bg-gold hover:bg-gold-dark">' + ICON_TG + esc(u.tg) + '</a>' +
        '<a data-lead="whatsapp" href="' + wa + '" target="_blank" rel="noopener noreferrer" class="' + btn + ' bg-emerald">' + ICON_WA + esc(u.wa) + '</a></div>';
    } else if (seg === 'cold') {
      actions = '<div class="mt-6 flex"><a data-lead="guide" href="' + esc(GUIDE_URL) + '" class="' + btn + ' bg-gold hover:bg-gold-dark">' + esc(u.guide) + '</a></div>';
    }
    stage.innerHTML = '<div class="' + CARD + '">' + progressHtml(100) +
      '<div class="mt-7 text-center">' +
        '<div class="mx-auto grid h-20 w-20 place-items-center rounded-full bg-gold text-4xl shadow-gold" aria-hidden="true">' + EMOJI[seg] + '</div>' +
        (noContact ? '' : '<p role="status" class="mt-4 text-sm font-semibold text-emerald">' + esc(u.thanks) + '</p>') +
        '<h2 data-focus tabindex="-1" class="mt-4 font-display text-2xl font-bold text-gold outline-none sm:text-3xl">' + esc(r.title) + '</h2>' +
        '<p class="mx-auto mt-4 max-w-xl text-base leading-relaxed sm:text-lg">' + esc(r.text) + '</p>' +
      '</div>' + actions +
      '<p class="mt-5 text-center text-sm"><button type="button" id="quizAgain" class="min-h-[44px] px-4 py-2 underline underline-offset-4 transition hover:text-gold">' + esc(u.again) + '</button></p></div>';
    stage.dataset.result = seg;
    if (!stage.dataset.tracked) { stage.dataset.tracked = '1'; track('quiz_complete', { result_type: seg, score: sm.score }); }
    keepInView();
  }

  /* ---------- answers ---------- */
  function pick(o) {
    if (busy) return;
    busy = true;
    var a = core.analyze(state);
    track('quiz_step', { step: qn(a.cur), answer: o });
    var btn = stage.querySelector('[data-opt="' + o + '"]');
    if (btn) btn.className = btn.className.replace('bg-deep text-pale ring-pale/20', 'bg-gold text-ocean ring-gold');
    setTimeout(function () {
      busy = false;
      state = core.answer(state, o); save();
      render(true);
    }, reduce ? 0 : 200);
  }
  function goBack() {
    if (busy || !state.path.length) return;
    state = core.back(state); sent = false; save();
    delete stage.dataset.tracked;
    render(true);
  }

  /* ---------- lead ---------- */
  function formError(msg, input) { var e = document.getElementById('quizFormErr'); e.textContent = msg; e.hidden = false; if (input) input.focus(); }
  function ruLabel(q, o) { return o ? ((RU.o[q] || {})[o] || o) : ''; }
  function country() { try { var c = sessionStorage.getItem('clubGeo'); return c && c !== '-' ? c : ''; } catch (e) { return ''; } }

  function submitLead(form) {
    if (sending) return;
    var name = form.name.value.trim().slice(0, 80), phone = form.phone.value.trim().slice(0, 40), tgn = form.telegram.value.trim().slice(0, 60);
    var hp = form.website.value, u = D.ui;
    document.getElementById('quizFormErr').hidden = true;
    if (!name) { formError(u.errName, form.name); return; }
    if (phone.replace(/\D/g, '').length < 5 && tgn.replace(/^@/, '').length < 3) { formError(u.errContact, form.phone); return; }
    if (!form.consent.checked) { formError(u.errConsent, form.consent); return; }
    if (phone.replace(/\D/g, '').length < 5) phone = '';
    if (tgn.replace(/^@/, '').length < 3) tgn = '';

    var btn = form.querySelector('button[type=submit]');
    var finish = function (real) {
      sent = true; save();
      if (real) track('quiz_lead_form', { result_type: core.summary(state).segment });     // no name or contact goes to analytics
      render(true);
    };
    sending = true; btn.disabled = true; btn.textContent = u.sending;
    if (hp) { sending = false; finish(false); return; }                                     // bot: pretend it worked, send nothing

    var sm = core.summary(state), segRu = (RU.seg || {})[sm.segment] || sm.segment, contact = [phone, tgn].filter(Boolean).join(' / ');
    var info = sm.info, ans = sm.answers;
    var yn = function (b) { return b ? 'да' : 'нет'; };
    var interest = ans.Q50 ? ruLabel('Q50', ans.Q50) : '';
    var body = new URLSearchParams();
    body.append('name', name); body.append('contact', contact); body.append('phone', phone); body.append('telegram', tgn);
    body.append('website', hp); body.append('lang', LANG); body.append('country', country());
    body.append('datetime', new Date().toISOString());
    body.append('score', sm.score); body.append('segment', segRu); body.append('segment_key', sm.segment);
    body.append('type', segRu); body.append('triggers', sm.triggers); body.append('needs_second_contact', yn(sm.needs_second_contact));
    body.append('contact_channel', ruLabel('Q46', info.Q46)); body.append('learning_format', ruLabel('Q75', info.Q75));
    body.append('schedule', ruLabel('Q76', info.Q76)); body.append('doubt', ruLabel('Q87', info.Q87));
    body.append('interest', interest); body.append('path', sm.path); body.append('source', 'quiz-100');

    // A copy goes to MLM CRM (nothing happens while its key in site.js is empty).
    if (typeof window.clubToCrm === 'function') {
      var crm = { name: name, contact: contact, consent: 'yes', form: 'Квиз',
        message: 'Квиз: ' + segRu + ', ' + sm.score + ' б., триггеров ДА: ' + sm.triggers + (sm.needs_second_contact ? ', нужно посоветоваться (второй контакт)' : ''),
        'Сегмент': segRu, 'Баллы': sm.score, 'Триггеры (ДА)': sm.triggers, 'Нужен второй контакт': yn(sm.needs_second_contact),
        'Телефон': phone, 'Telegram': tgn, 'Страна': country(), 'Удобный канал связи': ruLabel('Q46', info.Q46),
        'Формат обучения': ruLabel('Q75', info.Q75), 'График': ruLabel('Q76', info.Q76), 'Сомнение': ruLabel('Q87', info.Q87),
        'Интерес (Q50)': interest, 'Путь': sm.path };
      window.clubToCrm(crm);
    }
    fetch(LEAD_URL, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() })
      .then(function () { sending = false; finish(true); })
      .catch(function () { sending = false; btn.disabled = false; btn.textContent = u.send; formError(u.errNet); });
  }

  /* ---------- start / restart ---------- */
  function begin(restart) {
    state = { path: [] }; sent = false; busy = false; sending = false;
    delete stage.dataset.result; delete stage.dataset.tracked;
    save();
    intro.hidden = true;
    track('quiz_start', restart ? { restart: 1 } : {});
    render(true);
  }

  stage.addEventListener('submit', function (e) { if (e.target.id !== 'quizForm') return; e.preventDefault(); submitLead(e.target); });
  stage.addEventListener('click', function (e) {
    var o = e.target.closest('[data-opt]');
    if (o) { pick(o.getAttribute('data-opt')); return; }
    if (e.target.closest('#quizBack')) { goBack(); return; }
    if (e.target.closest('#quizAgain')) { begin(true); return; }
    var lead = e.target.closest('[data-lead]');
    if (lead) track('quiz_lead_' + lead.getAttribute('data-lead'), { result_type: stage.dataset.result || '' });
  });

  /* ---------- load data, then wire the start button / resume ---------- */
  function getJson(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error(url); return r.json(); }); }
  var startBtn = document.getElementById('quizStart');
  var ready = Promise.all([getJson(BASE + 'quiz-tree.json'), getJson(BASE + 'i18n/' + LANG + '.json'), LANG === 'ru' ? null : getJson(BASE + 'i18n/ru.json')])
    .then(function (r) { core = window.QuizCore.create(r[0]); D = r[1]; RU = r[2] || r[1]; });

  ready.then(function () {
    load();
    if (state.path.length || sent) { intro.hidden = true; render(false); }   // resume after refresh / language switch
  }).catch(function () {
    if (startBtn) startBtn.disabled = true;
    var p = document.createElement('p'); p.className = 'mt-6 text-ink';
    p.innerHTML = 'Telegram: <a class="font-semibold underline" href="https://t.me/' + TG_USER + '">@' + TG_USER + '</a>';
    if (intro) intro.appendChild(p);
  });

  if (startBtn) startBtn.addEventListener('click', function () { ready.then(function () { begin(false); }); });
})();
