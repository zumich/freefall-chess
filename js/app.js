/* Freefall Chess: page logic (menu, board, input, computer opponent, online play). */
(function () {
  'use strict';
  var F = window.FF;
  var SAVE_KEY = 'freefall.cpu.v1';
  var SETTINGS_KEY = 'freefall.settings.v1';
  var ONLINE_KEY = 'freefall.online.v1';
  var NAMES = ['', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen', 'King'];
  var LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
  var BOT_MIN_DELAY = 450;

  function $(id) { return document.getElementById(id); }
  function img(p) { return 'assets/pieces/' + settings.pieces + '/' + (p > 0 ? 'w' : 'b') + F.LETTERS[Math.abs(p)] + '.svg'; }
  function bg(p) { return 'url("' + img(p) + '")'; }
  function sideName(s) { return s === 1 ? 'White' : 'Black'; }

  var RULES_HTML =
    '<ol>' +
    '<li><strong>Empty start.</strong> The board starts empty. Each side holds a full set in hand: 8 pawns, 2 knights, 2 bishops, 2 rooks, a queen and a king.</li>' +
    '<li><strong>Pawn phase.</strong> For your first 5 turns you may only drop pawns.</li>' +
    '<li><strong>Your half.</strong> Drops go on any empty square in your half: White on ranks 1 to 4, Black on ranks 5 to 8.</li>' +
    '<li><strong>Open play.</strong> From turn 6, each turn you either move a piece or drop one from your hand.</li>' +
    '<li><strong>King deadline.</strong> Your king must be on the board by your 20th turn. If it is still in hand on turn 20, you must drop it then. A king can never be dropped into check.</li>' +
    '<li><strong>Check.</strong> No move or drop may leave your own king in check. A drop can block a check.</li>' +
    '<li><strong>Pawns.</strong> Pawns move one square forward and capture diagonally. There is no double step, en passant or castling. Pawns promote on the far rank.</li>' +
    '<li><strong>Captures.</strong> Captured pieces leave the game for good.</li>' +
    '<li><strong>Winning.</strong> Checkmate wins. If your king has no safe square to land on by turn 20, you lose.</li>' +
    '<li><strong>Draws.</strong> Stalemate, the same position three times, 50 moves each with no capture, pawn move or drop, or too little material left to mate.</li>' +
    '</ol>';
  document.querySelectorAll('[data-rules]').forEach(function (el) { el.innerHTML = RULES_HTML; });

  /* ---------------- storage ---------------- */
  function store(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore */ } }
  function load(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } }
  function drop(key) { try { localStorage.removeItem(key); } catch (e) { /* ignore */ } }

  var settings = Object.assign({ color: 'w', level: 'medium' }, load(SETTINGS_KEY) || {});

  /* ---------------- state ---------------- */
  var game = null;   // { human, level, st, history: [{m, san, side, cap}], keys: [], legal, result }
  var ui = { fx: null, sel: null, thinking: false, promo: null, anim: -1, hint: null, hintTimer: 0 };
  var botToken = 0;

  /* ---------------- computer opponent ---------------- */
  var worker = null, pending = null;
  function makeWorker() {
    try {
      worker = new Worker('js/worker.js?v=' + (window.FF_VERSION || '1'));
      worker.onmessage = function (e) {
        if (pending && e.data.id === pending.id) { var cb = pending.cb; pending = null; cb(e.data.move); }
      };
      worker.onerror = function () {
        worker = null;
        if (pending) { var p = pending; pending = null; runOnMainThread(p.state, p.level, p.cb); }
      };
    } catch (e) { worker = null; }
  }
  function runOnMainThread(state, level, cb) {
    setTimeout(function () { cb(window.FFEngine.search(F.fromJSON(state), level).move); }, 30);
  }
  function askBot(st, level, cb) {
    var state = F.toJSON(st), id = ++botToken;
    if (!worker) makeWorker();
    if (worker) {
      pending = { id: id, state: state, level: level, cb: cb };
      worker.postMessage({ id: id, state: state, level: level });
    } else {
      runOnMainThread(state, level, cb);
    }
  }
  function cancelBot() {
    botToken++;
    ui.thinking = false;
    if (pending && worker) { worker.terminate(); worker = null; }
    pending = null;
  }

  /* ---------------- game flow ---------------- */
  function newGame(human, level, moves, online) {
    cancelBot();
    game = { human: human, level: level, st: F.newState(), history: [], keys: [], legal: [], result: null, online: online || null };
    game.keys.push(F.positionKey(game.st));
    (moves || []).forEach(function (m) { applyMove(m); });
    refresh();
    ui.sel = null; ui.promo = null; ui.fx = null; ui.phase = null; ui.lastFacts = null; ui.lastBase = null; ui.factsMin = 0; ui.kingToast = false; hideToast();
    var wasMenu = $('game').hidden;
    showScreen('game');
    buildBoard();
    render();
    if (wasMenu) scrollToBoard();
    save();
    if (game.result) showEnd(); else maybeBot();
  }

  function isOnline() { return !!(game && game.online); }
  function names() { return (isOnline() && game.online.names) || { you: '', them: '' }; }
  function oppName() { return isOnline() ? (names().them || 'your friend') : 'the computer'; }
  function OppName() { return isOnline() ? (names().them || 'Your friend') : 'The computer'; }
  function oppPoss() { return isOnline() ? (names().them ? names().them + "'s" : "Friend's") : "Computer's"; }

  function applyMove(m) {
    var st = game.st, legal = F.legalMoves(st);
    if (legal.indexOf(m) < 0) throw new Error('illegal move in history');
    var cap = F.isDrop(m) ? 0 : st.board[F.mTo(m)];
    game.history.push({ m: m, san: F.san(st, m, legal), side: st.side, cap: cap });
    F.make(st, m);
    game.keys.push(F.positionKey(st));
  }

  function refresh() {
    var st = game.st, key = game.keys[game.keys.length - 1], reps = 0;
    for (var i = 0; i < game.keys.length; i++) if (game.keys[i] === key) reps++;
    game.legal = F.legalMoves(st);
    game.result = F.gameResult(st, game.legal, reps);
  }

  function play(m, remote) {
    if (game.legal.indexOf(m) < 0) return false;
    var mover = game.st.side, ply = game.history.length;
    var fx = { drop: F.isDrop(m), from: F.mFrom(m), to: F.mTo(m), cap: F.isDrop(m) ? 0 : game.st.board[F.mTo(m)] };
    applyMove(m);
    refresh();
    fx.check = F.inCheck(game.st, game.st.side);
    fx.promo = F.mPromo(m) > 0;
    ui.sel = null;
    ui.fx = fx;
    save();
    render();
    if (isOnline() && !remote && mover === game.human) sendMove(m, ply);
    if (game.result) { setTimeout(showEnd, 350); return true; }
    maybeBot();
    return true;
  }

  function maybeBot() {
    if (!game || game.online || game.result || game.st.side === game.human) return;
    ui.thinking = true;
    render();
    var started = Date.now(), token;
    askBot(game.st, game.level, function (m) {
      if (token !== botToken || !game) return;
      setTimeout(function () {
        if (token !== botToken) return;
        ui.thinking = false;
        play(m);
      }, Math.max(0, BOT_MIN_DELAY - (Date.now() - started)));
    });
    token = botToken;
  }

  function humanMovesPlayed() {
    return game.history.some(function (h) { return h.side === game.human; });
  }

  function undo() {
    if (!game || isOnline() || !humanMovesPlayed() || ui.promo) return;
    cancelBot();
    var moves = game.history.map(function (h) { return h.m; });
    var sides = game.history.map(function (h) { return h.side; });
    // remove moves until it is the human's turn again, taking back at least one human move
    do { moves.pop(); } while (moves.length && sides[moves.length] !== game.human);
    newGame(game.human, game.level, moves);
  }

  function resign() {
    if (!game || game.result) return;
    confirmBox('Resign this game?', function () {
      cancelBot();
      if (isOnline()) {
        net && net.send('resign').catch(function (e) { hint(e.message); });
      }
      game.result = { winner: -game.human, reason: 'resign' };
      save();
      render();
      showEnd();
    });
  }

  function save() {
    if (!game || game.online) return; // online games live on the server
    store(SAVE_KEY, {
      human: game.human, level: game.level,
      moves: game.history.map(function (h) { return h.m; }),
      over: !!game.result, resigned: game.result && game.result.reason === 'resign'
    });
  }

  /* ---------------- board building ---------------- */
  var boardEl = $('board'), squares = [], pieces = []; // pieces[sq] is the square's piece image, kept by reference
  function flipped() { return !!game && game.human === -1; }
  function sqAtIndex(i) { return flipped() ? 63 - i : i; }

  function buildBoard() {
    boardEl.innerHTML = '';
    squares = [];
    pieces = [];
    for (var i = 0; i < 64; i++) {
      var sq = sqAtIndex(i), r = sq >> 3, c = sq & 7;
      var el = document.createElement('div');
      el.className = 'sq ' + ((r + c) % 2 === 0 ? 'l' : 'd');
      el.dataset.sq = sq;
      if (i >= 56) { var f = document.createElement('span'); f.className = 'coord f'; f.textContent = 'abcdefgh'[c]; el.appendChild(f); }
      if (i % 8 === 0) { var rk = document.createElement('span'); rk.className = 'coord r'; rk.textContent = 8 - r; el.appendChild(rk); }
      var pc = document.createElement('div');
      pc.className = 'pc';
      el.appendChild(pc);
      boardEl.appendChild(el);
      squares[sq] = el;
      pieces[sq] = pc;
    }
  }

  /* ---------------- selection helpers ---------------- */
  function selMoves() {
    if (!ui.sel) return [];
    return game.legal.filter(function (m) {
      if (ui.sel.kind === 'sq') return !F.isDrop(m) && F.mFrom(m) === ui.sel.sq;
      return F.isDrop(m) && F.dropType(m) === ui.sel.type;
    });
  }
  function canAct() {
    return game && !game.result && !ui.thinking && !ui.promo && game.st.side === game.human;
  }
  function targetsOf(moves) { var t = {}; moves.forEach(function (m) { t[F.mTo(m)] = true; }); return t; }

  function hint(msg) {
    ui.hint = msg;
    clearTimeout(ui.hintTimer);
    ui.hintTimer = setTimeout(function () { ui.hint = null; renderStatus(); }, 2200);
    renderStatus();
  }

  function whyCannotMove() {
    var st = game.st, s = st.side;
    if (F.pawnPhase(st, s)) return 'Pawn drops only for your first 5 turns';
    if (F.mustDropKing(st, s)) return 'Turn 20: you must drop your king now';
    return 'That piece has no legal moves';
  }

  function whyCannotDrop(type) {
    var st = game.st, s = st.side;
    if (F.mustDropKing(st, s) && type !== F.K) return 'Turn 20: you must drop your king now';
    if (F.pawnPhase(st, s) && type !== F.P) return 'Pawn drops only for your first 5 turns';
    if (type === F.K) return 'No safe square for your king right now';
    return 'You are in check: that drop does not help';
  }

  /* ---------------- render ---------------- */
  function render() {
    if (!game) return;
    renderBoard();
    renderStrips();
    renderStatus();
    renderMoves();
    renderControls();
    renderGuide();
    kingReminder();
  }

  function renderBoard() {
    var st = game.st, moves = selMoves(), targets = targetsOf(moves);
    var last = game.history.length ? game.history[game.history.length - 1].m : -1;
    var lastFrom = last >= 0 && !F.isDrop(last) ? F.mFrom(last) : -1, lastTo = last >= 0 ? F.mTo(last) : -1;
    var checkSq = F.inCheck(st, st.side) ? st.king[F.idx(st.side)] : -1;
    var zone = ui.sel && ui.sel.kind === 'res';
    for (var sq = 0; sq < 64; sq++) {
      var el = squares[sq], p = st.board[sq], pc = pieces[sq];
      el.classList.toggle('last', sq === lastFrom || sq === lastTo);
      el.classList.toggle('sel', !!(ui.sel && ui.sel.kind === 'sq' && ui.sel.sq === sq));
      el.classList.toggle('zone', !!zone && F.inHalf(sq, st.side) && !p);
      el.classList.toggle('target', !!targets[sq]);
      el.classList.toggle('cap', !!targets[sq] && p !== 0);
      el.classList.toggle('check', sq === checkSq);
      el.classList.remove('hover');
      pc.style.backgroundImage = p ? bg(p) : 'none';
      pc.classList.remove('lifted');
    }
    if (ui.fx) { var fx = ui.fx; ui.fx = null; runFx(fx); }
  }

  function renderStrips() {
    var bottom = flipped() ? -1 : 1;
    renderStrip($('stripTop'), -bottom);
    renderStrip($('stripBottom'), bottom);
  }

  function phaseText(side) {
    var st = game.st, i = F.idx(side), turns = st.turns[i], toMove = st.side === side;
    if (turns < F.PAWN_PHASE_TURNS) return { t: 'Pawns only: turn ' + (turns + 1) + ' of ' + F.PAWN_PHASE_TURNS };
    if (st.king[i] < 0 && st.res[i][F.K] > 0) {
      var left = F.KING_DEADLINE - turns;
      if (left <= 1) return { t: toMove ? 'King must drop now' : 'King must drop next turn', warn: true };
      return { t: 'King in hand: ' + left + ' turns left', warn: left <= 4 };
    }
    return { t: 'Turn ' + (turns + 1) };
  }

  function renderStrip(el, side) {
    var st = game.st, i = F.idx(side), res = st.res[i];
    var isHuman = side === game.human, myTurn = st.side === side && !game.result;
    var nm = names();
    var name = isHuman ? (nm.you ? nm.you + ' (you, ' + sideName(side) + ')' : 'You (' + sideName(side) + ')') :
      isOnline() ? (nm.them || 'Friend') + ' (' + sideName(side) + ')' : 'Computer: ' + LEVEL_NAMES[game.level] + ' (' + sideName(side) + ')';
    var ph = phaseText(side);
    el.classList.toggle('is-turn', myTurn);
    el.innerHTML = '';

    var head = document.createElement('div');
    head.className = 'strip-head';
    head.innerHTML = '<span class="strip-name"></span><span class="strip-phase"></span>';
    head.firstChild.textContent = name;
    if (isOnline() && !isHuman) {
      var dot = document.createElement('span');
      var on = game.online.opp && game.online.opp.online;
      dot.className = 'presence' + (on ? ' on' : '');
      dot.textContent = on ? 'online' : 'offline';
      head.firstChild.appendChild(dot);
    }
    head.lastChild.textContent = ph.t;
    if (ph.warn) head.lastChild.classList.add('warn');
    el.appendChild(head);

    var body = document.createElement('div');
    body.className = 'strip-body';
    var rv = document.createElement('div');
    rv.className = 'reserve';
    var dropTypes = {};
    if (myTurn && isHuman) game.legal.forEach(function (m) { if (F.isDrop(m)) dropTypes[F.dropType(m)] = true; });
    // every piece type keeps its own slot, so the grid never reshuffles as pieces are dropped
    for (var t = 1; t <= 6; t++) {
      if (!res[t]) {
        var slot = document.createElement('div');
        slot.className = 'chip is-empty';
        slot.style.backgroundImage = bg(t * side);
        slot.setAttribute('aria-hidden', 'true');
        rv.appendChild(slot);
        continue;
      }
      var chip = document.createElement('button');
      var usable = isHuman && myTurn && dropTypes[t] && !ui.thinking;
      chip.className = 'chip' + (!isHuman ? ' is-static' : usable ? '' : ' is-off') + (ui.sel && ui.sel.kind === 'res' && ui.sel.type === t && isHuman ? ' is-sel' : '');
      chip.style.backgroundImage = bg(t * side);
      chip.dataset.type = t;
      chip.dataset.side = side;
      chip.title = NAMES[t] + (res[t] > 1 ? ' x' + res[t] : '');
      chip.setAttribute('aria-label', NAMES[t] + ' in hand, ' + res[t]);
      var cnt = document.createElement('span');
      cnt.className = 'count';
      cnt.textContent = res[t];
      chip.appendChild(cnt);
      chip.addEventListener('pointerdown', onChipDown);
      rv.appendChild(chip);
    }
    body.appendChild(rv);

    var caps = document.createElement('div');
    caps.className = 'captures';
    var adv = material(side) - material(-side);
    game.history.forEach(function (h) {
      if (h.side === side && h.cap) {
        var s = document.createElement('span');
        s.style.backgroundImage = bg(h.cap);
        s.title = NAMES[Math.abs(h.cap)];
        caps.appendChild(s);
      }
    });
    if (adv > 0) {
      var a = document.createElement('span');
      a.className = 'adv';
      a.textContent = '+' + adv;
      a.title = 'Material ahead by ' + adv + ' (board and hand)';
      caps.appendChild(a);
    }
    body.appendChild(caps);
    el.appendChild(body);
  }

  var POINTS = [0, 1, 3, 3, 5, 9, 0];
  // material on the board plus in hand, so promotions count too
  function material(side) {
    var st = game.st, i = F.idx(side), total = 0, t;
    for (var sq = 0; sq < 64; sq++) if (st.board[sq] * side > 0) total += POINTS[Math.abs(st.board[sq])];
    for (t = 1; t <= 5; t++) total += st.res[i][t] * POINTS[t];
    return total;
  }

  function resultText() {
    var r = game.result, you = game.human;
    var outcome = r.winner === 0 ? 'Draw' : (r.winner === you ? 'You win' : 'You lose');
    var loser = sideName(-r.winner);
    var why = {
      checkmate: 'Checkmate. ' + loser + "'s king is trapped.",
      kingless: loser + ' reached turn 20 with no safe square for the king.',
      stalemate: 'Stalemate: no legal moves, but no check.',
      repetition: 'The same position came up three times.',
      fifty: '50 moves each without a capture, pawn move or drop.',
      material: 'Neither side has enough material left to mate.',
      resign: r.winner === you ? OppName() + ' resigned.' : 'You resigned.',
      agreed: 'You agreed to a draw.'
    }[r.reason];
    return { outcome: outcome, why: why };
  }

  function renderStatus() {
    var el = $('status'), st = game.st;
    el.className = 'status';
    if (game.result) {
      var rt = resultText();
      el.textContent = rt.outcome + '. ' + rt.why;
      el.classList.add('is-over');
      return;
    }
    if (ui.hint) { el.textContent = ui.hint; return; }
    if (ui.thinking) { el.innerHTML = 'Computer is thinking<span class="dots"></span>'; return; }
    var check = F.inCheck(st, st.side);
    if (check) el.classList.add('is-check');
    var msg;
    if (isOnline() && ui.net && ui.net !== 'ok') { el.textContent = ui.net; el.classList.add('is-check'); return; }
    if (st.side !== game.human) msg = oppPoss() + ' move';
    else if (F.mustDropKing(st, st.side)) msg = 'Turn 20: drop your king';
    else if (F.pawnPhase(st, st.side)) msg = (check ? 'Check! ' : '') + 'Your move: drop a pawn';
    else msg = check ? 'Check! Your move' : 'Your move';
    el.textContent = msg;
  }

  function renderMoves() {
    var ol = $('moveList');
    ol.innerHTML = '';
    var last = game.history.length ? game.history[game.history.length - 1] : null;
    $('movesLast').textContent = last ? Math.ceil(game.history.length / 2) + '. ' + (last.side === -1 ? '... ' : '') + last.san : '';
    if (!game.history.length) {
      ol.innerHTML = '<li class="empty">No moves yet. White drops first.</li>';
      return;
    }
    for (var i = 0; i < game.history.length; i += 2) {
      var li = document.createElement('li');
      var w = game.history[i], b = game.history[i + 1];
      li.innerHTML = '<span class="n"></span><span></span><span></span>';
      li.children[0].textContent = (i / 2 + 1) + '.';
      li.children[1].textContent = w.san;
      li.children[2].textContent = b ? b.san : '';
      ol.appendChild(li);
    }
    var lastIdx = game.history.length - 1;
    ol.lastChild.children[1 + (lastIdx % 2)].classList.add('cur');
    ol.scrollTop = ol.scrollHeight;
  }

  /* ---------------- moves tab (collapsible on phones) ---------------- */
  function applyMovesOpen() {
    var open = settings.movesOpen === true;
    $('movesPanel').classList.toggle('is-collapsed', !open);
    $('movesToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  $('movesToggle').onclick = function () {
    settings.movesOpen = !(settings.movesOpen === true);
    store(SETTINGS_KEY, settings);
    applyMovesOpen();
    if (settings.movesOpen) $('moveList').scrollTop = $('moveList').scrollHeight;
  };
  applyMovesOpen();

  /* ---------------- toast ---------------- */
  var toastTimer = 0;
  function toast(msg, ms) {
    $('toastText').textContent = msg;
    var t = $('toast');
    t.hidden = false;
    t.classList.remove('show');
    void t.offsetWidth;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms || 7000);
  }
  function hideToast() { $('toast').classList.remove('show'); $('toast').hidden = true; }
  $('toastClose').onclick = hideToast;

  var KING_REMINDER_TURN = 15;
  // once a game: on your 15th turn, if your king is still in hand, warn with a red toast
  function kingReminder() {
    var st = game.st, me = game.human, i = F.idx(me);
    if (game.result || st.side !== me || ui.kingToast) return;
    if (st.king[i] >= 0 || !st.res[i][F.K]) return;
    if (st.turns[i] + 1 !== KING_REMINDER_TURN) return;
    ui.kingToast = true;
    var left = F.KING_DEADLINE - st.turns[i];
    toast('Turn ' + KING_REMINDER_TURN + ': your king is still in hand. Drop it within ' + left + ' turns. On turn ' + F.KING_DEADLINE +
      ' you will have to drop it, and if no square is safe you lose.');
    sfx('ping');
  }

  function renderControls() {
    var on = isOnline();
    $('undoBtn').hidden = on;
    $('drawBtn').hidden = !on;
    if (on) {
      var offer = game.online.drawOffer;
      $('drawBtn').disabled = !!game.result || offer === game.online.side || !game.history.length;
      $('drawBtn').textContent = offer === game.online.side ? 'Draw offered' : 'Offer draw';
    }
    $('undoBtn').disabled = !humanMovesPlayed() || !!ui.promo;
    $('resignBtn').disabled = !!game.result || !game.history.length;
  }

  /* ---------------- guide panel ---------------- */
  function halfText(side) { return side === 1 ? 'ranks 1 to 4' : 'ranks 5 to 8'; }

  function guideContent() {
    var st = game.st, me = game.human, i = F.idx(me), turns = st.turns[i];
    var kingInHand = st.king[i] < 0 && st.res[i][F.K] > 0;
    var kingLeft = F.KING_DEADLINE - turns;
    var facts = [];
    function fact(t, cls) { facts.push({ t: t, cls: cls || '' }); }

    if (game.result) {
      if (isOnline()) {
        var rm = game.online.rematch || {};
        return { kind: 'wait', label: 'Game over', facts: [], phase: 'over',
          text: resultText().why + ' ' + (rm.them && !rm.you ? OppName() + ' wants a rematch. Press Rematch to play again with colours swapped.' :
            rm.you ? 'Rematch requested. Waiting for ' + oppName() + ' to accept.' : 'Press Rematch to play again with colours swapped, or New game to leave.') };
      }
      return { kind: 'wait', label: 'Game over', facts: [], phase: 'over',
        text: resultText().why + ' Press Undo to take back your last move, or New game to play again.' };
    }

    if (st.side !== me) {
      var next;
      if (turns < F.PAWN_PHASE_TURNS) next = 'drop another pawn (turn ' + (turns + 1) + ' of ' + F.PAWN_PHASE_TURNS + ')';
      else if (F.mustDropKing(st, me)) next = 'drop your king, because it is your 20th turn';
      else next = 'move a piece or drop one from your hand';
      if (isOnline()) {
        var away = game.online.opp && !game.online.opp.online;
        return { kind: 'wait', label: oppPoss() + ' turn', facts: [],
          text: (away ? OppName() + ' seems to be offline. The game carries on when they come back. ' : 'Waiting for ' + oppName() + ' to move. ') +
            'On your next turn you will ' + next + '.' };
      }
      return { kind: 'wait', label: "Computer's turn", facts: [],
        text: 'The computer is choosing its move. On your next turn you will ' + next + '.' };
    }

    var check = F.inCheck(st, me);
    var label = 'Your turn ' + (turns + 1), text, kind = 'go';
    var phase = F.mustDropKing(st, me) ? 'king-now' : turns < F.PAWN_PHASE_TURNS ? 'pawn' : check ? 'check' :
      (kingInHand && kingLeft <= 4) ? 'open-king-soon' : 'open';

    if (F.mustDropKing(st, me)) {
      kind = 'warn';
      label += ': king deadline';
      text = 'This is your 20th turn, so your king must land now. Tap the king in your hand and pick a highlighted square. ' +
        'Squares ' + oppName() + ' attacks are not allowed.';
      fact('King drop', 'warn');
      fact('Other drops', 'off');
      fact('Board moves', 'off');
    } else if (turns < F.PAWN_PHASE_TURNS) {
      label += ' of ' + F.PAWN_PHASE_TURNS + ': pawn phase';
      text = 'Drop a pawn. Tap a pawn in your hand, then tap any empty square in your half (' + halfText(me) + '). ' +
        'Other pieces and board moves unlock on turn ' + (F.PAWN_PHASE_TURNS + 1) + '.';
      fact('Pawn drops');
      fact('Other drops', 'off');
      fact('Board moves', 'off');
      fact('Your half: ' + halfText(me));
    } else if (check) {
      kind = 'warn';
      label += ': check';
      text = 'Your king is in check. Get out of it by moving the king, capturing the attacker, moving a piece in the way, ' +
        'or dropping a piece from your hand to block.';
      fact('Must end the check', 'warn');
      fact('Drops');
      fact('Board moves');
    } else {
      label += ': open play';
      text = 'Either move a piece on the board, or drop a piece from your hand onto an empty square in your half (' + halfText(me) + '). ' +
        'Tap a piece to see where it can go.';
      fact('Drops');
      fact('Board moves');
    }

    if (kingInHand && !F.mustDropKing(st, me)) {
      if (turns >= F.PAWN_PHASE_TURNS) {
        fact('King lands in ' + kingLeft + ' turns', kingLeft <= 4 ? 'warn' : '');
        if (kingLeft <= 4 && kind !== 'warn') text += ' Your king is still in hand. Find it a safe square soon: if no square is safe on turn 20, you lose.';
      } else {
        fact('King by turn ' + F.KING_DEADLINE);
      }
    }
    var oppKing = st.king[F.idx(-me)] < 0;
    if (turns >= F.PAWN_PHASE_TURNS && oppKing) fact(oppPoss() + ' king not placed');
    // a piece or hand piece is selected: only the sentence changes, so the panel keeps its size
    var baseText = text;
    if (ui.sel) {
      var n = selMoves().length;
      if (ui.sel.kind === 'res') {
        text = 'Tap a highlighted square in your half (' + halfText(me) + ') to drop the ' + NAMES[ui.sel.type].toLowerCase() +
          '. You can also drag it there. ' + n + ' square' + (n === 1 ? '' : 's') + ' available. Tap the piece again to cancel.';
      } else {
        var p = Math.abs(st.board[ui.sel.sq]);
        text = 'Tap a highlighted square to move your ' + NAMES[p].toLowerCase() + ', or drag it there. Rings mark captures. Tap the piece again to cancel.';
        if (p === F.P && selMoves().some(function (m) { return F.mPromo(m); })) text += ' Reaching the far rank promotes it.';
      }
    }
    return { kind: kind, label: label, text: text, baseText: baseText, facts: facts, phase: phase };
  }

  function flash(el) {
    el.classList.remove('flash');
    void el.offsetWidth; // restart the animation
    el.classList.add('flash');
  }

  function renderGuide() {
    var hidden = !!settings.guideHidden;
    $('guide').hidden = hidden;
    $('guideOpen').hidden = !hidden;
    if (!game) return;
    var g = guideContent();
    // flash when the player's situation changes (pawn phase -> open play, check, king deadline, game over)
    if (g.phase) {
      if (ui.phase && g.phase !== ui.phase) flash(hidden ? $('guideOpen') : $('guide'));
      ui.phase = g.phase;
    }
    if (hidden) return;
    var box = $('guide');
    box.classList.toggle('is-warn', g.kind === 'warn');
    box.classList.toggle('is-wait', g.kind === 'wait');
    $('guideLabel').textContent = g.label;
    // reserve the height of the longest sentence this turn can show, measured in place,
    // so selecting a piece or the opponent's turn never changes the panel's height
    var gt = $('guideText');
    if (g.kind !== 'wait') ui.lastBase = g.baseText;
    var me = game.human;
    ui.guideCandidates = [
      g.text, g.baseText || '',
      g.kind === 'wait' && !game.result ? (ui.lastBase || '') : '',
      'Tap a highlighted square in your half (' + halfText(me) + ') to drop the knight. You can also drag it there. 32 squares available. Tap the piece again to cancel.',
      'Tap a highlighted square to move your bishop, or drag it there. Rings mark captures. Tap the piece again to cancel. Reaching the far rank promotes it.'
    ];
    ui.guideText = g.text;
    sizeGuideText();
    // while the opponent moves, keep showing your own tags so the panel keeps its height
    if (g.kind === 'wait' && !game.result && ui.lastFacts) g.facts = ui.lastFacts;
    else if (g.kind !== 'wait') ui.lastFacts = g.facts;
    var facts = $('guideFacts');
    facts.innerHTML = '';
    g.facts.forEach(function (f) {
      var sp = document.createElement('span');
      sp.textContent = f.t;
      if (f.cls) sp.className = f.cls;
      facts.appendChild(sp);
    });
    sizeGuideFacts();
  }

  function sizeGuideText() {
    var gt = $('guideText');
    if (!ui.guideCandidates || $('guide').hidden) { gt.textContent = ui.guideText || ''; return; }
    gt.style.minHeight = '';
    var max = 0;
    ui.guideCandidates.forEach(function (t) {
      if (!t) return;
      gt.textContent = t;
      max = Math.max(max, gt.getBoundingClientRect().height);
    });
    gt.textContent = ui.guideText;
    gt.style.minHeight = Math.ceil(max) + 'px';
  }
  // the tag row keeps the tallest height it has reached this game, so a tag going away never moves the board
  function sizeGuideFacts() {
    var f = $('guideFacts');
    if ($('guide').hidden) return;
    f.style.minHeight = '';
    var h = f.getBoundingClientRect().height;
    ui.factsMin = Math.max(ui.factsMin || 0, Math.ceil(h));
    f.style.minHeight = ui.factsMin + 'px';
  }
  var resizeTimer = 0;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { ui.factsMin = 0; sizeGuideText(); sizeGuideFacts(); }, 100);
  });

  function setGuide(hidden) {
    settings.guideHidden = hidden;
    store(SETTINGS_KEY, settings);
    renderGuide();
  }
  $('guideClose').onclick = function () { setGuide(true); };
  $('guideOpen').onclick = function () { setGuide(false); };
  ['guide', 'guideOpen'].forEach(function (id) {
    $(id).addEventListener('animationend', function () { $(id).classList.remove('flash'); });
  });

  /* ---------------- animations ---------------- */
  function addFx(parent, cls) {
    var el = document.createElement('div');
    el.className = cls;
    parent.appendChild(el);
    return el;
  }
  function animateOnce(el, frames, opts) {
    if (!el.animate) { el.remove(); return; }
    var a = el.animate(frames, opts);
    a.onfinish = function () { el.remove(); };
    a.oncancel = a.onfinish;
  }

  function ripple(sqEl, delay) {
    animateOnce(addFx(sqEl, 'fx-ring'),
      [{ transform: 'scale(.25)', opacity: .9 }, { transform: 'scale(1.25)', opacity: 0 }],
      { duration: 420, delay: delay || 0, easing: 'ease-out', fill: 'both' });
  }

  function burst(sqEl, delay, white) {
    var size = sqEl.getBoundingClientRect().width;
    for (var i = 0; i < 10; i++) {
      var p = addFx(sqEl, 'fx-p' + (white ? ' w' : ''));
      var ang = (i / 10) * Math.PI * 2 + Math.random() * 0.5, dist = size * (0.45 + Math.random() * 0.3);
      animateOnce(p, [
        { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
        { transform: 'translate(calc(-50% + ' + Math.cos(ang) * dist + 'px), calc(-50% + ' + Math.sin(ang) * dist + 'px)) scale(.3)', opacity: 0 }
      ], { duration: 460 + Math.random() * 160, delay: delay, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both' });
    }
  }

  var DROP_LAND_MS = 390; // when the falling piece touches the board

  function sfx(name, delay, opts) { if (window.FFSound) window.FFSound.play(name, delay, opts); }

  function moveSound(fx, slideMs) {
    if (fx.drop) {
      var fall = settings.animDrop ? DROP_LAND_MS : 0;
      sfx('drop', 0, { fall: fall });
      if (fx.check) sfx('ping', fall);
      return;
    }
    var hit = fx.cap ? Math.round(slideMs * 0.8) : slideMs;
    sfx(fx.check ? 'check' : fx.promo ? 'promote' : fx.cap ? 'capture' : 'move', hit);
    if (fx.check && fx.cap) sfx('capture', hit);
  }

  function slideTime(fx) {
    if (fx.drop || !settings.animSlide) return 0;
    var a = squares[fx.from].getBoundingClientRect(), b = squares[fx.to].getBoundingClientRect();
    var dx = a.left - b.left, dy = a.top - b.top;
    return Math.round(Math.min(300, 140 + Math.sqrt(dx * dx + dy * dy) * 0.25));
  }

  function clearFx(sqEl) {
    sqEl.querySelectorAll('.fx-cap, .fx-ring, .fx-p').forEach(function (el) {
      if (el.getAnimations) el.getAnimations().forEach(function (a) { a.cancel(); });
      el.remove();
    });
    var pc = sqEl.querySelector('.pc');
    if (pc && pc.getAnimations) pc.getAnimations().forEach(function (a) { a.finish(); });
  }

  function runFx(fx) {
    var toEl = squares[fx.to];
    if (!toEl) return;
    clearFx(toEl);
    if (!fx.drop && squares[fx.from]) clearFx(squares[fx.from]);
    moveSound(fx, slideTime(fx));
    if (!toEl.animate) return;
    var pc = pieces[fx.to];
    if (fx.drop) {
      if (!settings.animDrop) return;
      // the piece parachutes in from above, lands with a little squash, and the square ripples
      pc.animate([
        { transform: 'translateY(-170%) scale(1.25)', opacity: 0, offset: 0 },
        { transform: 'translateY(-150%) scale(1.22)', opacity: 1, offset: 0.12 },
        { transform: 'translateY(5%) scale(1.07, .88)', offset: 0.72 },
        { transform: 'translateY(-4%) scale(.98, 1.03)', offset: 0.86 },
        { transform: 'none', opacity: 1, offset: 1 }
      ], { duration: 540, easing: 'cubic-bezier(.35,.1,.45,1)' });
      ripple(toEl, 360);
      return;
    }
    var slideMs = 0;
    if (settings.animSlide) {
      var a = squares[fx.from].getBoundingClientRect(), b = toEl.getBoundingClientRect();
      var dx = a.left - b.left, dy = a.top - b.top;
      slideMs = Math.round(Math.min(300, 140 + Math.sqrt(dx * dx + dy * dy) * 0.25));
      pc.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }],
        { duration: slideMs, easing: 'cubic-bezier(.25,.8,.35,1)' });
    }
    if (!fx.cap) return;
    var ghost = addFx(toEl, 'fx-cap');
    ghost.style.backgroundImage = bg(fx.cap);
    var hit = Math.round(slideMs * 0.8);
    if (settings.animCapture) {
      // captured piece is knocked out: it spins, swells and fades, with a burst of sparks
      animateOnce(ghost, [
        { transform: 'scale(1) rotate(0deg)', opacity: 1, filter: 'brightness(1)' },
        { transform: 'scale(1.15) rotate(-8deg)', opacity: 1, filter: 'brightness(1.6)', offset: 0.25 },
        { transform: 'translateY(-25%) scale(1.45) rotate(-28deg)', opacity: 0, filter: 'brightness(2.2)' }
      ], { duration: 480, delay: hit, easing: 'ease-out', fill: 'both' });
      burst(toEl, hit, fx.cap > 0);
    } else {
      // no capture effect: keep the captured piece in place until the attacker arrives
      animateOnce(ghost, [{ opacity: 1 }, { opacity: 1 }], { duration: Math.max(1, hit), fill: 'both' });
    }
  }

  /* ---------------- input: board + hand ---------------- */
  var press = null;

  function squareAt(x, y) {
    var r = boardEl.getBoundingClientRect();
    if (x < r.left || y < r.top || x >= r.right || y >= r.bottom) return -1;
    var col = Math.floor((x - r.left) / r.width * 8), row = Math.floor((y - r.top) / r.height * 8);
    return sqAtIndex(row * 8 + col);
  }

  function select(sel) { ui.sel = sel; render(); }

  function tryMoveTo(sq) {
    var cands = selMoves().filter(function (m) { return F.mTo(m) === sq; });
    if (!cands.length) return false;
    if (cands.length > 1) { openPromo(cands); return true; }
    play(cands[0]);
    return true;
  }

  boardEl.addEventListener('pointerdown', function (e) {
    if (e.button > 0 || !game) return;
    var sq = squareAt(e.clientX, e.clientY);
    if (sq < 0) return;
    if (!canAct()) {
      if (game && !game.result && (ui.thinking || isOnline())) hint('Wait for ' + oppName() + ' to move');
      return;
    }
    var st = game.st, p = st.board[sq];
    if (ui.sel && targetsOf(selMoves())[sq]) { e.preventDefault(); tryMoveTo(sq); return; }
    if (p * st.side > 0) {
      var has = game.legal.some(function (m) { return !F.isDrop(m) && F.mFrom(m) === sq; });
      if (!has) { ui.sel = null; render(); hint(whyCannotMove()); sfx('illegal'); return; }
      e.preventDefault();
      var was = ui.sel && ui.sel.kind === 'sq' && ui.sel.sq === sq;
      select({ kind: 'sq', sq: sq });
      beginPress(e, { kind: 'sq', sq: sq }, was, bg(p));
      return;
    }
    if (ui.sel) { ui.sel = null; render(); }
  });

  function onChipDown(e) {
    if (e.button > 0 || !game) return;
    var type = +e.currentTarget.dataset.type, side = +e.currentTarget.dataset.side;
    if (side !== game.human) return;
    if (!canAct()) { if (ui.thinking || (isOnline() && !game.result)) hint('Wait for ' + oppName() + ' to move'); return; }
    var ok = game.legal.some(function (m) { return F.isDrop(m) && F.dropType(m) === type; });
    if (!ok) { ui.sel = null; render(); hint(whyCannotDrop(type)); sfx('illegal'); return; }
    e.preventDefault();
    var was = ui.sel && ui.sel.kind === 'res' && ui.sel.type === type;
    select({ kind: 'res', type: type });
    beginPress(e, { kind: 'res', type: type }, was, bg(type * side));
  }

  function beginPress(e, source, wasSelected, image) {
    press = { source: source, x: e.clientX, y: e.clientY, dragging: false, ghost: null, was: wasSelected, image: image, hover: -1 };
    window.addEventListener('pointermove', onPressMove);
    window.addEventListener('pointerup', onPressUp);
    window.addEventListener('pointercancel', onPressCancel);
  }

  function onPressMove(e) {
    if (!press) return;
    if (!press.dragging) {
      if (Math.abs(e.clientX - press.x) + Math.abs(e.clientY - press.y) < 6) return;
      press.dragging = true;
      var g = document.createElement('div');
      g.className = 'drag-ghost';
      g.style.backgroundImage = press.image;
      document.body.appendChild(g);
      press.ghost = g;
      if (press.source.kind === 'sq') pieces[press.source.sq].classList.add('lifted');
    }
    e.preventDefault();
    press.ghost.style.left = e.clientX + 'px';
    press.ghost.style.top = e.clientY + 'px';
    var sq = squareAt(e.clientX, e.clientY);
    if (sq !== press.hover) {
      if (press.hover >= 0) squares[press.hover].classList.remove('hover');
      if (sq >= 0 && targetsOf(selMoves())[sq]) squares[sq].classList.add('hover');
      press.hover = sq;
    }
  }

  function endPress() {
    window.removeEventListener('pointermove', onPressMove);
    window.removeEventListener('pointerup', onPressUp);
    window.removeEventListener('pointercancel', onPressCancel);
    if (press && press.ghost) press.ghost.remove();
    var p = press;
    press = null;
    return p;
  }

  function onPressUp(e) {
    var p = endPress();
    if (!p) return;
    if (p.dragging) {
      var sq = squareAt(e.clientX, e.clientY);
      if (!(sq >= 0 && tryMoveTo(sq))) {
        render(); // dropped off target: keep the selection
        var origin = p.source.kind === 'sq' ? p.source.sq : -1;
        if (sq >= 0 && sq !== origin) sfx('illegal');
      }
    } else if (p.was) {
      ui.sel = null; // tapping a selected piece again deselects it
      render();
    }
  }

  function onPressCancel() { endPress(); render(); }

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('lookModal').hidden) { closeLook(); return; }
    if (!$('aboutModal').hidden) { closeAbout(); return; }
    if (ui.promo) { closePromo(); return; }
    if (ui.sel) { ui.sel = null; render(); }
  });
  document.addEventListener('contextmenu', function (e) {
    if (boardEl.contains(e.target)) { e.preventDefault(); ui.sel = null; render(); }
  });

  /* ---------------- promotion ---------------- */
  function openPromo(cands) {
    ui.promo = cands;
    var box = $('promoChoices'), side = game.st.side;
    box.innerHTML = '';
    [F.Q, F.R, F.B, F.N].forEach(function (t) {
      var m = cands.filter(function (c) { return F.mPromo(c) === t; })[0];
      if (!m) return;
      var b = document.createElement('button');
      b.style.backgroundImage = bg(t * side);
      b.setAttribute('aria-label', NAMES[t]);
      b.onclick = function () { closePromo(); play(m); };
      box.appendChild(b);
    });
    $('promoModal').hidden = false;
    renderControls();
  }
  function closePromo() { ui.promo = null; $('promoModal').hidden = true; render(); }
  $('promoCancel').onclick = closePromo;

  /* ---------------- modals ---------------- */
  function showEnd() {
    if (!game || !game.result) return;
    var rt = resultText();
    sfx(game.result.winner === 0 ? 'draw' : game.result.winner === game.human ? 'win' : 'lose');
    $('endTitle').textContent = rt.outcome;
    $('endText').textContent = rt.why;
    updateEndButtons();
    $('endModal').hidden = false;
  }
  function updateEndButtons() {
    if (!game) return;
    var rm = isOnline() ? (game.online.rematch || {}) : {};
    $('endAgain').textContent = !isOnline() ? 'Play again' : rm.them ? 'Accept rematch' : rm.you ? 'Rematch requested' : 'Rematch';
    $('endAgain').disabled = isOnline() && !!rm.you;
  }
  $('endClose').onclick = function () { $('endModal').hidden = true; };
  $('endAgain').onclick = function () {
    if (isOnline()) { requestRematch(); return; }
    $('endModal').hidden = true;
    startFromSettings();
  };
  $('endMenu').onclick = function () { $('endModal').hidden = true; goMenu(); };

  var confirmCb = null, confirmNoCb = null;
  function confirmBox(title, cb, opts) {
    opts = opts || {};
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = opts.text || '';
    $('confirmText').hidden = !opts.text;
    $('confirmYes').textContent = opts.yes || 'Yes';
    $('confirmNo').textContent = opts.no || 'Cancel';
    confirmCb = cb;
    confirmNoCb = opts.onNo || null;
    $('confirmModal').hidden = false;
  }
  function closeConfirm() { $('confirmModal').hidden = true; confirmCb = null; confirmNoCb = null; }
  $('confirmNo').onclick = function () { var cb = confirmNoCb; closeConfirm(); if (cb) cb(); };
  $('confirmYes').onclick = function () { var cb = confirmCb; closeConfirm(); if (cb) cb(); };

  /* ---------------- controls ---------------- */
  $('undoBtn').onclick = undo;
  $('resignBtn').onclick = resign;
  $('drawBtn').onclick = function () {
    if (!isOnline() || game.result) return;
    confirmBox('Offer a draw?', function () {
      net.send('draw', { op: 'offer' }).then(function () { hint('Draw offered. Waiting for ' + oppName() + '.'); }, function (e) { hint(e.message); });
    }, { text: 'If ' + oppName() + ' accepts, the game ends in a draw. Making your next move withdraws the offer.', yes: 'Offer draw' });
  };
  $('newBtn').onclick = function () {
    var leave = function () { if (isOnline()) leaveOnline(); goMenu(); };
    if (game && !game.result && humanMovesPlayed()) {
      confirmBox(isOnline() ? 'Leave this online game?' : 'Leave this game and start a new one?', leave,
        isOnline() ? { text: 'You can rejoin it from the vs Friend menu while it is still going.', yes: 'Leave' } : null);
    } else leave();
  };
  $('homeLink').onclick = function (e) { e.preventDefault(); goMenu(); };

  /* ---------------- menu ---------------- */
  // On phones the guide pushes the board down, so bring the player's own hand into view:
  // their hand sits at the bottom of the screen with the board above it.
  function scrollToBoard() {
    if (window.innerWidth > 900) return;
    var go = function () {
      var top = $('stripTop').getBoundingClientRect().top + window.scrollY - 8;
      var bottom = $('stripBottom').getBoundingClientRect().bottom + window.scrollY + 8;
      var vh = window.innerHeight;
      var y = bottom - top > vh ? top : bottom - vh;
      if (y > 0) window.scrollTo({ top: y, behavior: 'smooth' });
    };
    requestAnimationFrame(function () { setTimeout(go, 120); });
  }

  function showScreen(name) {
    $('menu').hidden = name !== 'menu';
    $('game').hidden = name !== 'game';
    window.scrollTo(0, 0);
  }

  function goMenu() {
    cancelBot();
    if (game && game.online) { leaveOnline(); game = null; }
    if (net) { net.stop(); }
    var saved = load(SAVE_KEY);
    $('resumeBtn').hidden = !(saved && !saved.over && saved.moves && saved.moves.length);
    $('resumeOnlineBtn').hidden = !load(ONLINE_KEY);
    showLobby(false);
    showScreen('menu');
  }

  /* ---------------- online play ---------------- */
  var net = null;          // FFOnline.Session for the current online game
  var lobbyInfo = null;    // { code, token, side } while waiting for a friend

  function setMenuMode(mode) {
    ui.menuMode = mode;
    document.querySelectorAll('.mode[data-mode]').forEach(function (b) {
      var on = b.dataset.mode === mode;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    $('cpuSetup').hidden = mode !== 'cpu';
    $('onlineSetup').hidden = mode !== 'online' || !!lobbyInfo;
    onlineError('');
  }
  document.querySelectorAll('.mode[data-mode]').forEach(function (b) {
    b.onclick = function () { if (!b.disabled) setMenuMode(b.dataset.mode); };
  });

  function saveName(v) {
    settings.playerName = String(v || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    store(SETTINGS_KEY, settings);
    $('createName').value = $('joinName').value = settings.playerName;
  }
  $('createName').value = $('joinName').value = settings.playerName || '';
  ['createName', 'joinName'].forEach(function (id) {
    $(id).addEventListener('change', function () { saveName(this.value); });
  });

  function onlineError(msg) {
    $('onlineError').textContent = msg || '';
    $('onlineError').hidden = !msg;
  }

  function busy(btn, on, label) {
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    btn.disabled = on;
    btn.textContent = on ? label : btn.dataset.label;
  }

  function inviteLink(code) {
    return location.origin + location.pathname.replace(/index\.html$/, '') + '?join=' + code;
  }

  function showLobby(info) {
    lobbyInfo = info || null;
    $('lobby').hidden = !info;
    if (ui.menuMode === 'online') $('onlineSetup').hidden = !!info;
    if (info) {
      $('lobbyCode').textContent = info.code;
      $('lobbySide').textContent = info.side === 'w' ? 'White' : 'Black';
    }
  }

  function openSession(info) {
    if (net) net.stop();
    store(ONLINE_KEY, { code: info.code, token: info.token, side: info.side });
    net = new FFOnline.Session(info, { onView: onView, onStatus: onNetStatus });
    net.start();
  }

  $('createBtn').onclick = function () {
    var btn = this;
    onlineError('');
    busy(btn, true, 'Creating...');
    saveName($('createName').value);
    FFOnline.call('create', { color: settings.onlineColor || 'w', name: settings.playerName || '' }).then(function (r) {
      busy(btn, false);
      var info = { code: r.code, token: r.token, side: r.side };
      showLobby(info);
      openSession(info);
    }, function (e) {
      busy(btn, false);
      onlineError(e.message);
    });
  };

  function joinGame(code, token) {
    var btn = $('joinBtn');
    onlineError('');
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) { onlineError('Enter the 6-character code your friend sent you.'); return; }
    busy(btn, true, 'Joining...');
    if (!token) saveName($('joinName').value);
    FFOnline.call('join', { code: code, token: token || '', name: settings.playerName || '' }).then(function (r) {
      busy(btn, false);
      var info = { code: r.code, token: r.token, side: r.side };
      openSession(info);
      if (r.view.opponent.joined) startOnlineGame(info, r.view);
      else showLobby(info); // rejoining a game the friend has not joined yet
    }, function (e) {
      busy(btn, false);
      if (token) drop(ONLINE_KEY);
      $('resumeOnlineBtn').hidden = !load(ONLINE_KEY);
      onlineError(e.message);
    });
  }
  $('joinBtn').onclick = function () { joinGame($('joinCode').value); };
  $('joinCode').addEventListener('input', function () {
    var v = this.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (this.value !== v) this.value = v;
  });
  $('joinCode').addEventListener('keydown', function (e) { if (e.key === 'Enter') joinGame(this.value); });
  $('resumeOnlineBtn').onclick = function () {
    var s = load(ONLINE_KEY);
    if (s) joinGame(s.code, s.token);
  };
  $('lobbyCancel').onclick = function () {
    if (net) net.stop();
    net = null;
    drop(ONLINE_KEY);
    showLobby(false);
    setMenuMode('online');
  };

  function copyText(text, btn) {
    var done = function () {
      var old = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(function () { btn.textContent = old; }, 1400);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    ta.remove();
  }
  $('copyCode').onclick = function () { if (lobbyInfo) copyText(lobbyInfo.code, this); };
  $('copyLink').onclick = function () { if (lobbyInfo) copyText(inviteLink(lobbyInfo.code), this); };

  function startOnlineGame(info, view) {
    showLobby(false);
    var human = info.side === 'w' ? 1 : -1;
    var online = { code: info.code, side: info.side, gameNo: view.game, opp: view.opponent, drawOffer: view.drawOffer, rematch: view.rematch, names: view.names, pending: 0 };
    try {
      newGame(human, null, view.moves, online);
    } catch (err) {
      hint('This game could not be loaded.');
      return;
    }
    sfx('start');
    applyServerState(view, true);
  }

  function onNetStatus(kind, msg) {
    var before = ui.net;
    ui.net = kind === 'ok' ? 'ok' : kind === 'retry' ? 'Reconnecting...' : (msg || 'This game is no longer available.');
    if (kind === 'gone') {
      drop(ONLINE_KEY);
      if (lobbyInfo) { showLobby(false); setMenuMode('online'); onlineError(ui.net); }
    }
    if (game && game.online && before !== ui.net) renderStatus();
  }

  function onView(view) {
    // still in the lobby: start once the friend arrives
    if (!game || !game.online) {
      if (lobbyInfo && view.opponent.joined) startOnlineGame(lobbyInfo, view);
      return;
    }
    if (view.game !== game.online.gameNo) { // a rematch started: colours are swapped
      $('endModal').hidden = true;
      closeConfirm();
      startOnlineGame({ code: view.code, token: net.token, side: view.you }, view);
      return;
    }
    applyServerState(view, false);
  }

  function applyServerState(view, fresh) {
    var o = game.online, local = game.history.length, remote = view.moves.length;
    o.opp = view.opponent;
    o.rematch = view.rematch;
    o.names = view.names || o.names;

    // moves: append what is new, ignore our own move until the server confirms it, rebuild if out of step
    var prefixOk = true;
    for (var i = 0; i < Math.min(local, remote); i++) if (game.history[i].m !== view.moves[i]) { prefixOk = false; break; }
    if (!prefixOk || remote < local - o.pending) {
      rebuildOnline(view);
      return;
    }
    if (remote > local) {
      var ok = true;
      if (remote - local > 1) { // caught up after being away: apply quietly, animate the last one
        try { for (var j = local; j < remote - 1; j++) applyMove(view.moves[j]); } catch (e) { ok = false; }
        if (ok) refresh();
      }
      if (ok) ok = play(view.moves[remote - 1], true);
      if (!ok) { hint("Your friend's game sent a move this board does not allow. Reloading the game."); rebuildOnline(view); return; }
    }

    // draw offers
    var hadOffer = o.drawOffer;
    o.drawOffer = view.drawOffer;
    var them = o.side === 'w' ? 'b' : 'w';
    if (view.drawOffer === them && hadOffer !== them && !game.result) {
      sfx('ping');
      confirmBox(OppName() + ' offers a draw', function () {
        net.send('draw', { op: 'accept' }).catch(function (e) { hint(e.message); });
      }, { text: 'Accept and the game ends in a draw.', yes: 'Accept draw', no: 'Decline', onNo: function () {
        net.send('draw', { op: 'decline' }).catch(function () {});
      } });
    } else if (hadOffer === them && view.drawOffer !== them) {
      if ($('confirmTitle').textContent.indexOf('offers a draw') >= 0) closeConfirm();
    } else if (hadOffer === o.side && view.drawOffer === null && !view.result && !fresh) {
      if (remote === local) hint(OppName() + ' declined the draw.');
    }

    // results decided on the server (resign, agreed draw)
    if (view.result && (!game.result || game.result.reason !== view.result.reason)) {
      var w = view.result.winner === 'w' ? 1 : view.result.winner === 'b' ? -1 : 0;
      if (!game.result || view.result.reason === 'resign' || view.result.reason === 'agreed') {
        game.result = { winner: w, reason: view.result.reason };
        render();
        if (!fresh || $('endModal').hidden) setTimeout(showEnd, 200);
        return;
      }
    }
    if (game.result && view.rematch.them && !view.rematch.you && !fresh) sfx('ping');
    updateEndButtons();
    render();
  }

  function rebuildOnline(view) {
    var info = { code: view.code, token: net.token, side: view.you };
    startOnlineGame(info, view);
  }

  function sendMove(m, ply) {
    var o = game.online;
    o.pending++;
    net.send('move', { move: m, ply: ply }).then(function () {
      o.pending = Math.max(0, o.pending - 1);
    }, function (e) {
      o.pending = Math.max(0, o.pending - 1);
      hint(e.message === 'out_of_sync' ? 'Getting back in step with your friend...' : e.message);
      net.resync();
    });
  }

  function requestRematch() {
    if (!net) return;
    $('endAgain').disabled = true;
    net.send('rematch').then(function () { updateEndButtons(); render(); }, function (e) { hint(e.message); updateEndButtons(); });
  }

  function leaveOnline() {
    if (net) net.stop();
    if (game && game.result) drop(ONLINE_KEY); // finished games are not offered for rejoining
  }

  /* ---------------- appearance ---------------- */
  var BOARDS = [
    { id: 'wood', name: 'Wood', light: '#f0d9b5', dark: '#b58863' },
    { id: 'green', name: 'Green', light: '#ebecd0', dark: '#739552' },
    { id: 'bw', name: 'B & W', light: '#f2f2f2', dark: '#8b8b8b' },
    { id: 'blue', name: 'Ice', light: '#dee3e6', dark: '#8ca2ad' },
    { id: 'coral', name: 'Coral', light: '#f6e7da', dark: '#d4876b' },
    { id: 'purple', name: 'Lilac', light: '#e8e0f2', dark: '#8f78b4' },
    { id: 'midnight', name: 'Midnight', light: '#a7b1c2', dark: '#4c5a73' },
    { id: 'walnut', name: 'Walnut', light: '#d9b98d', dark: '#7a4f2f' }
  ];
  var PIECE_SETS = [
    { id: 'cburnett', name: 'Classic', by: 'Colin M.L. Burnett (GPLv2+)' },
    { id: 'merida', name: 'Merida', by: 'Armando Hernandez Marroquin (GPLv2+)' },
    { id: 'chessnut', name: 'Chessnut', by: 'Alexis Luengas (Apache 2.0)' },
    { id: 'fantasy', name: 'Fantasy', by: 'Maurizio Monge (MIT)' },
    { id: 'spatial', name: 'Spatial', by: 'Maurizio Monge (MIT)' },
    { id: 'papercut', name: 'Papercut', by: 'Nikolay Anzarov (CC BY 4.0)' },
    { id: 'toy', name: 'Toy', by: 'RhosGFX (CC0)' }
  ];
  var ANIMS = [
    { key: 'animDrop', name: 'Drops', sub: 'Pieces parachute onto the board' },
    { key: 'animCapture', name: 'Captures', sub: 'Captured pieces burst off the board' },
    { key: 'animSlide', name: 'Moves', sub: 'Pieces slide between squares' }
  ];
  var TOGGLES = ANIMS.concat([{ key: 'sound', name: 'Sound effects', sub: 'Wooden clicks, captures, check and game chimes' }]);
  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  settings.mode = settings.mode || 'auto';
  if (!BOARDS.some(function (b) { return b.id === settings.board; })) settings.board = 'wood';
  if (!PIECE_SETS.some(function (b) { return b.id === settings.pieces; })) settings.pieces = 'cburnett';
  ANIMS.forEach(function (a) { if (typeof settings[a.key] !== 'boolean') settings[a.key] = !reduceMotion; });
  if (typeof settings.sound !== 'boolean') settings.sound = true;
  settings.onlineColor = settings.onlineColor || 'w';

  var darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function isDark() { return settings.mode === 'dark' || (settings.mode === 'auto' && !!darkQuery && darkQuery.matches); }

  function applyAppearance() {
    var root = document.documentElement, dark = isDark();
    root.setAttribute('data-ui', dark ? 'dark' : 'light');
    root.setAttribute('data-board', settings.board);
    root.setAttribute('data-pieces', settings.pieces);
    document.querySelectorAll('.sound-toggle').forEach(function (b) {
    b.onclick = function () { settings.sound = !settings.sound; saveLook(); if (settings.sound) sfx('move'); };
  });
  document.querySelectorAll('.theme-toggle').forEach(function (b) {
      b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      b.title = dark ? 'Light mode' : 'Dark mode';
    });
    if (window.FFSound) window.FFSound.setEnabled(settings.sound);
    document.querySelectorAll('.sound-toggle').forEach(function (b) {
      b.classList.toggle('is-muted', !settings.sound);
      b.setAttribute('aria-label', settings.sound ? 'Mute sounds' : 'Turn sounds on');
      b.title = settings.sound ? 'Sound on' : 'Sound off';
    });
    var set = PIECE_SETS.filter(function (p) { return p.id === settings.pieces; })[0];
    $('pieceCredit').textContent = 'Pieces: ' + set.name + ' by ' + set.by + '.';
    syncControls();
  }
  function saveLook() { store(SETTINGS_KEY, settings); applyAppearance(); }

  if (darkQuery) {
    var onScheme = function () { if (settings.mode === 'auto') applyAppearance(); };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onScheme); else darkQuery.addListener(onScheme);
  }
  document.querySelectorAll('.theme-toggle').forEach(function (b) {
    b.onclick = function () { settings.mode = isDark() ? 'light' : 'dark'; saveLook(); };
  });

  document.querySelectorAll('[data-appearance]').forEach(function (box) {
    box.innerHTML =
      '<div class="field"><span class="field-label">Board</span><div class="swatches boards"></div></div>' +
      '<div class="field"><span class="field-label">Pieces</span><div class="swatches sets"></div></div>' +
      '<div class="field"><span class="field-label">Animations and sound</span><div class="toggles"></div></div>';
    var boards = box.querySelector('.boards'), sets = box.querySelector('.sets'), toggles = box.querySelector('.toggles');
    BOARDS.forEach(function (b) {
      var btn = document.createElement('button');
      btn.className = 'swatch';
      btn.dataset.board = b.id;
      btn.title = b.name;
      btn.innerHTML = '<i></i><span></span>';
      btn.firstChild.style.background = 'conic-gradient(' + b.dark + ' 0 25%, ' + b.light + ' 0 50%, ' + b.dark + ' 0 75%, ' + b.light + ' 0)';
      btn.lastChild.textContent = b.name;
      btn.onclick = function () { settings.board = b.id; saveLook(); };
      boards.appendChild(btn);
    });
    PIECE_SETS.forEach(function (ps) {
      var btn = document.createElement('button');
      btn.className = 'swatch set';
      btn.dataset.pieces = ps.id;
      btn.title = ps.name + ' by ' + ps.by;
      btn.innerHTML = '<i><b></b><b></b></i><span></span>';
      btn.querySelectorAll('b')[0].style.backgroundImage = 'url("assets/pieces/' + ps.id + '/wN.svg")';
      btn.querySelectorAll('b')[1].style.backgroundImage = 'url("assets/pieces/' + ps.id + '/bN.svg")';
      btn.lastChild.textContent = ps.name;
      btn.onclick = function () { settings.pieces = ps.id; saveLook(); if (game) render(); };
      sets.appendChild(btn);
    });
    TOGGLES.forEach(function (a) {
      var row = document.createElement('label');
      row.className = 'toggle';
      row.innerHTML = '<span class="toggle-text"><b></b><small></small></span><input type="checkbox"><span class="switch" aria-hidden="true"></span>';
      row.querySelector('b').textContent = a.name;
      row.querySelector('small').textContent = a.sub;
      var input = row.querySelector('input');
      input.dataset.anim = a.key;
      input.onchange = function () { settings[a.key] = input.checked; saveLook(); if (a.key === 'sound' && input.checked) sfx('move'); };
      toggles.appendChild(row);
    });
  });

  function syncControls() {
    document.querySelectorAll('.seg').forEach(function (seg) {
      seg.querySelectorAll('button').forEach(function (x) { x.classList.toggle('is-on', x.dataset.value === settings[seg.dataset.name]); });
    });
    document.querySelectorAll('.swatch[data-board]').forEach(function (x) { x.classList.toggle('is-on', x.dataset.board === settings.board); });
    document.querySelectorAll('.swatch[data-pieces]').forEach(function (x) { x.classList.toggle('is-on', x.dataset.pieces === settings.pieces); });
    document.querySelectorAll('input[data-anim]').forEach(function (x) { x.checked = !!settings[x.dataset.anim]; });
  }

  document.querySelectorAll('.seg').forEach(function (seg) {
    var name = seg.dataset.name;
    seg.querySelectorAll('button').forEach(function (b) {
      b.onclick = function () { settings[name] = b.dataset.value; saveLook(); };
    });
  });
  applyAppearance();

  function closeLook() { $('lookModal').hidden = true; }
  function closeAbout() { $('aboutModal').hidden = true; }
  $('aboutBtn').onclick = function () { $('aboutModal').hidden = false; $('aboutDone').focus(); };
  $('aboutClose').onclick = closeAbout;
  $('aboutDone').onclick = closeAbout;
  $('aboutModal').addEventListener('pointerdown', function (e) { if (e.target === $('aboutModal')) closeAbout(); });
  $('lookBtn').onclick = function () { $('lookModal').hidden = false; };
  $('lookClose').onclick = closeLook;
  $('lookDone').onclick = closeLook;
  $('lookModal').addEventListener('pointerdown', function (e) { if (e.target === $('lookModal')) closeLook(); });

  function startFromSettings() {
    var human = settings.color === 'w' ? 1 : settings.color === 'b' ? -1 : (Math.random() < 0.5 ? 1 : -1);
    drop(SAVE_KEY);
    sfx('start');
    newGame(human, settings.level, []);
  }
  $('startBtn').onclick = startFromSettings;

  $('resumeBtn').onclick = function () {
    var saved = load(SAVE_KEY);
    if (!saved) return;
    try {
      newGame(saved.human, saved.level, saved.moves);
    } catch (err) {
      drop(SAVE_KEY);
      goMenu();
    }
  };

  ui.menuMode = 'cpu';
  goMenu();
  setMenuMode('cpu');
  (function () {
    var m = /[?&]join=([A-Za-z0-9]{6})/.exec(location.search);
    if (!m) return;
    setMenuMode('online');
    $('joinCode').value = m[1].toUpperCase();
    if (history.replaceState) history.replaceState(null, '', location.pathname);
    var saved = load(ONLINE_KEY);
    joinGame(m[1], saved && saved.code === m[1].toUpperCase() ? saved.token : '');
  })();
})();
