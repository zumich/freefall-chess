/*
 * Freefall Chess: talks to api/game.php for online games.
 * A Session keeps one long-poll open at a time and hands every newer view of the game
 * to onView. Sending a move, resigning, etc. go through session.send().
 */
(function (root) {
  'use strict';
  var API = 'api/game.php';

  function call(action, data, signal) {
    var body = JSON.stringify(Object.assign({ action: action }, data || {}));
    return fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body,
      cache: 'no-store',
      signal: signal
    }).then(function (r) {
      return r.json().catch(function () {
        throw { status: r.status, message: 'The game server is not available on this site.' };
      }).then(function (j) {
        if (!r.ok || !j.ok) throw { status: r.status, message: (j && j.error) || 'Server error' };
        return j;
      });
    }, function (e) {
      if (e && e.name === 'AbortError') throw e;
      throw { network: true, message: 'Cannot reach the game server.' };
    });
  }

  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }

  /* info: { code, token, side }  handlers: { onView(view), onStatus(kind, message) } */
  function Session(info, handlers) {
    this.code = info.code;
    this.token = info.token;
    this.side = info.side;
    this.version = 0;
    this.active = false;
    this.ctrl = null;
    this.h = handlers;
  }

  Session.prototype.accept = function (view) {
    if (!view || view.version < this.version) return; // an older answer that arrived late
    this.version = view.version;
    this.h.onView(view);
  };

  Session.prototype.start = function () {
    if (this.active) return;
    this.active = true;
    var self = this, backoff = 1000;
    (function loop() {
      if (!self.active) return;
      self.ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      call('poll', { code: self.code, token: self.token, since: self.version, wait: 20 }, self.ctrl && self.ctrl.signal)
        .then(function (view) {
          backoff = 1000;
          self.h.onStatus('ok');
          self.accept(view);
          loop();
        }, function (e) {
          if (!self.active || (e && e.name === 'AbortError')) return;
          if (e.status === 403 || e.status === 404 || e.status === 400) {
            self.active = false;
            self.h.onStatus('gone', e.message);
            return;
          }
          self.h.onStatus('retry', e.message);
          sleep(backoff).then(loop);
          backoff = Math.min(backoff * 2, 10000);
        });
    })();
  };

  /* Ask for the whole game again, e.g. after getting out of step. */
  Session.prototype.resync = function () {
    var self = this;
    this.version = 0;
    if (this.ctrl) this.ctrl.abort();
    this.active = false;
    setTimeout(function () { self.start(); }, 0);
  };

  Session.prototype.stop = function () {
    this.active = false;
    if (this.ctrl) this.ctrl.abort();
  };

  /* Send an action; retries a few times if the network drops. */
  Session.prototype.send = function (action, data, tries) {
    var self = this;
    tries = tries === undefined ? 4 : tries;
    return call(action, Object.assign({ code: this.code, token: this.token }, data || {}))
      .then(function (view) { self.accept(view); return view; }, function (e) {
        if (e.network && tries > 0) return sleep(1200).then(function () { return self.send(action, data, tries - 1); });
        throw e;
      });
  };

  root.FFOnline = { call: call, Session: Session };
})(typeof self !== 'undefined' ? self : this);
