#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""
Aurune Companion Loopback Bridge for CharlesPikachu/musicdl
===========================================================
Lightweight pure-stdlib HTTP bridge (127.0.0.1 ONLY) that wraps `pymusicdl`
(`https://github.com/CharlesPikachu/musicdl`) and exposes clean JSON + Range-streaming
endpoints for the Aurune `musicdl-source-bridge` Mod.

Install dependency:
    pip install -U pymusicdl

Run:
    python musicdl_bridge.py --port 28419
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import mimetypes
import re
import socket
import threading
import time
import traceback
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse
import urllib.error
import urllib.request

DEFAULT_PORT = 28419
CACHE_TTL_SEC = 1800
MAX_CACHE_ENTRIES = 1200

SOURCE_DISPLAY_NAMES: Dict[str, str] = {
    "NeteaseMusicClient": "网易云",
    "QQMusicClient": "QQ音乐",
    "KugouMusicClient": "酷狗",
    "KuwoMusicClient": "酷我",
    "MiguMusicClient": "咪咕",
    "QianqianMusicClient": "千千静听",
    "QishuiMusicClient": "汽水音乐",
    "BilibiliMusicClient": "Bilibili",
    "StreetVoiceMusicClient": "街声",
    "XimalayaMusicClient": "喜马拉雅",
    "LanrenMusicClient": "懒人听书",
    "LizhiMusicClient": "荔枝FM",
    "QingtingMusicClient": "蜻蜓FM",
    "JooxMusicClient": "JOOX",
    "TidalMusicClient": "TIDAL",
    "YouTubeMusicClient": "YouTube",
    "AppleMusicClient": "Apple Music",
    "SpotifyMusicClient": "Spotify",
    "QobuzMusicClient": "Qobuz",
    "SoundCloudMusicClient": "SoundCloud",
}

DEFAULT_SOURCES = [
    "NeteaseMusicClient",
    "QQMusicClient",
    "KugouMusicClient",
    "KuwoMusicClient",
    "MiguMusicClient",
    "BilibiliMusicClient",
]

LOSSLESS_EXTS = {"flac", "wav", "ape", "alac", "dsf", "dff"}

# ---- Dynamic `musicdl` import & discovery ----
MUSICDL_IMPORT_ERROR: Optional[str] = None
MUSICDL_VERSION: str = "unknown"
MUSICDL_MODULE: Any = None
AVAILABLE_SOURCES: List[str] = []


def _init_musicdl() -> None:
    global MUSICDL_IMPORT_ERROR, MUSICDL_VERSION, MUSICDL_MODULE, AVAILABLE_SOURCES
    try:
        import musicdl as pkg  # type: ignore

        MUSICDL_VERSION = getattr(pkg, "__version__", "2.x")
        try:
            from musicdl import musicdl as core_mod  # type: ignore

            MUSICDL_MODULE = core_mod
        except Exception:
            MUSICDL_MODULE = pkg

        # Discover registered client names across musicdl versions
        discovered: List[str] = []
        try:
            from musicdl.modules.sources import MusicClientBuilder  # type: ignore

            reg = getattr(MusicClientBuilder, "REGISTERED_MODULES", None)
            if isinstance(reg, dict):
                discovered = sorted(str(k) for k in reg.keys())
        except Exception:
            pass

        if not discovered:
            try:
                from musicdl.modules import sources as src_mod  # type: ignore

                discovered = sorted(
                    name
                    for name in dir(src_mod)
                    if name.endswith("MusicClient") and name != "BaseMusicClient"
                )
            except Exception:
                discovered = list(SOURCE_DISPLAY_NAMES.keys())

        AVAILABLE_SOURCES = discovered or list(SOURCE_DISPLAY_NAMES.keys())
        MUSICDL_IMPORT_ERROR = None
    except Exception as exc:
        MUSICDL_IMPORT_ERROR = (
            f"未检测到 pymusicdl（{exc}），请先执行：pip install -U pymusicdl"
        )
        AVAILABLE_SOURCES = []


_init_musicdl()


# ---- In-memory TTL track/lyric cache ----
class TrackCache:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._items: Dict[str, Dict[str, Any]] = {}
        self._lyrics_by_key: Dict[str, Tuple[float, str, str]] = {}

    def put(self, entry: Dict[str, Any]) -> None:
        now = time.time()
        entry["cached_at"] = now
        with self._lock:
            self._items[entry["id"]] = entry
            title_key = _norm_lyric_key(entry.get("title", ""), entry.get("artist", ""))
            lrc = str(entry.get("lyric") or "").strip()
            if title_key and lrc:
                self._lyrics_by_key[title_key] = (
                    now,
                    lrc,
                    f"Mod · Musicdl ({entry.get('sourceLabel', entry.get('source', ''))})",
                )
            if len(self._items) > MAX_CACHE_ENTRIES:
                self._prune_locked(now)

    def get(self, track_id: str) -> Optional[Dict[str, Any]]:
        now = time.time()
        with self._lock:
            item = self._items.get(track_id)
            if not item:
                return None
            if now - float(item.get("cached_at", 0)) > CACHE_TTL_SEC:
                self._items.pop(track_id, None)
                return None
            return dict(item)

    def find_lyric(self, title: str, artist: str) -> Optional[Tuple[str, str]]:
        now = time.time()
        key_full = _norm_lyric_key(title, artist)
        key_title = _norm_lyric_key(title, "")
        with self._lock:
            for k in (key_full, key_title):
                hit = self._lyrics_by_key.get(k)
                if hit and now - hit[0] <= CACHE_TTL_SEC:
                    return hit[1], hit[2]
            # Fuzzy substring fallback over cached items
            t_low = title.strip().lower()
            if t_low:
                for item in self._items.values():
                    if (
                        str(item.get("lyric") or "").strip()
                        and t_low in str(item.get("title") or "").lower()
                    ):
                        return (
                            str(item["lyric"]),
                            f"Mod · Musicdl ({item.get('sourceLabel', 'musicdl')})",
                        )
        return None

    def _prune_locked(self, now: float) -> None:
        expired = [
            k for k, v in self._items.items() if now - float(v.get("cached_at", 0)) > CACHE_TTL_SEC
        ]
        for k in expired:
            self._items.pop(k, None)
        while len(self._items) > MAX_CACHE_ENTRIES:
            oldest_key = next(iter(self._items))
            self._items.pop(oldest_key, None)


CACHE = TrackCache()


def _norm_lyric_key(title: str, artist: str) -> str:
    clean_t = re.sub(r"\s+", " ", (title or "").strip().lower())
    clean_a = re.sub(r"\s+", " ", (artist or "").strip().lower())
    return f"{clean_t}::{clean_a}"


def _read_attr(obj: Any, *keys: str, default: Any = None) -> Any:
    for k in keys:
        if isinstance(obj, dict):
            val = obj.get(k)
        else:
            val = getattr(obj, k, None)
        if val is not None and val != "":
            return val
    return default


def _parse_duration_ms(raw_dur: Any, raw_dur_s: Any) -> int:
    if raw_dur_s is not None:
        try:
            sec = float(raw_dur_s)
            if sec > 0:
                return int(sec * 1000)
        except Exception:
            pass
    if isinstance(raw_dur, (int, float)) and raw_dur > 0:
        return int(raw_dur * 1000) if raw_dur < 3600 else int(raw_dur)
    text = str(raw_dur or "").strip()
    m = re.match(r"^(\d+):(\d{2})(?::(\d{2}))?$", text)
    if m:
        if m.group(3) is not None:
            sec = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
        else:
            sec = int(m.group(1)) * 60 + int(m.group(2))
        return sec * 1000
    return 0


def _search_single_source(
    source_name: str,
    keyword: str,
    limit: int,
    base_url: str,
) -> List[Dict[str, Any]]:
    if MUSICDL_MODULE is None:
        return []

    MusicClient = getattr(MUSICDL_MODULE, "MusicClient", None)
    if MusicClient is None:
        return []

    init_cfg: Dict[str, Any] = {
        source_name: {
            "search_size_per_source": limit,
            "disable_print": True,
        }
    }
    try:
        client = MusicClient(
            music_sources=[source_name],
            init_music_clients_cfg=init_cfg,
            clients_threadings={source_name: 1},
        )
    except TypeError:
        client = MusicClient(music_sources=[source_name])

    raw_results = client.search(keyword=keyword)
    if not isinstance(raw_results, dict):
        return []

    # Extract default request headers from the underlying source client (Referer/UA)
    default_headers: Dict[str, str] = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        )
    }
    try:
        sub_clients = getattr(client, "music_clients", None)
        if isinstance(sub_clients, dict) and source_name in sub_clients:
            sub = sub_clients[source_name]
            sub_hdrs = getattr(sub, "default_download_headers", None) or getattr(
                sub, "default_headers", None
            )
            if isinstance(sub_hdrs, dict):
                for hk, hv in sub_hdrs.items():
                    if isinstance(hk, str) and isinstance(hv, str):
                        default_headers[hk] = hv
    except Exception:
        pass

    out: List[Dict[str, Any]] = []
    for src_key, song_list in raw_results.items():
        if not isinstance(song_list, (list, tuple)):
            continue
        for idx, info in enumerate(song_list[:limit]):
            download_url = str(_read_attr(info, "download_url", "url", default="") or "").strip()
            if not download_url or not (
                download_url.startswith("http://") or download_url.startswith("https://")
            ):
                continue

            song_name = str(_read_attr(info, "song_name", "name", "title", default="未命名曲目"))
            singers = str(_read_attr(info, "singers", "singer", "artist", default="未知歌手"))
            album = str(_read_attr(info, "album", default=""))
            ext = str(_read_attr(info, "ext", default="mp3")).lower().lstrip(".")
            cover_url = str(_read_attr(info, "cover_url", "pic_url", default="") or "").strip()
            lyric_raw = _read_attr(info, "lyric", "lyrics", default="")
            if isinstance(lyric_raw, dict):
                lyric = str(lyric_raw.get("lyric") or lyric_raw.get("lrc") or "")
            else:
                lyric = str(lyric_raw or "")

            duration_ms = _parse_duration_ms(
                _read_attr(info, "duration", default=""),
                _read_attr(info, "duration_s", default=None),
            )
            native_id = str(_read_attr(info, "identifier", "song_id", "id", default=f"{idx}"))
            token_src = f"{src_key}:{native_id}:{song_name}:{download_url}"
            track_id = hashlib.sha1(token_src.encode("utf-8")).hexdigest()[:16]

            item_headers = dict(default_headers)
            raw_hdrs = _read_attr(info, "download_headers", "headers", default=None)
            if isinstance(raw_hdrs, dict):
                for hk, hv in raw_hdrs.items():
                    if isinstance(hk, str) and isinstance(hv, str):
                        item_headers[hk] = hv

            src_name_clean = str(src_key or source_name)
            source_label = SOURCE_DISPLAY_NAMES.get(
                src_name_clean, src_name_clean.replace("MusicClient", "")
            )
            lossless = ext in LOSSLESS_EXTS

            entry = {
                "id": track_id,
                "source": src_name_clean,
                "sourceLabel": source_label,
                "title": song_name,
                "artist": singers,
                "album": album,
                "durationMs": duration_ms,
                "ext": ext,
                "codec": ext.upper(),
                "lossless": lossless,
                "directUrl": download_url,
                "coverUrl": cover_url,
                "coverProxyUrl": f"{base_url}/api/cover?id={track_id}" if cover_url else "",
                "lyric": lyric,
                "headers": item_headers,
            }
            CACHE.put(entry)
            out.append(
                {
                    "id": track_id,
                    "source": src_name_clean,
                    "sourceLabel": source_label,
                    "title": song_name,
                    "artist": singers,
                    "album": album,
                    "durationMs": duration_ms,
                    "codec": ext.upper(),
                    "lossless": lossless,
                    "directUrl": download_url if download_url.startswith("https://") else "",
                    "coverUrl": cover_url,
                    "coverProxyUrl": entry["coverProxyUrl"],
                }
            )
    return out


def search_all_sources(
    keyword: str, sources: List[str], limit: int, base_url: str
) -> Tuple[List[Dict[str, Any]], Dict[str, str]]:
    valid_sources = [s for s in sources if s in AVAILABLE_SOURCES] if AVAILABLE_SOURCES else sources
    if not valid_sources:
        valid_sources = [s for s in DEFAULT_SOURCES if s in AVAILABLE_SOURCES] or DEFAULT_SOURCES[:3]

    tracks: List[Dict[str, Any]] = []
    errors: Dict[str, str] = {}
    max_workers = min(6, max(1, len(valid_sources)))
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futs = {
            pool.submit(_search_single_source, src, keyword, limit, base_url): src
            for src in valid_sources
        }
        for fut in as_completed(futs, timeout=20):
            src = futs[fut]
            try:
                tracks.extend(fut.result())
            except Exception as exc:
                errors[src] = str(exc)

    # Prioritize lossless tracks slightly while preserving platform diversity
    tracks.sort(key=lambda t: (0 if t.get("lossless") else 1))
    return tracks, errors


def _is_safe_public_upstream_url(raw_url: str) -> Tuple[bool, str]:
    """Reject non-HTTP(S), embedded credentials, and loopback/private/link-local/metadata IPs."""
    try:
        parsed = urlparse(raw_url)
    except Exception:
        return False, "上游 URL 格式非法"
    if parsed.scheme not in ("http", "https"):
        return False, "上游 URL 仅允许 HTTP/HTTPS 协议"
    if parsed.username or parsed.password:
        return False, "禁止在 URL 中嵌入认证信息"
    host = (parsed.hostname or "").strip().lower()
    if not host or host in ("localhost", "0.0.0.0") or host.endswith((".local", ".internal", ".localhost")):
        return False, f"安全拦截：禁止代理回环或内网主机 {host}"
    try:
        ip_obj = ipaddress.ip_address(host)
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved or ip_obj.is_multicast:
            return False, f"安全拦截：禁止代理私有/回环 IP {host}"
        return True, ""
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
        for info in infos:
            addr = info[4][0]
            ip_obj = ipaddress.ip_address(addr)
            if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved or ip_obj.is_multicast:
                return False, f"安全拦截：上游域名 {host} 解析到内网地址 {addr}"
    except Exception:
        # Allow transient DNS failure to surface as 502 from urlopen
        pass
    return True, ""


class _SafeUpstreamRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> Any:
        ok, reason = _is_safe_public_upstream_url(newurl)
        if not ok:
            raise urllib.error.HTTPError(newurl, 403, reason, headers, None)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


SAFE_URL_OPENER = urllib.request.build_opener(_SafeUpstreamRedirectHandler())


class MusicdlBridgeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        print(f"[musicdl-bridge] {self.address_string()} - {format % args}")

    def _base_url(self) -> str:
        host, port = self.server.server_address[:2]
        return f"http://{host}:{port}"

    def _send_cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Range, Content-Type, Accept")
        self.send_header(
            "Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, Content-Type"
        )

    def _send_json(self, status: int, payload: Dict[str, Any]) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        qs = parse_qs(parsed.query)

        if path == "/api/health" or path == "/":
            self._send_json(
                200,
                {
                    "ok": MUSICDL_IMPORT_ERROR is None,
                    "service": "aurune-musicdl-bridge",
                    "musicdlVersion": MUSICDL_VERSION,
                    "availableSources": AVAILABLE_SOURCES,
                    "warning": MUSICDL_IMPORT_ERROR or "",
                },
            )
            return

        if path == "/api/sources":
            self._send_json(
                200,
                {
                    "ok": True,
                    "sources": [
                        {
                            "id": s,
                            "label": SOURCE_DISPLAY_NAMES.get(s, s.replace("MusicClient", "")),
                        }
                        for s in AVAILABLE_SOURCES
                    ],
                },
            )
            return

        if path == "/api/search":
            if MUSICDL_IMPORT_ERROR:
                self._send_json(503, {"ok": False, "tracks": [], "error": MUSICDL_IMPORT_ERROR})
                return
            keyword = (qs.get("q") or [""])[0].strip()
            if not keyword:
                self._send_json(400, {"ok": False, "tracks": [], "error": "缺少查询参数 q"})
                return
            sources_raw = (qs.get("sources") or [""])[0]
            sources = [s.strip() for s in sources_raw.split(",") if s.strip()] or DEFAULT_SOURCES
            try:
                limit = max(1, min(15, int((qs.get("limit") or ["5"])[0])))
            except ValueError:
                limit = 5
            try:
                tracks, errors = search_all_sources(keyword, sources, limit, self._base_url())
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "keyword": keyword,
                        "tracks": tracks,
                        "sourceErrors": errors,
                    },
                )
            except Exception as exc:
                traceback.print_exc()
                self._send_json(500, {"ok": False, "tracks": [], "error": str(exc)})
            return

        if path == "/api/resolve":
            track_id = (qs.get("id") or [""])[0].strip()
            entry = CACHE.get(track_id)
            if not entry:
                self._send_json(404, {"ok": False, "error": "曲目缓存已过期，请重新搜索"})
                return
            proxy_url = f"{self._base_url()}/api/stream?id={track_id}"
            direct_url = str(entry.get("directUrl") or "")
            self._send_json(
                200,
                {
                    "ok": True,
                    "id": track_id,
                    "proxyUrl": proxy_url,
                    "streamUrl": direct_url if direct_url.startswith("https://") else proxy_url,
                    "codec": entry.get("codec", "MP3"),
                    "lossless": bool(entry.get("lossless")),
                },
            )
            return

        if path == "/api/lyrics":
            track_id = (qs.get("id") or [""])[0].strip()
            title = (qs.get("title") or [""])[0].strip()
            artist = (qs.get("artist") or [""])[0].strip()
            if track_id:
                entry = CACHE.get(track_id)
                if entry and str(entry.get("lyric") or "").strip():
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "lrcText": str(entry["lyric"]),
                            "sourceLabel": f"Mod · Musicdl ({entry.get('sourceLabel', 'musicdl')})",
                        },
                    )
                    return
            hit = CACHE.find_lyric(title, artist)
            if hit:
                self._send_json(200, {"ok": True, "lrcText": hit[0], "sourceLabel": hit[1]})
                return
            self._send_json(200, {"ok": True, "lrcText": "", "sourceLabel": ""})
            return

        if path == "/api/stream":
            track_id = (qs.get("id") or [""])[0].strip()
            entry = CACHE.get(track_id)
            if not entry or not entry.get("directUrl"):
                self._send_json(404, {"ok": False, "error": "流媒体缓存不存在或已过期"})
                return
            self._proxy_binary(
                url=str(entry["directUrl"]),
                upstream_headers=dict(entry.get("headers") or {}),
                default_mime=mimetypes.guess_type(f"a.{entry.get('ext', 'mp3')}")[0] or "audio/mpeg",
                forward_range=True,
            )
            return

        if path == "/api/cover":
            track_id = (qs.get("id") or [""])[0].strip()
            entry = CACHE.get(track_id)
            if not entry or not entry.get("coverUrl"):
                self._send_json(404, {"ok": False, "error": "封面不存在"})
                return
            self._proxy_binary(
                url=str(entry["coverUrl"]),
                upstream_headers=dict(entry.get("headers") or {}),
                default_mime="image/jpeg",
                forward_range=False,
            )
            return

        self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path}"})

    def _proxy_binary(
        self,
        url: str,
        upstream_headers: Dict[str, str],
        default_mime: str,
        forward_range: bool,
    ) -> None:
        ok_url, reason = _is_safe_public_upstream_url(url)
        if not ok_url:
            self._send_json(403, {"ok": False, "error": reason})
            return

        hdrs = dict(upstream_headers)
        if forward_range:
            client_range = self.headers.get("Range")
            if client_range:
                hdrs["Range"] = client_range

        req = urllib.request.Request(url, headers=hdrs, method="HEAD" if self.command == "HEAD" else "GET")
        try:
            with SAFE_URL_OPENER.open(req, timeout=18) as resp:
                status = getattr(resp, "status", 200)
                ctype = resp.headers.get("Content-Type") or default_mime
                clen = resp.headers.get("Content-Length")
                crange = resp.headers.get("Content-Range")
                aranges = resp.headers.get("Accept-Ranges") or "bytes"

                self.send_response(status)
                self._send_cors()
                self.send_header("Content-Type", ctype)
                self.send_header("Accept-Ranges", aranges)
                if clen:
                    self.send_header("Content-Length", clen)
                if crange:
                    self.send_header("Content-Range", crange)
                self.end_headers()

                if self.command != "HEAD":
                    while True:
                        chunk = resp.read(64 * 1024)
                        if not chunk:
                            break
                        try:
                            self.wfile.write(chunk)
                        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                            break
        except urllib.error.HTTPError as exc:
            self._send_json(exc.code, {"ok": False, "error": f"上游音频源返回 HTTP {exc.code}"})
        except Exception as exc:
            self._send_json(502, {"ok": False, "error": f"上游音频代理失败: {exc}"})


def main() -> None:
    parser = argparse.ArgumentParser(description="Aurune local loopback bridge for CharlesPikachu/musicdl")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="Loopback port (default: 28419)")
    args = parser.parse_args()

    if not (1024 <= args.port <= 65535):
        raise SystemExit("Port must be in range 1024..65535")

    # Security: strictly bind to 127.0.0.1 ONLY (never 0.0.0.0)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), MusicdlBridgeHandler)
    print(f"============================================================")
    print(f" Aurune × CharlesPikachu/musicdl 本地音源桥接服务已启动")
    print(f" 地址: http://127.0.0.1:{args.port}  (仅限本机回环访问)")
    if MUSICDL_IMPORT_ERROR:
        print(f" [警告] {MUSICDL_IMPORT_ERROR}")
    else:
        print(f" 引擎: musicdl v{MUSICDL_VERSION} · 可用平台 {len(AVAILABLE_SOURCES)} 个")
    print(f"============================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[musicdl-bridge] 正在停止服务...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
