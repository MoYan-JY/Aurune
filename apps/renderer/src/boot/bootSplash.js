// SPDX-License-Identifier: GPL-3.0-only

/**
 * Starts the opening before anything else is loaded, and closes it when the application says so.
 * Classic script, placed in index.html by bootSplashPlugin.ts; `__BOOT_SPLASH_WORKER__` is the text of the worker.
 * Without WebGL2 or for people who prefer less motion, the plain mark in index.html is shown instead.
 */
(function () {
  var splash = document.getElementById('mh-boot-splash');
  if (!splash || document.documentElement.dataset.overlay || location.hash.length > 1) return;
  var dismissPlain = window.__mhDismissSplash;
  if (
    !window.Worker ||
    !HTMLCanvasElement.prototype.transferControlToOffscreen ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return;
  var worker = null;
  var url = '';
  var canvas = document.createElement('canvas');
  canvas.className = 'mh-splash-stage';
  canvas.setAttribute('aria-hidden', 'true');
  var measure = function () {
    return { w: Math.max(1, innerWidth), h: Math.max(1, innerHeight), dpr: Math.min(2, devicePixelRatio || 1) };
  };
  var onSize = function () {
    if (worker) worker.postMessage({ type: 'size', size: measure() });
  };
  // Lets the story finish, but never keeps the application waiting for longer than this
  var spare = 2000;
  var postpone = function (ms) {
    var more = Math.max(0, Math.min(spare, ms));
    spare -= more;
    window.__mhSplashStartTs += more;
  };
  var end = function () {
    removeEventListener('resize', onSize);
    if (worker) worker.terminate();
    worker = null;
    if (url) URL.revokeObjectURL(url);
    url = '';
    canvas.remove();
  };
  var plain = function () {
    end();
    splash.classList.remove('mh-staged');
  };
  try {
    url = URL.createObjectURL(new Blob([__BOOT_SPLASH_WORKER__], { type: 'text/javascript' }));
    worker = new Worker(url);
    splash.insertBefore(canvas, splash.firstChild);
    splash.classList.add('mh-staged');
    var surface = canvas.transferControlToOffscreen();
    worker.onerror = plain;
    worker.onmessage = function (ev) {
      if (ev.data.type === 'failed') plain();
      else if (ev.data.type === 'gone') end();
      else if (ev.data.type === 'started') {
        // The time on screen counts from the first picture, not from the first byte
        postpone(ev.data.at - performance.timeOrigin - window.__mhSplashStartTs);
      } else if (ev.data.type === 'held') postpone(ev.data.ms);
    };
    var link = new MessageChannel();
    worker.postMessage(
      { type: 'start', canvas: surface, size: measure(), port: link.port1, openedAt: performance.timeOrigin + performance.now() },
      [surface, link.port1]
    );
    new Worker(url).postMessage({ type: 'subtitle', port: link.port2 }, [link.port2]);
    addEventListener('resize', onSize);
    window.__mhSplashWorker = worker;
    window.__mhDismissSplash = function () {
      window.__mhDismissSplash = dismissPlain;
      window.__mhSplashWorker = undefined;
      // The application is drawn behind the curtain first, so that the way through the mark does not stutter
      document.body.classList.remove('mh-booting');
      setTimeout(function () {
        if (worker) worker.postMessage({ type: 'leave' });
        setTimeout(end, 1600);
        dismissPlain();
      }, 260);
    };
  } catch (err) {
    plain();
  }
})();
