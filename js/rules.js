/*
 * Freefall Chess: rules engine.
 * Shared by the page and the computer-opponent worker. No DOM access here.
 *
 * Board: 64 squares, index = row * 8 + col, row 0 is rank 8 (Black's back rank).
 * Pieces: 1 pawn, 2 knight, 3 bishop, 4 rook, 5 queen, 6 king.
 * White pieces are positive, Black pieces negative. Side: 1 = White, -1 = Black.
 *
 * Moves are packed into one integer:
 *   from  (bits 0-6)  : 0-63 for a board move, 64 + pieceType for a drop
 *   to    (bits 7-12) : 0-63
 *   promo (bits 13-15): promotion piece type, or 0
 */
(function (root) {
  'use strict';

  var P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
  var WHITE = 1, BLACK = -1;
  var START_RESERVE = [0, 8, 2, 2, 2, 1, 1];
  var PAWN_PHASE_TURNS = 5;   // first 5 turns: pawn drops only
  var KING_DEADLINE = 20;     // king must be on the board by your 20th turn
  var FIFTY_MOVE_PLIES = 100;
  var LETTERS = ['', 'P', 'N', 'B', 'R', 'Q', 'K'];
  var FILES = 'abcdefgh';

  /* ---------- precomputed geometry ---------- */
  var KNIGHT_TARGETS = [], KING_TARGETS = [], RAYS = [];
  var DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]]; // 0-3 diagonal, 4-7 straight
  (function () {
    var kn = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
    for (var sq = 0; sq < 64; sq++) {
      var r = sq >> 3, c = sq & 7, i, rr, cc;
      KNIGHT_TARGETS[sq] = [];
      for (i = 0; i < 8; i++) {
        rr = r + kn[i][0]; cc = c + kn[i][1];
        if (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) KNIGHT_TARGETS[sq].push(rr * 8 + cc);
      }
      KING_TARGETS[sq] = [];
      RAYS[sq] = [];
      for (i = 0; i < 8; i++) {
        rr = r + DIRS[i][0]; cc = c + DIRS[i][1];
        if (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) KING_TARGETS[sq].push(rr * 8 + cc);
        var ray = [];
        rr = r + DIRS[i][0]; cc = c + DIRS[i][1];
        while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
          ray.push(rr * 8 + cc);
          rr += DIRS[i][0]; cc += DIRS[i][1];
        }
        RAYS[sq].push(ray);
      }
    }
  })();

  /* ---------- helpers ---------- */
  function idx(side) { return side === WHITE ? 0 : 1; }
  function enc(from, to, promo) { return from | (to << 7) | ((promo || 0) << 13); }
  function mFrom(m) { return m & 127; }
  function mTo(m) { return (m >> 7) & 63; }
  function mPromo(m) { return (m >> 13) & 7; }
  function isDrop(m) { return (m & 127) >= 64; }
  function dropType(m) { return (m & 127) - 64; }
  function sqName(sq) { return FILES[sq & 7] + (8 - (sq >> 3)); }
  function inHalf(sq, side) { return side === WHITE ? sq >= 32 : sq < 32; }

  /* ---------- state ---------- */
  function newState() {
    return {
      board: new Int8Array(64),
      res: [Int8Array.from(START_RESERVE), Int8Array.from(START_RESERVE)],
      side: WHITE,
      turns: [0, 0],    // turns each side has completed
      king: [-1, -1],   // king square, -1 while in hand
      clock: 0,         // plies since last capture, pawn move or drop
      ply: 0,
      undo: []
    };
  }

  function clone(st) {
    return {
      board: Int8Array.from(st.board),
      res: [Int8Array.from(st.res[0]), Int8Array.from(st.res[1])],
      side: st.side,
      turns: st.turns.slice(),
      king: st.king.slice(),
      clock: st.clock,
      ply: st.ply,
      undo: []
    };
  }

  function toJSON(st) {
    return {
      board: Array.from(st.board), res: [Array.from(st.res[0]), Array.from(st.res[1])],
      side: st.side, turns: st.turns.slice(), king: st.king.slice(), clock: st.clock, ply: st.ply
    };
  }

  function fromJSON(o) {
    return {
      board: Int8Array.from(o.board), res: [Int8Array.from(o.res[0]), Int8Array.from(o.res[1])],
      side: o.side, turns: o.turns.slice(), king: o.king.slice(), clock: o.clock, ply: o.ply, undo: []
    };
  }

  /* Phase flags for the side to move */
  function pawnPhase(st, side) { return st.turns[idx(side)] < PAWN_PHASE_TURNS; }
  function mustDropKing(st, side) {
    var i = idx(side);
    return st.king[i] < 0 && st.res[i][K] > 0 && st.turns[i] >= KING_DEADLINE - 1;
  }
  function boardMovesAllowed(st, side) { return !pawnPhase(st, side) && !mustDropKing(st, side); }

  /* ---------- attacks ---------- */
  function isAttacked(b, sq, by) {
    var r = sq >> 3, c = sq & 7, i, t, ray, j, p;
    // pawns: a White pawn attacks upward (towards row 0)
    var pr = r + (by === WHITE ? 1 : -1);
    if (pr >= 0 && pr < 8) {
      if (c > 0 && b[pr * 8 + c - 1] === P * by) return true;
      if (c < 7 && b[pr * 8 + c + 1] === P * by) return true;
    }
    t = KNIGHT_TARGETS[sq];
    for (i = 0; i < t.length; i++) if (b[t[i]] === N * by) return true;
    t = KING_TARGETS[sq];
    for (i = 0; i < t.length; i++) if (b[t[i]] === K * by) return true;
    for (i = 0; i < 8; i++) {
      ray = RAYS[sq][i];
      for (j = 0; j < ray.length; j++) {
        p = b[ray[j]];
        if (p === 0) continue;
        if (p * by > 0) {
          var a = p * by;
          if (a === Q || (i < 4 ? a === B : a === R)) return true;
        }
        break;
      }
    }
    return false;
  }

  function inCheck(st, side) {
    var k = st.king[idx(side)];
    return k >= 0 && isAttacked(st.board, k, -side);
  }

  /* ---------- move generation ---------- */
  function addPawnMove(list, from, to, side) {
    var last = side === WHITE ? 0 : 7;
    if ((to >> 3) === last) {
      list.push(enc(from, to, Q), enc(from, to, R), enc(from, to, B), enc(from, to, N));
    } else {
      list.push(enc(from, to, 0));
    }
  }

  // Pseudo-legal moves (may leave own king in check). capturesOnly is for the search.
  function genPseudo(st, list, capturesOnly) {
    var s = st.side, i = idx(s), b = st.board, res = st.res[i];
    var pawnOnly = pawnPhase(st, s), kingOnly = mustDropKing(st, s);
    var sq, t, p, j, to, ray, k;

    if (!capturesOnly) {
      var lo = s === WHITE ? 32 : 0;
      for (t = 1; t <= 6; t++) {
        if (!res[t]) continue;
        if (pawnOnly && t !== P) continue;
        if (kingOnly && t !== K) continue;
        for (sq = lo; sq < lo + 32; sq++) if (b[sq] === 0) list.push(enc(64 + t, sq, 0));
      }
    }
    if (pawnOnly || kingOnly) return list;

    for (sq = 0; sq < 64; sq++) {
      p = b[sq] * s;
      if (p <= 0) continue;
      switch (p) {
        case P: {
          var r = sq >> 3, c = sq & 7, nr = r - s; // White moves towards row 0
          if (nr < 0 || nr > 7) break;
          to = nr * 8 + c;
          var promoRank = nr === (s === WHITE ? 0 : 7);
          if (b[to] === 0 && (!capturesOnly || promoRank)) addPawnMove(list, sq, to, s);
          if (c > 0 && b[to - 1] * s < 0) addPawnMove(list, sq, to - 1, s);
          if (c < 7 && b[to + 1] * s < 0) addPawnMove(list, sq, to + 1, s);
          break;
        }
        case N:
        case K: {
          var tg = p === N ? KNIGHT_TARGETS[sq] : KING_TARGETS[sq];
          for (j = 0; j < tg.length; j++) {
            to = tg[j];
            if (b[to] * s > 0) continue;
            if (capturesOnly && b[to] === 0) continue;
            list.push(enc(sq, to, 0));
          }
          break;
        }
        default: {
          var d0 = p === R ? 4 : 0, d1 = p === B ? 4 : 8;
          for (j = d0; j < d1; j++) {
            ray = RAYS[sq][j];
            for (k = 0; k < ray.length; k++) {
              to = ray[k];
              if (b[to] === 0) { if (!capturesOnly) list.push(enc(sq, to, 0)); continue; }
              if (b[to] * s < 0) list.push(enc(sq, to, 0));
              break;
            }
          }
        }
      }
    }
    return list;
  }

  /* ---------- make / unmake ---------- */
  function make(st, m) {
    var s = st.side, i = idx(s), b = st.board, from = m & 127, to = (m >> 7) & 63, promo = (m >> 13) & 7;
    var u = { m: m, cap: 0, clock: st.clock, king: st.king[i] };
    if (from >= 64) {
      var t = from - 64;
      st.res[i][t]--;
      b[to] = t * s;
      if (t === K) st.king[i] = to;
      st.clock = 0;
    } else {
      var p = b[from], cap = b[to];
      u.cap = cap;
      b[to] = promo ? promo * s : p;
      b[from] = 0;
      if (p * s === K) st.king[i] = to;
      st.clock = (cap !== 0 || p * s === P) ? 0 : st.clock + 1;
    }
    st.turns[i]++;
    st.side = -s;
    st.ply++;
    st.undo.push(u);
  }

  function unmake(st) {
    var u = st.undo.pop(), m = u.m;
    st.side = -st.side;
    var s = st.side, i = idx(s), b = st.board, from = m & 127, to = (m >> 7) & 63, promo = (m >> 13) & 7;
    st.turns[i]--;
    st.ply--;
    st.clock = u.clock;
    st.king[i] = u.king;
    if (from >= 64) {
      b[to] = 0;
      st.res[i][from - 64]++;
    } else {
      b[from] = promo ? P * s : b[to];
      b[to] = u.cap;
    }
  }

  // After make(), was the mover's king left in check?
  function moverInCheck(st) {
    var mover = -st.side, k = st.king[idx(mover)];
    return k >= 0 && isAttacked(st.board, k, st.side);
  }

  function legalMoves(st) {
    var pseudo = genPseudo(st, [], false), out = [];
    for (var j = 0; j < pseudo.length; j++) {
      make(st, pseudo[j]);
      if (!moverInCheck(st)) out.push(pseudo[j]);
      unmake(st);
    }
    return out;
  }

  /* ---------- end of game ---------- */
  function insufficientMaterial(st) {
    if (st.res[0].some(function (v, t) { return t !== K && v > 0; })) return false;
    if (st.res[1].some(function (v, t) { return t !== K && v > 0; })) return false;
    var minors = 0;
    for (var sq = 0; sq < 64; sq++) {
      var a = Math.abs(st.board[sq]);
      if (a === 0 || a === K) continue;
      if (a === N || a === B) minors++;
      else return false;
    }
    return minors <= 1;
  }

  function positionKey(st) {
    // turn counts matter only while the phase rules still apply
    var w = Math.min(st.turns[0], KING_DEADLINE), bl = Math.min(st.turns[1], KING_DEADLINE);
    return st.side + '|' + Array.prototype.join.call(st.board, ',') + '|' +
      Array.prototype.join.call(st.res[0], '') + Array.prototype.join.call(st.res[1], '') + '|' + w + ',' + bl;
  }

  /*
   * Result for the side to move, or null if the game goes on.
   * repetitions: how many times the current position has occurred (optional).
   * Returns { winner: 1 | -1 | 0, reason }
   */
  function gameResult(st, legal, repetitions) {
    legal = legal || legalMoves(st);
    var s = st.side;
    if (legal.length === 0) {
      if (inCheck(st, s)) return { winner: -s, reason: 'checkmate' };
      if (mustDropKing(st, s)) return { winner: -s, reason: 'kingless' };
      return { winner: 0, reason: 'stalemate' };
    }
    if (repetitions >= 3) return { winner: 0, reason: 'repetition' };
    if (st.clock >= FIFTY_MOVE_PLIES) return { winner: 0, reason: 'fifty' };
    if (insufficientMaterial(st)) return { winner: 0, reason: 'material' };
    return null;
  }

  /* ---------- notation ---------- */
  // Call BEFORE playing the move. legal = legal moves in this position.
  function san(st, m, legal) {
    var out, to = mTo(m);
    if (isDrop(m)) {
      out = LETTERS[dropType(m)] + '↓' + sqName(to); // e.g. N↓e4
    } else {
      var from = mFrom(m), p = Math.abs(st.board[from]), cap = st.board[to] !== 0;
      if (p === P) {
        out = (cap ? FILES[from & 7] + 'x' : '') + sqName(to);
        if (mPromo(m)) out += '=' + LETTERS[mPromo(m)];
      } else {
        var sameFile = false, sameRank = false, ambiguous = false;
        for (var j = 0; j < legal.length; j++) {
          var o = legal[j];
          if (o === m || isDrop(o) || mTo(o) !== to) continue;
          var of = mFrom(o);
          if (Math.abs(st.board[of]) !== p) continue;
          ambiguous = true;
          if ((of & 7) === (from & 7)) sameFile = true;
          if ((of >> 3) === (from >> 3)) sameRank = true;
        }
        var dis = '';
        if (ambiguous) {
          if (!sameFile) dis = FILES[from & 7];
          else if (!sameRank) dis = String(8 - (from >> 3));
          else dis = sqName(from);
        }
        out = LETTERS[p] + dis + (cap ? 'x' : '') + sqName(to);
      }
    }
    make(st, m);
    if (inCheck(st, st.side)) out += legalMoves(st).length === 0 ? '#' : '+';
    unmake(st);
    return out;
  }

  root.FF = {
    P: P, N: N, B: B, R: R, Q: Q, K: K, WHITE: WHITE, BLACK: BLACK,
    PAWN_PHASE_TURNS: PAWN_PHASE_TURNS, KING_DEADLINE: KING_DEADLINE, LETTERS: LETTERS,
    KNIGHT_TARGETS: KNIGHT_TARGETS, KING_TARGETS: KING_TARGETS,
    idx: idx, enc: enc, mFrom: mFrom, mTo: mTo, mPromo: mPromo, isDrop: isDrop, dropType: dropType,
    sqName: sqName, inHalf: inHalf,
    newState: newState, clone: clone, toJSON: toJSON, fromJSON: fromJSON,
    pawnPhase: pawnPhase, mustDropKing: mustDropKing, boardMovesAllowed: boardMovesAllowed,
    isAttacked: isAttacked, inCheck: inCheck, genPseudo: genPseudo,
    make: make, unmake: unmake, moverInCheck: moverInCheck, legalMoves: legalMoves,
    gameResult: gameResult, positionKey: positionKey, san: san
  };
})(typeof self !== 'undefined' ? self : this);
