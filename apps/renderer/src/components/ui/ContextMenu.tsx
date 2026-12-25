// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRetainedPresence } from '../../hooks/useAnimatedPresence';

export interface MenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  hint?: string;
  danger?: boolean;
  active?: boolean;
  disabled?: boolean;
  /** Draws a line above this item */
  separated?: boolean;
  run: () => void;
}

interface OpenMenu {
  x: number;
  y: number;
  title?: string;
  subtitle?: string;
  items: MenuItem[];
  serial: number;
}

let serial = 0;
let current: OpenMenu | null = null;
let notify: ((menu: OpenMenu | null) => void) | null = null;

export function openContextMenu(
  at: { clientX: number; clientY: number },
  items: MenuItem[],
  head: { title?: string; subtitle?: string } = {}
): void {
  if (items.length === 0) return;
  serial += 1;
  current = { x: at.clientX, y: at.clientY, items, serial, ...head };
  notify?.(current);
}

/** Closes the menu; says whether there was one, so Escape and Back can stop there. */
export function closeContextMenu(): boolean {
  if (!current) return false;
  current = null;
  notify?.(null);
  return true;
}

/** Keeps the menu on screen and tells which corner it grows from. */
export function placeMenu(
  x: number,
  y: number,
  w: number,
  h: number,
  vw: number,
  vh: number
): { left: number; top: number; origin: string } {
  const pad = 10;
  const toLeft = x + w + pad > vw && x - w > pad;
  const toTop = y + h + pad > vh && y - h > pad;
  const left = Math.max(pad, Math.min(vw - w - pad, toLeft ? x - w : x));
  const top = Math.max(pad, Math.min(vh - h - pad, toTop ? y - h : y));
  return { left, top, origin: `${toLeft ? '100%' : '0'} ${toTop ? '100%' : '0'}` };
}

export const ContextMenuHost: React.FC = () => {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const { value: shown, isExiting } = useRetainedPresence(menu, 130);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number; origin: string } | null>(null);
  const [focusIdx, setFocusIdx] = useState(-1);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    notify = setMenu;
    return () => {
      notify = null;
      current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (!menu || !boxRef.current) return;
    setPlace(
      placeMenu(menu.x, menu.y, boxRef.current.offsetWidth, boxRef.current.offsetHeight, window.innerWidth, window.innerHeight)
    );
    setFocusIdx(-1);
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    boxRef.current.focus({ preventScroll: true });
  }, [menu]);

  useEffect(() => {
    if (!menu) {
      returnFocus.current?.focus?.({ preventScroll: true });
      returnFocus.current = null;
      return;
    }
    const outside = (e: Event) => {
      if (!(e.target instanceof Node) || !boxRef.current?.contains(e.target)) closeContextMenu();
    };
    const close = () => void closeContextMenu();
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('wheel', outside, { capture: true, passive: true });
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('wheel', outside, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  if (!shown || typeof document === 'undefined') return null;

  const enabled = shown.items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);
  const step = (dir: 1 | -1) => {
    const at = enabled.indexOf(focusIdx);
    setFocusIdx(enabled[at < 0 ? (dir > 0 ? 0 : enabled.length - 1) : (at + dir + enabled.length) % enabled.length] ?? -1);
  };
  const choose = (it: MenuItem) => {
    if (it.disabled) return;
    closeContextMenu();
    it.run();
  };

  return createPortal(
    <div
      key={shown.serial}
      ref={boxRef}
      role="menu"
      tabIndex={-1}
      data-testid="context-menu"
      aria-label={shown.title ? `${shown.title} 的操作` : '操作菜单'}
      className={`mh-menu${place ? ' is-placed' : ''}${isExiting ? ' is-exiting' : ''}`}
      style={{ left: place?.left ?? shown.x, top: place?.top ?? shown.y, transformOrigin: place?.origin }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') step(e.key === 'ArrowDown' ? 1 : -1);
        else if (e.key === 'Home') setFocusIdx(enabled[0] ?? -1);
        else if (e.key === 'End') setFocusIdx(enabled[enabled.length - 1] ?? -1);
        else if (e.key === 'Enter' && focusIdx >= 0) choose(shown.items[focusIdx]);
        else if (e.key === 'Tab') closeContextMenu();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {shown.title && (
        <div className="mh-menu-head">
          <strong>{shown.title}</strong>
          {shown.subtitle && <span>{shown.subtitle}</span>}
        </div>
      )}
      {shown.items.map((it, i) => (
        <React.Fragment key={it.id}>
          {it.separated && <div className="mh-menu-line" role="separator" />}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-testid={`menu-${it.id}`}
            disabled={it.disabled}
            className={`mh-menu-item${i === focusIdx ? ' is-focused' : ''}${it.danger ? ' is-danger' : ''}${it.active ? ' is-on' : ''}`}
            onPointerMove={() => i !== focusIdx && !it.disabled && setFocusIdx(i)}
            onClick={() => choose(it)}
          >
            <span className="mh-menu-icon">{it.icon}</span>
            <span className="mh-menu-label">{it.label}</span>
            {it.hint && <span className="mh-menu-hint">{it.hint}</span>}
          </button>
        </React.Fragment>
      ))}
    </div>,
    document.body
  );
};
