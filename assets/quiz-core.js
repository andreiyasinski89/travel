/* Quiz logic with no DOM: walks the language-independent tree (quiz/quiz-tree.json).
   Works in the browser (window.QuizCore) and in Node (module.exports) so the validator and the scenario tests use the very same code.
   State is a plain object that can be saved to sessionStorage:
     { path: [ { q: 'Q3', o: 'yes' }, ... ] }   // every answer given so far, in order (this is also the Back history)
   Score, flags and the current question are always recomputed from the path, so Back is an exact rollback. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QuizCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function create(tree) {
    function node(id) { return tree.q[id]; }
    function option(q, o) { var n = node(q); if (!n || !n.options) return null; for (var i = 0; i < n.options.length; i++) if (n.options[i].id === o) return n.options[i]; return null; }
    function num(id) { return parseInt(String(id).slice(1), 10); }

    function empty() { return { path: [] }; }

    /* Walks the path; returns everything derived from it. */
    function analyze(state) {
      var cur = tree.start, score = 0, triggers = 0, flags = {}, info = {}, answers = {}, ended = null;
      var path = state.path || [];
      for (var i = 0; i < path.length; i++) {
        var p = path[i], n = node(p.q), o = option(p.q, p.o);
        if (!n || !o || p.q !== cur) return { error: 'bad path at step ' + i, cur: cur };
        score += o.points || 0;
        if (n.trigger && o.id === 'yes') triggers++;
        (o.flags || []).forEach(function (f) { flags[f] = true; });
        if (n.info) info[p.q] = p.o;
        answers[p.q] = p.o;
        if (o.result) { ended = o.result; cur = null; break; }
        cur = o.next;
      }
      var atContact = cur === tree.contact;
      return { cur: cur, score: score, triggers: triggers, flags: flags, info: info, answers: answers, ended: ended, atContact: atContact };
    }

    function segmentOf(score) {
      for (var i = 0; i < tree.segments.length; i++) if (score >= tree.segments[i].min) return tree.segments[i].key;
      return tree.segments[tree.segments.length - 1].key;
    }

    function answer(state, o) {
      var a = analyze(state);
      if (a.error || !a.cur || !option(a.cur, o)) return state;
      return { path: state.path.concat([{ q: a.cur, o: o }]) };
    }
    function back(state) { return { path: state.path.slice(0, -1) }; }

    /* "Conditional" progress: the position of the current question in the tree's `order` list, never reaching 100 before the end. */
    function progress(state) {
      var a = analyze(state);
      if (a.ended || a.finished) return 100;
      if (!a.cur) return 0;
      var ord = tree.order, i = ord ? ord.indexOf(a.cur) : -1;
      if (i < 0) return Math.max(0, Math.min(97, num(a.cur) - 1));
      return Math.round(i / ord.length * 97);
    }

    /* Compact path string for the lead: "1:Y 2:N 40:consult ..." */
    function pathString(state) {
      return (state.path || []).map(function (p) {
        return num(p.q) + ':' + (p.o === 'yes' ? 'Y' : p.o === 'no' ? 'N' : p.o);
      }).join(' ');
    }

    /* Everything a lead needs apart from the contact data. */
    function summary(state) {
      var a = analyze(state);
      var score = a.score || 0;
      return {
        score: score,
        segment: a.ended || segmentOf(score),
        triggers: a.triggers || 0,
        needs_second_contact: !!(a.flags && a.flags.needs_second_contact),
        info: a.info || {},
        answers: a.answers || {},
        path: pathString(state)
      };
    }

    return { tree: tree, node: node, option: option, empty: empty, analyze: analyze, answer: answer, back: back,
             progress: progress, segmentOf: segmentOf, summary: summary, pathString: pathString };
  }

  return { create: create };
});
