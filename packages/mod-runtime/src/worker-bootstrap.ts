// SPDX-License-Identifier: GPL-3.0-only

/**
 * Generates the isolated Web Worker bootstrap source for an Aurune Mod v2 script.
 * Security & CSP guarantees inside the Worker:
 * - ZERO `eval` / ZERO `new Function` — 100% compatible with strict CSP (`script-src 'self' blob:`, NO `'unsafe-eval'`)
 * - Zero DOM, zero window/document, zero Node.js, zero localStorage, zero cookies
 * - Strips direct `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `indexedDB`, and raw `postMessage`
 * - Separate lexical closure isolates internal RPC/postMessage internals from user Mod code
 * - Supports ESM-style `export default`, CommonJS `module.exports`, or `defineAuruneMod({...})`
 */
export function buildModWorkerBootstrapSource(modId: string, scriptCode: string): string {
  // Rewrite single-line AND multi-line `import ... from '@aurune/mod-sdk'` + `export default`
  const normalizedUserCode = scriptCode
    .replace(/import\s+[\s\S]*?from\s+['"]@aurune\/mod-sdk['"];?/g, '')
    .replace(/\bexport\s+default\s+/g, 'module.exports = ');

  const safeModId = JSON.stringify(modId);

  return `
"use strict";
(function () {
  const MOD_ID = ${safeModId};
  const _post = self.postMessage.bind(self);

  // Strip direct network / script-loading / raw-message globals so Mod MUST use permission-gated ctx APIs
  const blockedApi = function (name) {
    return function () {
      throw new Error("Aurune Mod Sandbox: direct " + name + " is blocked. Use ctx APIs with declared permissions.");
    };
  };
  try { Object.defineProperty(self, "fetch", { value: blockedApi("fetch"), configurable: false, writable: false }); } catch (_) {}
  try { Object.defineProperty(self, "XMLHttpRequest", { value: blockedApi("XMLHttpRequest"), configurable: false, writable: false }); } catch (_) {}
  try { Object.defineProperty(self, "WebSocket", { value: blockedApi("WebSocket"), configurable: false, writable: false }); } catch (_) {}
  try { Object.defineProperty(self, "EventSource", { value: blockedApi("EventSource"), configurable: false, writable: false }); } catch (_) {}
  try { Object.defineProperty(self, "importScripts", { value: blockedApi("importScripts"), configurable: false, writable: false }); } catch (_) {}
  try { Object.defineProperty(self, "indexedDB", { value: undefined, configurable: false, writable: false }); } catch (_) {}
  try { Object.defineProperty(self, "postMessage", { value: blockedApi("postMessage"), configurable: false, writable: false }); } catch (_) {}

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
    ui: Object.assign({
      updateSlot: function (slotId, node, title) {
        return callHost("ui:updateSlot", { slotId: slotId, node: node, title: title });
      },
      clearSlot: function (slotId) {
        return callHost("ui:clearSlot", { slotId: slotId });
      },
      toast: function (message, tone) {
        return callHost("ui:toast", { message: String(message || ""), tone: tone || "info" });
      }
    }, uiHelpers),
    player: {
      getState: function () { return callHost("player:getState", {}); },
      play: function () { return callHost("player:control", { command: "play" }); },
      pause: function () { return callHost("player:control", { command: "pause" }); },
      toggle: function () { return callHost("player:control", { command: "toggle" }); },
      next: function () { return callHost("player:control", { command: "next" }); },
      prev: function () { return callHost("player:control", { command: "prev" }); },
      seek: function (sec) { return callHost("player:control", { command: "seek", value: Number(sec) || 0 }); }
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
      set: function (key, value) { return callHost("storage:set", { key: String(key || ""), value: value }); }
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
        if (msg.method === "lifecycle:activate") {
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
            result = await _modDef.sourceProvider.resolveStream(ctx, msg.params && msg.params.id ? msg.params.id : "");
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
  try {
    Object.defineProperty(self, "onmessage", { value: _hostMessageHandler, configurable: false, writable: false });
  } catch (_) {
    self.onmessage = _hostMessageHandler;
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
