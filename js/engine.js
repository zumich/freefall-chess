/*
 * Freefall Chess: computer opponent.
 * Negamax alpha-beta with iterative deepening, quiescence on captures,
 * killer and history move ordering. Depends on rules.js (self.FF).
 */
(function (root) {
  'use strict';
  var F = root.FF;
  var P = F.P, N = F.N, B = F.B, R = F.R, Q = F.Q, K = F.K;
  var VAL = [0, 100, 310, 330, 500, 900, 0];
  var HAND = [0, 90, 290, 310, 470, 860, 0]; // pieces in hand: a little less than on a good square
  var MATE = 100000, INF = 1000000;
  var TIMEOUT = {};

  /*
   * maxDepth:   how many moves ahead it looks
   * quiesce:    whether it plays out capture chains at the end of the search (false = misses recaptures)
   * noise:      it picks at random among moves within this many centipawns of its best
   * blunder:    chance of ignoring its judgement and picking from the first blunderPool moves of its list
   */
  var LEVELS = {
    easy:   { maxDepth: 1, timeMs: 300,  quiesce: false, noise: 250, blunder: 0.3,  blunderPool: 999 },
    medium: { maxDepth: 2, timeMs: 800,  quiesce: true,  noise: 70,  blunder: 0.12, blunderPool: 6 },
    hard:   { maxDepth: 8, timeMs: 3000, quiesce: true,  noise: 0,   blunder: 0 }
  };

  /* ---------- evaluation (from White's view, flipped at the end) ---------- */
  function centre(rr, c) { return (3.5 - Math.abs(c - 3.5)) + (3.5 - Math.abs(rr - 3.5)); } // 1..7
  var KING_RANK = [25, 12, -5, -40, -70, -90, -100, -100];
  var PAWN_RANK = [-12, 0, 6, 14, 26, 45, 75, 0];

  function evaluate(st) {
    var b = st.board, score = 0, sq, p, a, col, rr, c, t;
    for (sq = 0; sq < 64; sq++) {
      p = b[sq];
      if (!p) continue;
      col = p > 0 ? 1 : -1;
      a = p * col;
      rr = col === 1 ? 7 - (sq >> 3) : (sq >> 3); // 0 = own back rank
      c = sq & 7;
      var v = VAL[a];
      switch (a) {
        case P: v += PAWN_RANK[rr] + (c >= 2 && c <= 5 ? 4 : 0); break;
        case N: v += centre(rr, c) * 6 - 22; break;
        case B: v += centre(rr, c) * 4 - 12; break;
        case R: v += rr === 6 ? 18 : 0; break;
        case Q: v += centre(rr, c) * 2 - 6; break;
        case K: v += KING_RANK[rr] + kingSafety(b, sq, col); break;
      }
      score += col * v;
    }
    for (t = 1; t <= 5; t++) score += (st.res[0][t] - st.res[1][t]) * HAND[t];
    // keeping the king in hand too long risks having nowhere safe to land
    for (var i = 0; i < 2; i++) {
      if (st.king[i] < 0 && st.turns[i] > 14) score += (i === 0 ? -1 : 1) * (st.turns[i] - 14) * 12;
    }
    return score * st.side;
  }

  function kingSafety(b, ksq, col) {
    var zone = F.KING_TARGETS[ksq], pen = 0, shield = 0;
    for (var j = 0; j < zone.length; j++) {
      if (F.isAttacked(b, zone[j], -col)) pen += 14;
      if (b[zone[j]] * col > 0) shield += 5;
    }
    return Math.min(shield, 25) - pen;
  }

  /* ---------- search ---------- */
  function Searcher(opts) {
    this.useQ = opts.quiesce !== false;
    this.deadline = Date.now() + opts.timeMs;
    this.nodes = 0;
    this.killers = [];
    this.history = new Int32Array(71 * 64);
  }

  Searcher.prototype.tick = function () {
    if ((++this.nodes & 1023) === 0 && Date.now() > this.deadline) throw TIMEOUT;
  };

  Searcher.prototype.order = function (st, moves, ply) {
    var b = st.board, k = this.killers[ply] || [], h = this.history, scored = [];
    for (var j = 0; j < moves.length; j++) {
      var m = moves[j], s = 0, from = m & 127, to = (m >> 7) & 63;
      if (from < 64 && b[to]) s = 100000 + VAL[Math.abs(b[to])] * 10 - VAL[Math.abs(b[from])] / 10;
      else if ((m >> 13) & 7) s = 90000 + VAL[(m >> 13) & 7];
      else if (m === k[0]) s = 80000;
      else if (m === k[1]) s = 79000;
      else s = h[from * 64 + to];
      scored.push([s, m]);
    }
    scored.sort(function (x, y) { return y[0] - x[0]; });
    for (j = 0; j < scored.length; j++) moves[j] = scored[j][1];
    return moves;
  };

  Searcher.prototype.quiesce = function (st, alpha, beta, ply, qdepth) {
    this.tick();
    var stand = evaluate(st);
    if (stand >= beta) return beta;
    if (stand > alpha) alpha = stand;
    if (qdepth >= 6) return alpha;
    var moves = this.order(st, F.genPseudo(st, [], true), ply);
    for (var j = 0; j < moves.length; j++) {
      F.make(st, moves[j]);
      if (F.moverInCheck(st)) { F.unmake(st); continue; }
      var sc = -this.quiesce(st, -beta, -alpha, ply + 1, qdepth + 1);
      F.unmake(st);
      if (sc >= beta) return beta;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  };

  Searcher.prototype.negamax = function (st, depth, alpha, beta, ply) {
    this.tick();
    var checked = F.inCheck(st, st.side);
    if (checked && ply < 12) depth++; // look one step further when in check
    if (depth <= 0) return this.useQ ? this.quiesce(st, alpha, beta, ply, 0) : evaluate(st);

    var moves = this.order(st, F.genPseudo(st, [], false), ply), legal = 0, best = -INF;
    for (var j = 0; j < moves.length; j++) {
      var m = moves[j];
      F.make(st, m);
      if (F.moverInCheck(st)) { F.unmake(st); continue; }
      legal++;
      var sc = -this.negamax(st, depth - 1, -beta, -alpha, ply + 1);
      F.unmake(st);
      if (sc > best) best = sc;
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) {
        var from = m & 127, to = (m >> 7) & 63;
        if (from >= 64 || !st.board[to]) {
          var k = this.killers[ply] || (this.killers[ply] = []);
          if (k[0] !== m) { k[1] = k[0]; k[0] = m; }
          this.history[from * 64 + to] += depth * depth;
        }
        break;
      }
    }
    if (legal === 0) {
      if (checked || F.mustDropKing(st, st.side)) return -MATE + ply; // mated, or king cannot land
      return 0; // stalemate
    }
    return best;
  };

  /*
   * Pick a move for the side to move.
   * level: 'easy' | 'medium' | 'hard'
   * Returns { move, score, depth, nodes }
   */
  function search(st, level) {
    var opts = LEVELS[level] || LEVELS.medium;
    var root = F.legalMoves(st);
    if (root.length === 0) return { move: 0, score: 0, depth: 0, nodes: 0 };
    if (root.length === 1) return { move: root[0], score: 0, depth: 0, nodes: 0 };

    var S = new Searcher(opts);
    var ordered = S.order(st, root.slice(), 0);
    var bestMove = ordered[0], bestScore = -INF, depthDone = 0, scores = {};

    for (var depth = 1; depth <= opts.maxDepth; depth++) {
      var alpha = -INF, iterBest = 0, iterScores = [];
      try {
        for (var j = 0; j < ordered.length; j++) {
          var m = ordered[j], sc;
          F.make(st, m);
          // with noise we need true scores for every root move, so search each with a full window
          sc = opts.noise ? -S.negamax(st, depth - 1, -INF, INF, 1)
                          : -S.negamax(st, depth - 1, -INF, -alpha, 1);
          F.unmake(st);
          iterScores.push([sc, m]);
          if (sc > alpha) { alpha = sc; iterBest = m; }
        }
      } catch (e) {
        if (e !== TIMEOUT) throw e;
        while (st.undo.length) F.unmake(st);
        // the previous best is searched first, so any move that beat it in this partial pass is better
        if (iterScores.length) { bestMove = iterBest; bestScore = alpha; }
        break;
      }
      bestMove = iterBest; bestScore = alpha; depthDone = depth;
      iterScores.sort(function (x, y) { return y[0] - x[0]; });
      ordered = iterScores.map(function (x) { return x[1]; });
      scores = iterScores;
      if (Math.abs(alpha) > MATE - 100) break; // found a forced mate
      if (Date.now() > S.deadline - opts.timeMs * 0.45) break; // next depth will not finish
    }

    if (opts.noise && scores.length) {
      var rnd = Math.random;
      if (opts.blunder && rnd() < opts.blunder) {
        var top = scores.slice(0, Math.min(opts.blunderPool || 6, scores.length));
        bestMove = top[Math.floor(rnd() * top.length)][1];
      } else {
        var cutoff = scores[0][0] - opts.noise;
        var pool = scores.filter(function (x) { return x[0] >= cutoff && x[0] > -MATE + 100; });
        if (!pool.length) pool = [scores[0]];
        bestMove = pool[Math.floor(rnd() * pool.length)][1];
      }
    }
    return { move: bestMove, score: bestScore, depth: depthDone, nodes: S.nodes };
  }

  root.FFEngine = { search: search, evaluate: evaluate, LEVELS: LEVELS };
})(typeof self !== 'undefined' ? self : this);
