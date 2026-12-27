#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""
Aurune Companion Loopback Bridge for CharlesPikachu/musicdl
===========================================================
Lightweight pure-stdlib HTTP bridge (127.0.0.1 ONLY) that wraps `musicdl`
(`https://github.com/CharlesPikachu/musicdl`) and exposes clean JSON + Range-streaming
endpoints for the Aurune `musicdl-source-bridge` Mod.

Install dependency:
    pip install -U musicdl

Run:
    python musicdl_bridge.py --port 28419
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import mimetypes
import os
import re
import socket
import sys
import tempfile
import threading
import time
import traceback
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse
import urllib.error
import urllib.request

for _stream in (sys.stdout, sys.stderr):
    try:
        if _stream and hasattr(_stream, "reconfigure"):
            _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

DEFAULT_PORT = 28419
CACHE_TTL_SEC = 1800
DISK_CACHE_TTL_SEC = 30 * 86400
MAX_CACHE_ENTRIES = 1500

SOURCE_DISPLAY_NAMES: Dict[str, str] = {
    "KuwoMusicClient": "酷我",
    "BodianMusicClient": "波点",
    "MiguMusicClient": "咪咕",
    "BilibiliMusicClient": "Bilibili",
    "NeteaseMusicClient": "网易云",
    "QQMusicClient": "QQ音乐",
    "KugouMusicClient": "酷狗",
    "QianqianMusicClient": "千千静听",
    "SodaMusicClient": "汽水音乐",
    "QishuiMusicClient": "汽水音乐",
    "StreetVoiceMusicClient": "街声",
    "XimalayaMusicClient": "喜马拉雅",
    "LRTSMusicClient": "懒人听书",
    "LanrenMusicClient": "懒人听书",
    "LizhiMusicClient": "荔枝FM",
    "QingtingMusicClient": "蜻蜓FM",
    "JooxMusicClient": "JOOX",
    "TIDALMusicClient": "TIDAL",
    "TidalMusicClient": "TIDAL",
    "YouTubeMusicClient": "YouTube",
    "AppleMusicClient": "Apple Music",
    "SpotifyMusicClient": "Spotify",
    "QobuzMusicClient": "Qobuz",
    "SoundCloudMusicClient": "SoundCloud",
    "GequbaoMusicClient": "歌曲宝",
    "GequhaiMusicClient": "歌曲海",
    "MyFreeMP3MusicClient": "MyFreeMP3",
}

LABEL_TO_SOURCE_CLIENT: Dict[str, str] = {}
for _src_cls, _src_lbl in SOURCE_DISPLAY_NAMES.items():
    LABEL_TO_SOURCE_CLIENT.setdefault(_src_lbl.lower(), _src_cls)
    LABEL_TO_SOURCE_CLIENT.setdefault(_src_cls.lower(), _src_cls)
    LABEL_TO_SOURCE_CLIENT.setdefault(_src_cls.replace("MusicClient", "").lower(), _src_cls)

DEFAULT_SOURCES = [
    "KuwoMusicClient",
    "BodianMusicClient",
    "MiguMusicClient",
    "BilibiliMusicClient",
    "NeteaseMusicClient",
    "QQMusicClient",
    "KugouMusicClient",
]

LOSSLESS_EXTS = {"flac", "wav", "ape", "alac", "dsf", "dff"}

EXT_MIME_MAP: Dict[str, str] = {
    "flac": "audio/flac",
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "mp4": "audio/mp4",
    "aac": "audio/aac",
    "ogg": "audio/ogg",
    "opus": "audio/opus",
    "wav": "audio/wav",
    "webm": "audio/webm",
}

DEFAULT_SEARCH_BUDGET_SEC = 13.0
DEFAULT_PER_REQUEST_TIMEOUT_SEC = 3.5

# Shared headless rich.Progress + lock + temp work_dir so concurrent source searches
# NEVER clash on rich.Live console locks (`LiveError: Only one live display may be active at once`)!
_PROGRESS_LOCK = threading.Lock()
_HEADLESS_PROGRESS: Any = None
_MUSICDL_WORK_DIR = os.path.join(tempfile.gettempdir(), "aurune-musicdl-work")

# Thread-local search deadline used by our lightweight HTTP timeout clamp so that:
# 1) We NEVER pass `timeout` inside `musicdl`'s `request_overrides` (which collides with
#    hardcoded `requests.get(..., timeout=10, **request_overrides)` inside musicdl 2.x parsers!).
# 2) Slow/dead third-party mirrors fail fast (~3.5s) and worker threads stop immediately
#    once the overall search time budget elapses, eliminating leaked sockets/hangs.
_SEARCH_TL = threading.local()
_HTTP_CLAMP_INSTALLED = False
_HTTP_CLAMP_LOCK = threading.Lock()


def _clamp_timeout_value(existing: Any, cap: float, remaining: float) -> Any:
    limit = max(0.4, min(cap, remaining))
    if isinstance(existing, (int, float)) and existing > 0:
        return min(float(existing), limit)
    if isinstance(existing, tuple) and len(existing) == 2:
        c = min(float(existing[0]), limit) if isinstance(existing[0], (int, float)) and existing[0] > 0 else limit
        r = min(float(existing[1]), limit) if isinstance(existing[1], (int, float)) and existing[1] > 0 else limit
        return (c, r)
    return limit


def _install_http_timeout_clamp() -> None:
    global _HTTP_CLAMP_INSTALLED
    if _HTTP_CLAMP_INSTALLED:
        return
    with _HTTP_CLAMP_LOCK:
        if _HTTP_CLAMP_INSTALLED:
            return
        try:
            import requests  # type: ignore

            orig_req = requests.Session.request

            def _clamped_request(self: Any, method: Any, url: Any, *args: Any, **kwargs: Any) -> Any:
                dl = getattr(_SEARCH_TL, "deadline", None)
                if dl is not None:
                    rem = dl - time.monotonic()
                    if rem <= 0.15:
                        raise requests.exceptions.Timeout("Aurune search budget reached")
                    cap = float(getattr(_SEARCH_TL, "per_req", DEFAULT_PER_REQUEST_TIMEOUT_SEC))
                    kwargs["timeout"] = _clamp_timeout_value(kwargs.get("timeout"), cap, rem)
                return orig_req(self, method, url, *args, **kwargs)

            requests.Session.request = _clamped_request  # type: ignore[assignment]
        except Exception:
            pass

        try:
            import curl_cffi.requests as cf_req  # type: ignore

            orig_cf = cf_req.Session.request

            def _clamped_cf_request(self: Any, method: Any, url: Any, *args: Any, **kwargs: Any) -> Any:
                dl = getattr(_SEARCH_TL, "deadline", None)
                if dl is not None:
                    rem = dl - time.monotonic()
                    if rem <= 0.15:
                        raise TimeoutError("Aurune search budget reached")
                    cap = float(getattr(_SEARCH_TL, "per_req", DEFAULT_PER_REQUEST_TIMEOUT_SEC))
                    t_val = kwargs.get("timeout")
                    kwargs["timeout"] = (
                        min(float(t_val), cap, rem)
                        if isinstance(t_val, (int, float)) and t_val > 0
                        else max(0.4, min(cap, rem))
                    )
                return orig_cf(self, method, url, *args, **kwargs)

            cf_req.Session.request = _clamped_cf_request  # type: ignore[assignment]
        except Exception:
            pass

        _HTTP_CLAMP_INSTALLED = True


def _get_headless_progress() -> Any:
    global _HEADLESS_PROGRESS
    if _HEADLESS_PROGRESS is not None:
        return _HEADLESS_PROGRESS
    try:
        from rich.progress import Progress  # type: ignore

        _HEADLESS_PROGRESS = Progress(disable=True)
    except Exception:
        _HEADLESS_PROGRESS = None
    return _HEADLESS_PROGRESS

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
            f"未检测到 musicdl（{exc}），请先执行：pip install -U musicdl"
        )
        AVAILABLE_SOURCES = []


_init_musicdl()


def _resolve_cache_file_path() -> str:
    explicit = os.environ.get("AURUNE_MUSICDL_CACHE_PATH", "").strip()
    if explicit:
        return explicit
    data_dir = os.environ.get("AURUNE_MOD_DATA_DIR", "").strip() or _MUSICDL_WORK_DIR
    return os.path.join(data_dir, "track-cache-v1.json")


# ---- Disk-persisted TTL track/lyric cache (survives Mod disable/re-enable & app restarts!) ----
class TrackCache:
    def __init__(self, cache_path: Optional[str] = None) -> None:
        self._lock = threading.Lock()
        self._io_lock = threading.Lock()
        self._cache_path = cache_path or _resolve_cache_file_path()
        self._items: Dict[str, Dict[str, Any]] = {}
        self._lyrics_by_key: Dict[str, Tuple[float, str, str]] = {}
        self._load_from_disk()

    def _load_from_disk(self) -> None:
        if not self._cache_path or not os.path.isfile(self._cache_path):
            return
        try:
            with open(self._cache_path, "r", encoding="utf-8") as fh:
                payload = json.load(fh)
            raw_items = payload.get("items") if isinstance(payload, dict) else None
            if not isinstance(raw_items, dict):
                return
            now = time.time()
            with self._lock:
                for tid, raw in raw_items.items():
                    if not isinstance(tid, str) or not isinstance(raw, dict):
                        continue
                    cached_at = float(raw.get("cached_at", 0) or 0)
                    if cached_at > 0 and now - cached_at > DISK_CACHE_TTL_SEC:
                        continue
                    entry = dict(raw)
                    entry["id"] = tid
                    self._items[tid] = entry
                    title_key = _norm_lyric_key(str(entry.get("title") or ""), str(entry.get("artist") or ""))
                    lrc = str(entry.get("lyric") or "").strip()
                    if title_key and lrc:
                        self._lyrics_by_key[title_key] = (
                            cached_at or now,
                            lrc,
                            f"Mod · Musicdl ({entry.get('sourceLabel', entry.get('source', ''))})",
                        )
                if len(self._items) > MAX_CACHE_ENTRIES:
                    self._prune_locked(now)
        except Exception:
            # Corrupted or unreadable cache file is non-fatal
            pass

    def _persist_snapshot(self, snapshot: Dict[str, Dict[str, Any]]) -> None:
        if not self._cache_path:
            return
        with self._io_lock:
            try:
                parent = os.path.dirname(self._cache_path)
                if parent:
                    os.makedirs(parent, exist_ok=True)
                tmp_path = f"{self._cache_path}.{os.getpid()}.{threading.get_ident()}.tmp"
                with open(tmp_path, "w", encoding="utf-8") as fh:
                    json.dump({"version": 1, "items": snapshot}, fh, ensure_ascii=False)
                os.replace(tmp_path, self._cache_path)
            except Exception:
                pass

    def put(self, entry: Dict[str, Any], persist: bool = True) -> None:
        now = time.time()
        stored = dict(entry)
        stored["cached_at"] = now
        snapshot: Optional[Dict[str, Dict[str, Any]]] = None
        with self._lock:
            self._items[stored["id"]] = stored
            title_key = _norm_lyric_key(stored.get("title", ""), stored.get("artist", ""))
            lrc = str(stored.get("lyric") or "").strip()
            if title_key and lrc:
                self._lyrics_by_key[title_key] = (
                    now,
                    lrc,
                    f"Mod · Musicdl ({stored.get('sourceLabel', stored.get('source', ''))})",
                )
            if len(self._items) > MAX_CACHE_ENTRIES:
                self._prune_locked(now)
            if persist:
                snapshot = {k: dict(v) for k, v in self._items.items()}
        if snapshot is not None:
            self._persist_snapshot(snapshot)

    def flush(self) -> None:
        with self._lock:
            snapshot = {k: dict(v) for k, v in self._items.items()}
        self._persist_snapshot(snapshot)

    def get(self, track_id: str, max_age_sec: Optional[float] = None) -> Optional[Dict[str, Any]]:
        now = time.time()
        limit = DISK_CACHE_TTL_SEC if max_age_sec is None else max_age_sec
        with self._lock:
            item = self._items.get(track_id)
            if not item:
                return None
            age = now - float(item.get("cached_at", 0) or 0)
            if age > limit:
                if max_age_sec is None:
                    self._items.pop(track_id, None)
                return None
            out = dict(item)
            out["_stale_url"] = age > CACHE_TTL_SEC
            return out

    def find_lyric(self, title: str, artist: str) -> Optional[Tuple[str, str]]:
        now = time.time()
        key_full = _norm_lyric_key(title, artist)
        key_title = _norm_lyric_key(title, "")
        with self._lock:
            for k in (key_full, key_title):
                hit = self._lyrics_by_key.get(k)
                if hit and now - hit[0] <= DISK_CACHE_TTL_SEC:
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
            k for k, v in self._items.items() if now - float(v.get("cached_at", 0) or 0) > DISK_CACHE_TTL_SEC
        ]
        for k in expired:
            self._items.pop(k, None)
        while len(self._items) > MAX_CACHE_ENTRIES:
            oldest_key = min(self._items, key=lambda k: float(self._items[k].get("cached_at", 0) or 0))
            self._items.pop(oldest_key, None)


CACHE = TrackCache()
_RESURRECT_LOCKS_GUARD = threading.Lock()
_RESURRECT_LOCKS: Dict[str, threading.Lock] = {}


def _get_resurrect_lock(track_id: str) -> threading.Lock:
    with _RESURRECT_LOCKS_GUARD:
        lk = _RESURRECT_LOCKS.get(track_id)
        if lk is None:
            lk = threading.Lock()
            _RESURRECT_LOCKS[track_id] = lk
        return lk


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


def _build_default_headers() -> Dict[str, str]:
    return {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        )
    }


def _extract_client_headers(sub: Any, target: Dict[str, str]) -> None:
    sub_hdrs = getattr(sub, "default_download_headers", None) or getattr(
        sub, "default_headers", None
    )
    if isinstance(sub_hdrs, dict):
        for hk, hv in sub_hdrs.items():
            if isinstance(hk, str) and isinstance(hv, str):
                target[hk] = hv


def _convert_song_infos(
    source_name: str,
    song_list: List[Any],
    limit: int,
    default_headers: Dict[str, str],
    base_url: str,
) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    seen_ids = set()
    for idx, info in enumerate(song_list):
        if len(out) >= limit:
            break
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
        token_src = f"{source_name}:{native_id}:{song_name}"
        track_id = hashlib.sha1(token_src.encode("utf-8")).hexdigest()[:16]
        if track_id in seen_ids:
            continue
        seen_ids.add(track_id)

        item_headers = dict(default_headers)
        raw_hdrs = _read_attr(info, "download_headers", "headers", default=None)
        if isinstance(raw_hdrs, dict):
            for hk, hv in raw_hdrs.items():
                if isinstance(hk, str) and isinstance(hv, str):
                    item_headers[hk] = hv

        src_name_clean = str(_read_attr(info, "source", default=source_name) or source_name)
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
        CACHE.put(entry, persist=False)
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


def _run_source_progressive(
    source_name: str,
    keyword: str,
    limit: int,
    deadline: float,
    collector: Dict[str, Any],
) -> None:
    if MUSICDL_MODULE is None:
        return

    _SEARCH_TL.deadline = deadline
    _SEARCH_TL.per_req = DEFAULT_PER_REQUEST_TIMEOUT_SEC
    try:
        used_direct = False
        try:
            from musicdl.modules.sources import MusicClientBuilder  # type: ignore

            reg = getattr(MusicClientBuilder, "REGISTERED_MODULES", None)
            if isinstance(reg, dict) and source_name in reg:
                os.makedirs(_MUSICDL_WORK_DIR, exist_ok=True)
                cls = reg[source_name]
                sub = cls(
                    search_size_per_source=limit,
                    search_size_per_page=limit,
                    strict_limit_search_size_per_page=True,
                    disable_print=True,
                    max_retries=1,
                    work_dir=_MUSICDL_WORK_DIR,
                )
                _extract_client_headers(sub, collector["headers"])
                prog = _get_headless_progress()

                # Progressive path: invoke `_constructsearchurls` + `_search` directly with
                # `collector["items"]` so EVERY song parsed before `deadline` is preserved even
                # when a later song on that platform times out!
                if hasattr(sub, "_constructsearchurls") and hasattr(sub, "_search"):
                    urls = sub._constructsearchurls(
                        keyword=keyword, rule={}, request_overrides={}
                    )
                    max_pages = 2 if limit > 10 else 1
                    for u in (urls or [])[:max_pages]:
                        if time.monotonic() >= deadline:
                            break
                        if len(collector["items"]) >= limit:
                            break
                        sub._search(keyword, u, {}, collector["items"], prog)
                    used_direct = True
                else:
                    search_kwargs: Dict[str, Any] = {
                        "keyword": keyword,
                        "num_threadings": min(4, max(1, limit)),
                        "request_overrides": {},
                    }
                    if prog is not None:
                        search_kwargs["main_process_context"] = prog
                        search_kwargs["main_progress_lock"] = _PROGRESS_LOCK
                    song_list = sub.search(**search_kwargs)
                    if isinstance(song_list, (list, tuple)):
                        collector["items"].extend(song_list)
                    used_direct = True
        except (TypeError, ImportError):
            used_direct = False

        if not used_direct:
            MusicClient = getattr(MUSICDL_MODULE, "MusicClient", None)
            if MusicClient is None:
                return
            init_cfg: Dict[str, Any] = {
                source_name: {
                    "search_size_per_source": limit,
                    "disable_print": True,
                    "max_retries": 1,
                }
            }
            try:
                client = MusicClient(
                    music_sources=[source_name],
                    init_music_clients_cfg=init_cfg,
                    clients_threadings={source_name: 1},
                    requests_overrides={source_name: {}},
                )
            except TypeError:
                client = MusicClient(music_sources=[source_name])
            raw_results = client.search(keyword=keyword)
            if isinstance(raw_results, dict):
                try:
                    sub_clients = getattr(client, "music_clients", None)
                    if isinstance(sub_clients, dict) and source_name in sub_clients:
                        _extract_client_headers(sub_clients[source_name], collector["headers"])
                except Exception:
                    pass
                for _, s_list in raw_results.items():
                    if isinstance(s_list, (list, tuple)):
                        collector["items"].extend(s_list)
    except Exception as exc:
        collector["error"] = str(exc)
    finally:
        _SEARCH_TL.deadline = None


def _interleave_by_platform(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    buckets: Dict[str, List[Dict[str, Any]]] = {}
    order: List[str] = []
    for item in items:
        src = str(item.get("source") or "")
        if src not in buckets:
            buckets[src] = []
            order.append(src)
        buckets[src].append(item)
    merged: List[Dict[str, Any]] = []
    while True:
        progressed = False
        for src in order:
            if buckets[src]:
                merged.append(buckets[src].pop(0))
                progressed = True
        if not progressed:
            break
    return merged


def search_all_sources(
    keyword: str,
    sources: List[str],
    limit: int,
    base_url: str,
    budget_sec: float = DEFAULT_SEARCH_BUDGET_SEC,
) -> Tuple[List[Dict[str, Any]], Dict[str, str]]:
    _install_http_timeout_clamp()
    valid_sources = [s for s in sources if s in AVAILABLE_SOURCES] if AVAILABLE_SOURCES else sources
    if not valid_sources:
        valid_sources = [s for s in DEFAULT_SOURCES if s in AVAILABLE_SOURCES] or DEFAULT_SOURCES[:3]

    budget = max(3.0, min(18.0, float(budget_sec)))
    global_deadline = time.monotonic() + budget
    collectors: Dict[str, Dict[str, Any]] = {}
    threads: List[Tuple[str, threading.Thread]] = []

    for src in valid_sources:
        col: Dict[str, Any] = {
            "source": src,
            "items": [],
            "headers": _build_default_headers(),
            "error": "",
        }
        collectors[src] = col
        th = threading.Thread(
            target=_run_source_progressive,
            args=(src, keyword, limit, global_deadline, col),
            daemon=True,
        )
        th.start()
        threads.append((src, th))

    # Join until all threads complete OR global search budget expires (+0.35s grace)
    join_until = global_deadline + 0.35
    for _, th in threads:
        rem = join_until - time.monotonic()
        if rem > 0:
            th.join(timeout=rem)

    # Harvest EVERY song collected so far across all platforms (including partial results!)
    all_tracks: List[Dict[str, Any]] = []
    seen_global = set()
    errors: Dict[str, str] = {}
    for src, th in threads:
        col = collectors[src]
        snapshot_items = list(col["items"])
        converted = _convert_song_infos(
            source_name=src,
            song_list=snapshot_items,
            limit=limit,
            default_headers=dict(col["headers"]),
            base_url=base_url,
        )
        for tr in converted:
            if tr["id"] not in seen_global:
                seen_global.add(tr["id"])
                all_tracks.append(tr)
        if not converted:
            if col["error"]:
                errors[src] = col["error"]
            elif th.is_alive():
                errors[src] = "该平台响应较慢，已保留其余平台结果"

    # Persist the newly harvested tracks once at the end of the search batch
    if all_tracks:
        CACHE.flush()

    # Prioritize lossless tracks first, while interleaving platforms so multiple sources stay visible
    lossless_tracks = _interleave_by_platform([t for t in all_tracks if t.get("lossless")])
    lossy_tracks = _interleave_by_platform([t for t in all_tracks if not t.get("lossless")])
    return lossless_tracks + lossy_tracks, errors


def _clean_artist_and_extract_source(artist_raw: str, source_hint: str) -> Tuple[str, Optional[str]]:
    raw_a = str(artist_raw or "").strip()
    hint = str(source_hint or "").strip()
    m = re.search(r"\s*\[([^\]]+)\]\s*$", raw_a)
    if m:
        if not hint:
            hint = m.group(1).strip()
        raw_a = raw_a[: m.start()].strip()
    resolved_src: Optional[str] = None
    if hint:
        resolved_src = LABEL_TO_SOURCE_CLIENT.get(hint.lower())
        if not resolved_src and hint in AVAILABLE_SOURCES:
            resolved_src = hint
    return raw_a, resolved_src


def _norm_match_text(s: str) -> str:
    return re.sub(r"[\s\-_.,!?;:'\"`~·•/\\|()（）\[\]【】《》<>]+", "", (s or "").lower())


def _pick_best_resurrected(
    candidates: List[Dict[str, Any]], title: str, clean_artist: str
) -> Optional[Dict[str, Any]]:
    if not candidates:
        return None
    want_t = _norm_match_text(title)
    want_a = _norm_match_text(clean_artist)
    best_item: Optional[Dict[str, Any]] = None
    best_score = -1
    for item in candidates:
        it_t = _norm_match_text(str(item.get("title") or ""))
        it_a = _norm_match_text(str(item.get("artist") or ""))
        score = 0
        if want_t and it_t == want_t:
            score += 60
        elif want_t and (want_t in it_t or it_t in want_t):
            score += 32
        if want_a and want_a != "未知歌手":
            if it_a == want_a:
                score += 30
            elif want_a in it_a or it_a in want_a:
                score += 18
        if item.get("lossless"):
            score += 8
        if score > best_score:
            best_score = score
            best_item = item
    return best_item or candidates[0]


def _resurrect_track(
    track_id: str,
    title: str,
    artist: str,
    source_hint: str,
    base_url: str,
) -> Optional[Dict[str, Any]]:
    clean_title = str(title or "").strip()
    if not clean_title or MUSICDL_IMPORT_ERROR:
        return None
    clean_artist, pref_src = _clean_artist_and_extract_source(artist, source_hint)
    query = f"{clean_title} {clean_artist}".strip() if clean_artist and clean_artist != "未知歌手" else clean_title

    lock = _get_resurrect_lock(track_id or query)
    with lock:
        # Check if a concurrent request JUST resurrected this track_id within the last 20 seconds
        existing = CACHE.get(track_id, max_age_sec=20.0) if track_id else None
        if existing and existing.get("directUrl"):
            return existing

        candidates: List[Dict[str, Any]] = []
        tried: List[str] = []

        # Fast Pass 1: originating platform first (~1-2s)
        if pref_src and (not AVAILABLE_SOURCES or pref_src in AVAILABLE_SOURCES):
            tried.append(pref_src)
            found, _ = search_all_sources(query, [pref_src], limit=4, base_url=base_url, budget_sec=4.5)
            candidates.extend(found)

        # Fallback Pass 2: mainstream platforms if Pass 1 yielded no playable hit
        if not candidates:
            fallback_sources = [s for s in DEFAULT_SOURCES if s not in tried]
            if fallback_sources:
                found2, _ = search_all_sources(
                    query, fallback_sources, limit=3, base_url=base_url, budget_sec=7.5
                )
                candidates.extend(found2)

        picked = _pick_best_resurrected(candidates, clean_title, clean_artist)
        if not picked:
            return None
        full = CACHE.get(str(picked.get("id") or ""))
        if not full or not full.get("directUrl"):
            return None

        # Alias the fresh upstream URL under the ORIGINAL track_id so saved favorites & proxy URLs heal in place!
        if track_id and full.get("id") != track_id:
            aliased = dict(full)
            aliased["id"] = track_id
            aliased["coverProxyUrl"] = f"{base_url}/api/cover?id={track_id}" if aliased.get("coverUrl") else ""
            CACHE.put(aliased, persist=True)
            return aliased

        CACHE.put(full, persist=True)
        return full


_TUN_FAKE_IP_NET = ipaddress.ip_network("198.18.0.0/15")


def _is_blocked_ip(ip_obj: Any, allow_tun_fake_ip: bool = False) -> bool:
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped
    if allow_tun_fake_ip and isinstance(ip_obj, ipaddress.IPv4Address) and ip_obj in _TUN_FAKE_IP_NET:
        # RFC 2544 (198.18.0.0/15) is used by desktop TUN/Fake-IP proxies (Clash/Mihomo/Sing-box)
        # when resolving legitimate public music CDN domains; never used for real LAN/localhost/metadata.
        return False
    return bool(
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_reserved
        or ip_obj.is_multicast
        or ip_obj.is_unspecified
    )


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
        if _is_blocked_ip(ip_obj, allow_tun_fake_ip=False):
            return False, f"安全拦截：禁止代理私有/回环 IP {host}"
        return True, ""
    except ValueError:
        pass
    is_public_domain = "." in host and not host.endswith(".")
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
        for info in infos:
            addr = info[4][0]
            ip_obj = ipaddress.ip_address(addr)
            if _is_blocked_ip(ip_obj, allow_tun_fake_ip=is_public_domain):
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
        self.send_header("Access-Control-Allow-Headers", "Range, Content-Type, Accept, X-Aurune-Nonce")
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
            nonce = (self.headers.get("X-Aurune-Nonce") or (qs.get("aurune_nonce") or [""])[0] or "").strip()
            token = os.environ.get("AURUNE_BRIDGE_TOKEN", "").strip()
            mod_id = os.environ.get("AURUNE_MOD_ID", "musicdl-source-bridge").strip() or "musicdl-source-bridge"
            instance_id = os.environ.get("AURUNE_INSTANCE_ID", "").strip()
            handshake = (
                hmac.new(token.encode("utf-8"), nonce.encode("utf-8"), hashlib.sha256).hexdigest()
                if (token and nonce)
                else ""
            )
            self._send_json(
                200,
                {
                    "ok": MUSICDL_IMPORT_ERROR is None,
                    "auruneBridgeProtocol": 2,
                    "modId": mod_id,
                    "instanceId": instance_id,
                    "handshake": handshake,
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
                budget_sec = float((qs.get("budget") or [str(DEFAULT_SEARCH_BUDGET_SEC)])[0])
            except ValueError:
                budget_sec = DEFAULT_SEARCH_BUDGET_SEC
            try:
                tracks, errors = search_all_sources(
                    keyword, sources, limit, self._base_url(), budget_sec=budget_sec
                )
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
            q_title = (qs.get("t") or [""])[0].strip()
            q_artist = (qs.get("a") or [""])[0].strip()
            q_source = (qs.get("s") or [""])[0].strip()
            force_refresh = (qs.get("force") or [""])[0].strip() in ("1", "true", "yes")

            entry = CACHE.get(track_id) if track_id else None
            needs_resurrect = (
                entry is None
                or not entry.get("directUrl")
                or force_refresh
                or bool(entry.get("_stale_url"))
            )
            attempted_resurrect = False
            if needs_resurrect:
                res_title = q_title or (str(entry.get("title") or "") if entry else "")
                res_artist = q_artist or (str(entry.get("artist") or "") if entry else "")
                res_source = q_source or (str(entry.get("source") or "") if entry else "")
                if res_title:
                    attempted_resurrect = True
                    fresh = _resurrect_track(track_id, res_title, res_artist, res_source, self._base_url())
                    if fresh:
                        entry = fresh

            if not entry or not entry.get("directUrl"):
                self._send_json(
                    404,
                    {
                        "ok": False,
                        "resurrected": attempted_resurrect,
                        "error": "曲目缓存已过期，请重新搜索",
                    },
                )
                return
            resolved_id = str(entry.get("id") or track_id)
            proxy_url = f"{self._base_url()}/api/stream?id={resolved_id}"
            direct_url = str(entry.get("directUrl") or "")
            self._send_json(
                200,
                {
                    "ok": True,
                    "id": resolved_id,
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
            q_title = (qs.get("t") or [""])[0].strip()
            q_artist = (qs.get("a") or [""])[0].strip()
            q_source = (qs.get("s") or [""])[0].strip()
            entry = CACHE.get(track_id) if track_id else None
            if (not entry or not entry.get("directUrl")) and q_title:
                entry = _resurrect_track(track_id, q_title, q_artist, q_source, self._base_url())
            if not entry or not entry.get("directUrl"):
                self._send_json(404, {"ok": False, "error": "流媒体缓存不存在或已过期"})
                return
            ext_key = str(entry.get("ext") or "mp3").lower().lstrip(".")
            guessed_mime = (
                EXT_MIME_MAP.get(ext_key)
                or mimetypes.guess_type(f"a.{ext_key}")[0]
                or "audio/mpeg"
            )
            resurrect_ctx = {
                "track_id": track_id,
                "title": str(entry.get("title") or q_title),
                "artist": str(entry.get("artist") or q_artist),
                "source": str(entry.get("source") or q_source),
            }
            self._proxy_binary(
                url=str(entry["directUrl"]),
                upstream_headers=dict(entry.get("headers") or {}),
                default_mime=guessed_mime,
                forward_range=True,
                resurrect_ctx=resurrect_ctx,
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
        resurrect_ctx: Optional[Dict[str, str]] = None,
    ) -> None:
        ok_url, reason = _is_safe_public_upstream_url(url)
        if not ok_url:
            self._send_json(403, {"ok": False, "error": reason})
            return

        method = "HEAD" if self.command == "HEAD" else "GET"
        client_range = self.headers.get("Range") if forward_range else None

        def _open_url(target_url: str, raw_hdrs: Dict[str, str]) -> Any:
            hdrs_by_lower: Dict[str, Tuple[str, str]] = {}
            for k, v in raw_hdrs.items():
                kl = str(k).lower()
                if kl in ("accept-encoding", "host", "connection", "content-type", "content-length"):
                    continue
                hdrs_by_lower[kl] = (str(k), str(v))
            hdrs = {orig_k: val for orig_k, val in hdrs_by_lower.values()}
            hdrs["Accept-Encoding"] = "identity"
            if client_range:
                hdrs["Range"] = client_range

            req = urllib.request.Request(target_url, headers=hdrs, method=method)
            try:
                return SAFE_URL_OPENER.open(req, timeout=18)
            except urllib.error.HTTPError as first_err:
                if first_err.code not in (400, 403) or len(hdrs) <= 3:
                    raise
                clean_hdrs: Dict[str, str] = {
                    "User-Agent": _build_default_headers()["User-Agent"],
                    "Accept-Encoding": "identity",
                }
                if "referer" in hdrs_by_lower:
                    clean_hdrs["Referer"] = hdrs_by_lower["referer"][1]
                if "Range" in hdrs:
                    clean_hdrs["Range"] = hdrs["Range"]
                return SAFE_URL_OPENER.open(
                    urllib.request.Request(target_url, headers=clean_hdrs, method=method),
                    timeout=18,
                )

        def _stream_open_response(resp: Any, mime_hint: str) -> None:
            status = getattr(resp, "status", 200)
            raw_ctype = (resp.headers.get("Content-Type") or "").strip()
            raw_low = raw_ctype.lower()
            use_default_mime = (
                not raw_ctype
                or raw_low.startswith("application/octet-stream")
                or raw_low.startswith("binary/octet-stream")
                or (
                    forward_range
                    and mime_hint == "audio/flac"
                    and ("ogg" in raw_low or "text/" in raw_low)
                )
            )
            ctype = mime_hint if use_default_mime else raw_ctype
            clen = resp.headers.get("Content-Length")
            crange = resp.headers.get("Content-Range")
            aranges = resp.headers.get("Accept-Ranges") or "bytes"

            self.send_response(status)
            self._send_cors()
            self.send_header("Content-Type", ctype)
            self.send_header("Accept-Ranges", aranges)
            self.send_header("Cache-Control", "no-store")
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

        try:
            with _open_url(url, upstream_headers) as resp:
                _stream_open_response(resp, default_mime)
            return
        except urllib.error.HTTPError as exc:
            # Transparent on-the-fly resurrection when a persisted CDN audio URL has expired (401/403/404/410)
            if forward_range and resurrect_ctx and resurrect_ctx.get("title") and exc.code in (401, 403, 404, 410):
                fresh = _resurrect_track(
                    resurrect_ctx.get("track_id", ""),
                    resurrect_ctx.get("title", ""),
                    resurrect_ctx.get("artist", ""),
                    resurrect_ctx.get("source", ""),
                    self._base_url(),
                )
                if fresh and fresh.get("directUrl"):
                    fresh_url = str(fresh["directUrl"])
                    ok_fresh, _ = _is_safe_public_upstream_url(fresh_url)
                    if ok_fresh:
                        fresh_ext = str(fresh.get("ext") or "mp3").lower().lstrip(".")
                        fresh_mime = (
                            EXT_MIME_MAP.get(fresh_ext)
                            or mimetypes.guess_type(f"a.{fresh_ext}")[0]
                            or default_mime
                        )
                        try:
                            with _open_url(fresh_url, dict(fresh.get("headers") or {})) as resp2:
                                _stream_open_response(resp2, fresh_mime)
                            return
                        except urllib.error.HTTPError as exc2:
                            self._send_json(exc2.code, {"ok": False, "error": f"上游音频源返回 HTTP {exc2.code}"})
                            return
                        except Exception as exc2:
                            self._send_json(502, {"ok": False, "error": f"上游音频代理失败: {exc2}"})
                            return
            self._send_json(exc.code, {"ok": False, "error": f"上游音频源返回 HTTP {exc.code}"})
        except Exception as exc:
            self._send_json(502, {"ok": False, "error": f"上游音频代理失败: {exc}"})


def main() -> None:
    env_port_raw = os.environ.get("AURUNE_BRIDGE_PORT", "").strip()
    default_port = int(env_port_raw) if env_port_raw.isdigit() else DEFAULT_PORT
    parser = argparse.ArgumentParser(description="Aurune local loopback bridge for CharlesPikachu/musicdl")
    parser.add_argument("--port", type=int, default=default_port, help="Loopback port (default: 28419)")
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
