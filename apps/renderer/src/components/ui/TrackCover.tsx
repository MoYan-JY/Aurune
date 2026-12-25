// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import { Music2 } from 'lucide-react';
import type { Track } from '@meloharbor/shared';

const MAX_URLS = 600;
const urls = new Map<string, string>();
const broken = new Set<string>();

/** Same address rules as the album wall: nothing that could run code, always through the bridge. */
async function resolveCover(key: string): Promise<string | null> {
  if (/^(?:javascript|vbscript|data:text\/html|data:image\/svg)/i.test(key)) return null;
  const url = await window.meloharbor.toLocalMediaUrl(key);
  return url ? url.replace(/^http:\/\/(?!127\.0\.0\.1(?::|\/)|localhost(?::|\/))/i, 'https://') : null;
}

// One observer for all rows: a long queue only looks up the covers that come near the screen
const waiting = new Map<Element, () => void>();
let observer: IntersectionObserver | null = null;
function whenNear(el: Element, run: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    run();
    return () => undefined;
  }
  observer ??= new IntersectionObserver(
    (hits) => {
      for (const h of hits) {
        if (!h.isIntersecting) continue;
        waiting.get(h.target)?.();
        waiting.delete(h.target);
        observer?.unobserve(h.target);
      }
    },
    { rootMargin: '240px' }
  );
  waiting.set(el, run);
  observer.observe(el);
  return () => {
    waiting.delete(el);
    observer?.unobserve(el);
  };
}

function hueOf(text: string): number {
  let h = 7;
  for (const ch of text) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 360;
  return h;
}

/** Small square cover for list rows. Songs without a picture get a quiet tint of their album's own. */
export const TrackCover: React.FC<{ track: Track | null | undefined; size?: number; children?: React.ReactNode }> = ({
  track,
  size = 36,
  children,
}) => {
  const key = track?.coverCacheKey?.trim() || '';
  const tileRef = useRef<HTMLSpanElement | null>(null);
  const [url, setUrl] = useState<string | null>(() => urls.get(key) ?? null);

  useEffect(() => {
    const known = urls.get(key);
    setUrl(known ?? null);
    if (!key || known || broken.has(key) || !tileRef.current) return;
    let live = true;
    const stopWaiting = whenNear(tileRef.current, () => {
      resolveCover(key)
        .then((u) => {
          if (!u) return;
          urls.set(key, u);
          if (urls.size > MAX_URLS) urls.delete(urls.keys().next().value as string);
          if (live) setUrl(u);
        })
        .catch(() => undefined);
    });
    return () => {
      live = false;
      stopWaiting();
    };
  }, [key]);

  return (
    <span
      ref={tileRef}
      className="mh-cover-tile"
      aria-hidden="true"
      style={{ width: size, height: size, ['--mh-cover-hue' as string]: hueOf(track?.album || track?.title || '') }}
    >
      {url ? (
        <img
          key={url}
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            broken.add(key);
            urls.delete(key);
            setUrl(null);
          }}
        />
      ) : (
        <Music2 size={Math.round(size * 0.42)} strokeWidth={1.6} />
      )}
      {children}
    </span>
  );
};
