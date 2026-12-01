/* Runs the computer opponent off the main thread so the page never freezes. */
importScripts('rules.js', 'engine.js');

self.onmessage = function (e) {
  var st = self.FF.fromJSON(e.data.state);
  var result = self.FFEngine.search(st, e.data.level);
  self.postMessage({ id: e.data.id, move: result.move, score: result.score, depth: result.depth, nodes: result.nodes });
};
