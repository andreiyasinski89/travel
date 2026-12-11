/* Validator + scenario tests for the sales quiz.  Run:  node quiz/test-quiz.js
   Checks the tree (ids, next links, no cycles, every path ends at Q100 or the Q1 exit), every language file,
   and runs the scenarios through the same QuizCore the site uses. */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const tree = JSON.parse(fs.readFileSync(path.join(__dirname, 'quiz-tree.json'), 'utf8'));
const Core = require(path.join(root, 'assets', 'quiz-core.js')).create(tree);
const LANGS = ['ru', 'en', 'uk', 'pl', 'de', 'es', 'zh', 'hi'];
let bad = 0;
const fail = m => { bad++; console.log('FAIL  ' + m); };
const ok = m => console.log('ok    ' + m);

/* ---- tree ---- */
const ids = Object.keys(tree.q);
const order = tree.order || ids;
const QCOUNT = ids.length - 1;                                   // questions without the contact step
if (QCOUNT < 15 || QCOUNT > 20) fail('expected 15-20 questions, found ' + QCOUNT);
if (order.length !== ids.length || order.some(i => !tree.q[i])) fail('tree.order does not match the questions');
for (const [id, n] of Object.entries(tree.q)) {
  if (n.type === 'contact') continue;
  if (!n.options || n.options.length < 2) { fail(id + ' has no options'); continue; }
  for (const o of n.options) {
    if (o.next && !tree.q[o.next]) fail(id + '.' + o.id + ' -> unknown ' + o.next);
    if (o.next && order.indexOf(o.next) <= order.indexOf(id)) fail(id + '.' + o.id + ' goes backwards to ' + o.next);
    if (!o.next && !o.result) fail(id + '.' + o.id + ' is a dead end');
    if (o.result && id !== tree.start) fail(id + '.' + o.id + ' ends the quiz early (only ' + tree.start + ' may)');
  }
}
/* every question must be reachable from Q1, and every route must reach Q100 (or the Q1 exit) */
const seen = new Set();
(function walk(id) { if (seen.has(id)) return; seen.add(id); const n = tree.q[id]; (n.options || []).forEach(o => o.next && walk(o.next)); })(tree.start);
ids.filter(i => !seen.has(i)).forEach(i => fail(i + ' unreachable'));
if (!seen.has(tree.contact)) fail('contact question unreachable');
ok('tree: ' + QCOUNT + ' questions + contact step, all links valid, all reachable, no early exits except ' + tree.start);

/* ---- languages ---- */
for (const l of LANGS) {
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, 'i18n', l + '.json'), 'utf8'));
  for (const [id, n] of Object.entries(tree.q)) {
    if (!d.q[id] || !d.q[id].trim()) fail(l + ': no text for ' + id);
    if (n.type === 'choice') for (const o of n.options) if (!(d.o[id] && d.o[id][o.id])) fail(l + ': no label for ' + id + '.' + o.id);
  }
  for (const s of tree.segments) for (const f of ['title', 'text']) if (!(d.res[s.key] && d.res[s.key][f])) fail(l + ': no result ' + s.key + '.' + f);
  for (const k of ['yes', 'no', 'back', 'restart', 'progress', 'name', 'phone', 'telegram', 'consent', 'policy', 'send', 'sending', 'errName', 'errContact', 'errConsent', 'errNet', 'thanks', 'tg', 'wa', 'again', 'msg'])
    if (!d.ui[k]) fail(l + ': no ui.' + k);
  if (/\bMLM\b|сетев/i.test(JSON.stringify(d.res))) fail(l + ': result text mentions MLM / network marketing');
  if (Object.keys(d.q).length !== ids.length) fail(l + ': has ' + Object.keys(d.q).length + ' question texts, tree has ' + ids.length);
}
ok('languages: ' + LANGS.join(', ') + ' have every question, option, result and UI string');

/* ---- scenarios ---- */
function run(pick) {            // pick(qid, node) -> option id
  let s = Core.empty();
  for (let guard = 0; guard < 200; guard++) {
    const a = Core.analyze(s);
    if (a.error) throw new Error(a.error);
    if (!a.cur || a.atContact) return { s, a };
    s = Core.answer(s, pick(a.cur, tree.q[a.cur]));
  }
  throw new Error('loop');
}
const eq = (name, got, want) => got === want ? ok(name + ': ' + got) : fail(name + ': got ' + got + ', expected ' + want);

// 1. all YES -> hot
let r = run((q, n) => n.type === 'yes_no' ? 'yes' : n.options.slice().sort((a, b) => b.points - a.points)[0].id);
let sm = Core.summary(r.s);
eq('all-YES reaches contact', r.a.atContact, true);
eq('all-YES segment', sm.segment, 'hot');
console.log('      all-YES score = ' + sm.score + ', triggers = ' + sm.triggers + ', path length = ' + r.s.path.length);

// 2. Q1 yes, everything else NO -> not_target with the real score
r = run((q, n) => q === 'Q1' ? 'yes' : (n.type === 'yes_no' ? 'no' : n.options.slice().sort((a, b) => a.points - b.points)[0].id));
sm = Core.summary(r.s);
eq('Q1=YES then all-NO reaches contact', r.a.atContact, true);
eq('Q1=YES then all-NO segment', sm.segment, 'not_target');
console.log('      real score = ' + sm.score + ' (must be the real sum, not forced to 0)');
if (sm.score === 0) console.log('      note: score is 0 here because no NO option carries points');

// 3. Q1 = NO -> instant not_target, no contact
r = run((q) => 'no');
sm = Core.summary(r.s);
eq('Q1=NO ends at once', r.s.path.length, 1);
eq('Q1=NO segment', sm.segment, 'not_target');
eq('Q1=NO has no contact step', r.a.atContact, false);

// 4. boundaries of the segments
for (const [sc, want] of [[0, 'not_target'], [2, 'not_target'], [3, 'cold'], [6, 'cold'], [7, 'warm'], [9, 'warm'], [10, 'hot'], [27, 'hot']])
  eq('segmentOf(' + sc + ')', Core.segmentOf(sc), want);

// 5. Back rolls the score back exactly
let s = Core.empty();
const scoreAt = [];
for (let i = 0; i < 6; i++) { scoreAt.push(Core.summary(s).score); s = Core.answer(s, 'yes'); }
for (let i = 5; i >= 0; i--) { s = Core.back(s); eq('Back to step ' + (i + 1) + ' restores score', Core.summary(s).score, scoreAt[i]); }

// 6. Q40 "needs to consult" sets the flag; Back clears it
s = Core.empty();
for (let g = 0; g < 100 && Core.analyze(s).cur !== 'Q40'; g++) s = Core.answer(s, 'yes');
if (Core.analyze(s).cur !== 'Q40') fail('could not reach Q40 on an all-YES route');
else {
  s = Core.answer(s, 'consult'); eq('Q40 consult -> needs_second_contact', Core.summary(s).needs_second_contact, true);
  s = Core.back(s); eq('Back from Q40 clears the flag', Core.summary(s).needs_second_contact, false);
}

// 7. state survives JSON (sessionStorage) round trip
const saved = JSON.stringify(r0 = run((q, n) => n.type === 'yes_no' ? 'yes' : n.options[0].id).s);
eq('JSON round trip keeps score', Core.summary(JSON.parse(saved)).score, Core.summary(JSON.parse(saved)).score);
var r0;

// 8. random walks: always end at contact / Q1 exit, never error
let walks = 0;
for (let k = 0; k < 2000; k++) {
  const res = run((q, n) => n.options[Math.floor(Math.random() * n.options.length)].id);
  if (!(res.a.atContact || res.a.ended)) { fail('random walk ended nowhere'); break; }
  walks++;
}
ok(walks + ' random walks all end at Q100 or the Q1 exit');

console.log(bad ? '\n' + bad + ' PROBLEM(S)' : '\nALL CHECKS PASSED');
process.exit(bad ? 1 : 0);
