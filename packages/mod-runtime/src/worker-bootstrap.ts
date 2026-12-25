// SPDX-License-Identifier: GPL-3.0-only

/**
 * Generates the isolated Web Worker bootstrap source for an Aurune Mod v2.x script.
 * Security & CSP guarantees inside the Worker:
 * - ZERO `eval` / ZERO `new Function` — 100% compatible with strict CSP (`script-src 'self' blob:`, NO `'unsafe-eval'`)
 * - Zero DOM, zero window/document, zero Node.js, zero localStorage, zero cookies
 * - Unconfigurably blocks `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `indexedDB`,
 *   `postMessage`, `Worker`, `SharedWorker`, `BroadcastChannel`, `caches`, `WebTransport`, `FileReaderSync`,
 *   `navigator.sendBeacon`, and `navigator.storage` — on `self` AND on its prototypes, where browsers actually
 *   define most of them (otherwise `Object.getPrototypeOf(self).fetch` would still reach the network)
 * - Separate lexical closure isolates internal RPC/postMessage internals from user Mod code
 * - Supports ESM-style `export default`, `export { X as default }`, CommonJS `module.exports`, or `defineAuruneMod({...})`
 */
export function buildModWorkerBootstrapSource(modId: string, scriptCode: string): string {
  // Line-anchored import stripping (never strips code after a comment containing the word "import")
  const normalizedUserCode = scriptCode
    .replace(/^[ \t]*import\s+[^;\n]*?from\s+['"]@aurune\/mod-sdk['"];?[ \t]*$/gm, '')
    .replace(/^[ \t]*import\s*\{[\s\S]*?\}\s*from\s+['"]@aurune\/mod-sdk['"];?[ \t]*$/gm, '')
    .replace(
      /^[ \t]*export\s*\{\s*([A-Za-z_$][A-Za-z0-9_$]*)\s+as\s+default\s*\};?[ \t]*$/gm,
      'module.exports = $1;'
    )
    .replace(/(^|[;\n])[ \t]*export\s+default\s+/g, '$1module.exports = ');

  const safeModId = JSON.stringify(modId);

  return `
"use strict";
(function () {
  const MOD_ID = ${safeModId};
  const _post = self.postMessage.bind(self);

  // Strip direct network / worker-spawning / storage / raw-message globals so Mod MUST use permission-gated ctx APIs
  const blockedApi = function (name) {
    return function () {
      throw new Error("Aurune Mod Sandbox: direct " + name + " is blocked. Use ctx APIs with declared permissions.");
    };
  };
  // Replaces a global on the object itself and wherever its prototype chain defines it
  const lockDown = function (target, name, value) {
    const lock = function (obj) {
      try { Object.defineProperty(obj, name, { value: value, configurable: false, writable: false }); } catch (_) {}
    };
    for (let p = Object.getPrototypeOf(target); p; p = Object.getPrototypeOf(p)) {
      if (Object.prototype.hasOwnProperty.call(p, name)) lock(p);
    }
    lock(target);
  };
  const blockedCtors = [
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "EventSource",
    "importScripts",
    "postMessage",
    "Worker",
    "SharedWorker",
    "BroadcastChannel",
    "WebTransport",
    "WebSocketStream",
    "FileReaderSync",
    "FontFace",
    "Notification",
    "webkitRequestFileSystem",
    "webkitRequestFileSystemSync",
    "webkitResolveLocalFileSystemURL",
    "webkitResolveLocalFileSystemSyncURL"
  ];
  for (let i = 0; i < blockedCtors.length; i++) {
    const name = blockedCtors[i];
    lockDown(self, name, blockedApi(name));
  }
  const blockedValues = ["indexedDB", "caches", "fonts"];
  for (let i = 0; i < blockedValues.length; i++) {
    const name = blockedValues[i];
    lockDown(self, name, undefined);
  }
  try {
    if (typeof self.navigator === "object" && self.navigator) {
      if ("sendBeacon" in self.navigator) {
        lockDown(self.navigator, "sendBeacon", blockedApi("navigator.sendBeacon"));
      }
      if ("storage" in self.navigator) {
        lockDown(self.navigator, "storage", undefined);
      }
    }
  } catch (_) {}

  // Throttled console log capture for diagnostics drawer
  let _logWindowStart = Date.now();
  let _logWindowCount = 0;
  function formatLogArg(arg) {
    if (typeof arg === "string") return arg;
    if (arg instanceof Error) return arg.message || String(arg);
    try { return JSON.stringify(arg); } catch (_) { return String(arg); }
  }
  function emitLog(level, args) {
    const now = Date.now();
    if (now - _logWindowStart >= 1000) {
      _logWindowStart = now;
      _logWindowCount = 0;
    }
    if (_logWindowCount >= 12) return;
    _logWindowCount += 1;
    const parts = [];
    for (let i = 0; i < args.length; i++) parts.push(formatLogArg(args[i]));
    const message = parts.join(" ").slice(0, 400);
    if (message) {
      try { _post({ kind: "mod:log", level: level, message: message, ts: now }); } catch (_) {}
    }
  }
  try {
    const origLog = console.log ? console.log.bind(console) : null;
    const origWarn = console.warn ? console.warn.bind(console) : null;
    const origError = console.error ? console.error.bind(console) : null;
    console.log = function () { emitLog("log", arguments); if (origLog) origLog.apply(console, arguments); };
    console.warn = function () { emitLog("warn", arguments); if (origWarn) origWarn.apply(console, arguments); };
    console.error = function () { emitLog("error", arguments); if (origError) origError.apply(console, arguments); };
  } catch (_) {}

  let _rpcSeq = 1;
  const _pendingHostCalls = new Map();
  const _eventListeners = new Map();
  let _modDef = null;
  let _manifest = null;
  let _config = {};

  function callHost(method, params) {
    return new Promise(function (resolve, reject) {
      const id = _rpcSeq++;
      const reqTimeout =
        method === "net:fetch" && params && typeof params.timeoutMs === "number"
          ? Math.min(28000, Math.max(6000, params.timeoutMs + 2500))
          : 6000;
      const timer = setTimeout(function () {
        _pendingHostCalls.delete(id);
        reject(new Error("Host RPC timeout: " + method));
      }, reqTimeout);
      _pendingHostCalls.set(id, {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      });
      _post({ kind: "mod:rpc", id: id, method: method, params: params });
    });
  }

  // Ergonomic Liquid Glass 4.0 Declarative UI builder helpers injected as global 'ui'
  const uiHelpers = {
    card: function (props, children) { return Object.assign({ type: "card", children: children || [] }, props || {}); },
    stack: function (props, children) { return Object.assign({ type: "stack", children: children || [] }, props || {}); },
    row: function (children, gap) { return { type: "stack", direction: "horizontal", gap: gap == null ? 8 : gap, align: "center", wrap: true, children: children || [] }; },
    grid: function (columns, children, gap) { return { type: "grid", columns: columns || 2, gap: gap == null ? 8 : gap, children: children || [] }; },
    text: function (value, variant) { return { type: "text", value: String(value == null ? "" : value), variant: variant || "body" }; },
    badge: function (label, tone) { return { type: "badge", label: String(label || ""), tone: tone || "accent" }; },
    stat: function (label, value, hint) { return { type: "stat", label: String(label || ""), value: String(value == null ? "" : value), hint: hint }; },
    button: function (label, actionId, opts) { return Object.assign({ type: "button", label: String(label || ""), actionId: String(actionId || "") }, opts || {}); },
    toggle: function (label, checked, actionId, description) { return { type: "toggle", label: String(label || ""), checked: Boolean(checked), actionId: String(actionId || ""), description: description }; },
    slider: function (label, value, min, max, actionId, opts) { return Object.assign({ type: "slider", label: String(label || ""), value: Number(value) || 0, min: Number(min) || 0, max: Number(max) || 100, actionId: String(actionId || "") }, opts || {}); },
    select: function (label, value, options, actionId) { return { type: "select", label: String(label || ""), value: String(value || ""), options: options || [], actionId: String(actionId || "") }; },
    input: function (value, actionId, opts) { return Object.assign({ type: "input", value: String(value || ""), actionId: String(actionId || "") }, opts || {}); },
    progress: function (value, max, label) { return { type: "progress", value: Number(value) || 0, max: Number(max) || 100, label: label }; },
    list: function (items, emptyText) { return { type: "list", items: items || [], emptyText: emptyText }; },
    image: function (src, opts) { return Object.assign({ type: "image", src: String(src || "") }, opts || {}); },
    link: function (label, url, variant) { return { type: "link", label: String(label || ""), url: String(url || ""), variant: variant || "accent" }; },
    tabs: function (tabs, activeId, actionId) { return { type: "tabs", tabs: tabs || [], activeId: String(activeId || ""), actionId: String(actionId || "") }; },
    divider: function () { return { type: "divider" }; },
    canvas2d: function (height, commands, width) { return { type: "canvas_2d", height: Number(height) || 100, width: width, commands: commands || [] }; }
  };

  function defineAuruneMod(def) {
    return def;
  }

  const ctx = {
    get modId() { return MOD_ID; },
    get manifest() { return _manifest; },
    get config() { return _config; },
    host: {
      getInfo: function () { return callHost("host:getInfo", {}); }
    },
    ui: Object.assign({
      updateSlot: function (slotId, node, title) {
        return callHost("ui:updateSlot", { slotId: slotId, node: node, title: title });
      },
      clearSlot: function (slotId) {
        return callHost("ui:clearSlot", { slotId: slotId });
      },
      toast: function (message, tone) {
        return callHost("ui:toast", { message: String(message || ""), tone: tone || "info" });
      },
      copyText: function (text) {
        return callHost("ui:copyText", { text: String(text == null ? "" : text) });
      }
    }, uiHelpers),
    player: {
      getState: function () { return callHost("player:getState", {}); },
      getLyrics: function () { return callHost("player:getLyrics", {}); },
      getQueue: function () { return callHost("player:getQueue", {}); },
      play: function () { return callHost("player:control", { command: "play" }); },
      pause: function () { return callHost("player:control", { command: "pause" }); },
      toggle: function () { return callHost("player:control", { command: "toggle" }); },
      next: function () { return callHost("player:control", { command: "next" }); },
      prev: function () { return callHost("player:control", { command: "prev" }); },
      seek: function (sec) { return callHost("player:control", { command: "seek", value: Number(sec) || 0 }); },
      playTrack: function (candidate, opts) { return callHost("player:playTrack", { candidate: candidate, opts: opts || {} }); },
      playQueue: function (candidates, startIndex) { return callHost("player:playQueue", { candidates: candidates || [], startIndex: Number(startIndex) || 0 }); },
      enqueue: function (candidate) { return callHost("player:enqueue", { candidate: candidate }); }
    },
    library: {
      search: function (keyword) { return callHost("library:search", { keyword: String(keyword || "") }); },
      getPlaylists: function () { return callHost("library:getPlaylists", {}); },
      importTracks: function (playlistName, tracks) {
        return callHost("library:importTracks", { playlistName: String(playlistName || ""), tracks: tracks || [] });
      }
    },
    audioFx: {
      registerPreset: function (preset) { return callHost("audioFx:registerPreset", { preset: preset }); },
      applyPreset: function (presetId) { return callHost("audioFx:applyPreset", { presetId: String(presetId || "") }); }
    },
    storage: {
      get: function (key) { return callHost("storage:get", { key: String(key || "") }); },
      set: function (key, value) { return callHost("storage:set", { key: String(key || ""), value: value }); },
      remove: function (key) { return callHost("storage:remove", { key: String(key || "") }); },
      keys: function () { return callHost("storage:keys", {}); }
    },
    net: {
      fetch: function (url, opts) {
        return callHost("net:fetch", Object.assign({ url: String(url || "") }, opts || {}));
      }
    },
    events: {
      on: function (eventName, handler) {
        if (typeof handler !== "function") return function () {};
        if (!_eventListeners.has(eventName)) _eventListeners.set(eventName, new Set());
        _eventListeners.get(eventName).add(handler);
        return function () {
          var set = _eventListeners.get(eventName);
          if (set) set.delete(handler);
        };
      }
    }
  };

  const _hostMessageHandler = async function (ev) {
    const msg = ev && ev.data;
    if (!msg || typeof msg !== "object") return;

    if (msg.kind === "host:rpc:result") {
      const pending = _pendingHostCalls.get(msg.id);
      if (pending) {
        _pendingHostCalls.delete(msg.id);
        if (msg.ok) pending.resolve(msg.result);
        else pending.reject(new Error(msg.error || "Host RPC failed"));
      }
      return;
    }

    if (msg.kind === "host:event") {
      if (msg.event === "config:changed" && msg.payload && typeof msg.payload === "object") {
        _config = msg.payload;
        if (_modDef && typeof _modDef.onConfigChanged === "function") {
          try { await _modDef.onConfigChanged(ctx, _config); } catch (e) {
            _post({ kind: "mod:error", error: String(e && e.message ? e.message : e) });
          }
        }
      }
      const handlers = _eventListeners.get(msg.event);
      if (handlers) {
        for (const fn of Array.from(handlers)) {
          try { await fn(msg.payload); } catch (e) {
            _post({ kind: "mod:error", error: String(e && e.message ? e.message : e) });
          }
        }
      }
      return;
    }

    if (msg.kind === "host:rpc") {
      const id = msg.id;
      try {
        let result = null;
        if (msg.method === "lifecycle:ping") {
          result = { pong: true, ts: Date.now() };
        } else if (msg.method === "lifecycle:activate") {
          _manifest = msg.params && msg.params.manifest ? msg.params.manifest : null;
          _config = msg.params && msg.params.config ? msg.params.config : {};
          if (_modDef && typeof _modDef.onActivate === "function") {
            result = await _modDef.onActivate(ctx);
          }
        } else if (msg.method === "lifecycle:deactivate") {
          if (_modDef && typeof _modDef.onDeactivate === "function") {
            result = await _modDef.onDeactivate(ctx);
          }
        } else if (msg.method === "ui:action") {
          if (_modDef && typeof _modDef.onAction === "function") {
            result = await _modDef.onAction(ctx, msg.params || {});
          }
        } else if (msg.method === "command:run") {
          if (_modDef && typeof _modDef.onCommand === "function") {
            result = await _modDef.onCommand(ctx, msg.params || {});
          } else if (_modDef && typeof _modDef.onAction === "function") {
            result = await _modDef.onAction(ctx, {
              slotId: "command",
              actionId: msg.params && msg.params.commandId ? msg.params.commandId : "",
              payload: msg.params || {}
            });
          }
        } else if (msg.method === "lyrics:search") {
          if (_modDef && _modDef.lyricsProvider && typeof _modDef.lyricsProvider.search === "function") {
            result = await _modDef.lyricsProvider.search(ctx, msg.params || {});
          }
        } else if (msg.method === "source:searchTracks") {
          if (_modDef && _modDef.sourceProvider && typeof _modDef.sourceProvider.searchTracks === "function") {
            result = await _modDef.sourceProvider.searchTracks(ctx, msg.params && msg.params.keyword ? msg.params.keyword : "");
          }
        } else if (msg.method === "source:resolveStream") {
          if (_modDef && _modDef.sourceProvider && typeof _modDef.sourceProvider.resolveStream === "function") {
            result = await _modDef.sourceProvider.resolveStream(
              ctx,
              msg.params && msg.params.id ? msg.params.id : "",
              msg.params ? msg.params.candidate : undefined
            );
          }
        } else {
          throw new Error("Unknown mod RPC method: " + msg.method);
        }
        _post({ kind: "mod:rpc:result", id: id, ok: true, result: result });
      } catch (err) {
        _post({ kind: "mod:rpc:result", id: id, ok: false, error: String(err && err.message ? err.message : err) });
      }
    }
  };
  // Register message handler using addEventListener in real browser/Electron Web Workers!
  // CRITICAL: Never use Object.defineProperty(self, "onmessage", { value }) in DedicatedWorkerGlobalScope,
  // because that shadows the prototype setter without invoking it, silently dropping ALL host messages!
  if (typeof self.addEventListener === "function") {
    self.addEventListener("message", _hostMessageHandler);
    try {
      Object.defineProperty(self, "onmessage", {
        get: function () { return undefined; },
        set: function () {},
        configurable: false
      });
    } catch (_) {}
  } else {
    try {
      Object.defineProperty(self, "onmessage", { value: _hostMessageHandler, configurable: false, writable: false });
    } catch (_) {
      self.onmessage = _hostMessageHandler;
    }
  }

  // Single-use mount hook invoked by the separate user-code closure below (zero dynamic codegen, strict CSP safe)
  let _mounted = false;
  Object.defineProperty(self, "__auruneMountMod", {
    configurable: true,
    enumerable: false,
    writable: false,
    value: function (userFactory) {
      if (_mounted) return;
      _mounted = true;
      try { delete self.__auruneMountMod; } catch (_) {}
      try {
        const module = { exports: {} };
        const exports = module.exports;
        userFactory(module, exports, defineAuruneMod, uiHelpers);
        _modDef = module.exports && typeof module.exports === "object"
          ? (module.exports.default || module.exports)
          : null;
      } catch (err) {
        _post({ kind: "mod:fatal", error: String(err && err.message ? err.message : err) });
        return;
      }
      _post({ kind: "mod:ready" });
    }
  });
})();

self.__auruneMountMod(function (module, exports, defineAuruneMod, ui) {
"use strict";
${normalizedUserCode}
});
`;
}
