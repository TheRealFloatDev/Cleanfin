/* Cleanfin TV polyfills (webOS 5 / Chromium 68, older Tizen). Prepended to the
   TV bundles by vite.config.ts; must stay ES5 and side-effect free on newer
   engines. See apps/tv/README.md ("Older engines"). */
(function (g) {
  if (typeof g.globalThis === 'undefined') g.globalThis = g; /* Chromium 71 */
  if (typeof g.queueMicrotask !== 'function') {
    /* Chromium 71 */
    g.queueMicrotask = function (callback) {
      Promise.resolve()
        .then(callback)
        .catch(function (error) {
          setTimeout(function () {
            throw error;
          }, 0);
        });
    };
  }
  var proto = Array.prototype;
  function flatten(target, source, depth) {
    for (var i = 0; i < source.length; i++) {
      if (!(i in source)) continue;
      var item = source[i];
      if (depth > 0 && Array.isArray(item)) flatten(target, item, depth - 1);
      else target.push(item);
    }
    return target;
  }
  if (typeof proto.flat !== 'function') {
    /* Chromium 69 */
    Object.defineProperty(proto, 'flat', {
      configurable: true,
      writable: true,
      value: function (depth) {
        var d = depth === undefined ? 1 : Number(depth) || 0;
        return flatten([], this, d);
      },
    });
  }
  if (typeof proto.flatMap !== 'function') {
    /* Chromium 69 */
    Object.defineProperty(proto, 'flatMap', {
      configurable: true,
      writable: true,
      value: function (callback, thisArg) {
        return flatten([], proto.map.call(this, callback, thisArg), 1);
      },
    });
  }
})(typeof self !== 'undefined' ? self : this);
