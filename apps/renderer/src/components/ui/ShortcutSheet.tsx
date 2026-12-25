// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { createPortal } from 'react-dom';
import { Keyboard, X } from 'lucide-react';
import { useAnimatedPresence } from '../../hooks/useAnimatedPresence';

type Row = [label: string, ...keys: string[]];

export function shortcutGroups(isMac: boolean): Array<{ title: string; rows: Row[] }> {
  const mod = isMac ? '⌘' : 'Ctrl';
  return [
    {
      title: '播放',
      rows: [
        ['播放或暂停', 'Space'],
        ['上一首 / 下一首', `${mod} ←`, `${mod} →`],
        ['后退 / 前进 5 秒', '←', '→'],
        ['音量加减', '↑', '↓'],
        ['静音', 'M'],
        ['重听这一句', 'R'],
        ['音效开关对比', 'B'],
      ],
    },
    {
      title: '找歌与导航',
      rows: [
        ['命令条：搜歌、切场景、开功能', `${mod} K`, '/'],
        ['在列表里选歌', '↑', '↓'],
        ['播放选中的歌', 'Enter'],
        ['打开歌曲菜单', '右键'],
        ['关闭最上面的一层', 'Esc'],
      ],
    },
    {
      title: '3D 舞台',
      rows: [
        ['上一个 / 下一个场景', '[', ']'],
        ['随机换一个场景', 'S'],
        ['写歌曲笔记', 'N'],
        ['全屏', isMac ? '⌃⌘ F' : 'F11'],
        ['这张快捷键表', '?'],
      ],
    },
  ];
}

export const ShortcutSheet: React.FC<{ open: boolean; isMac: boolean; onClose: () => void }> = ({ open, isMac, onClose }) => {
  const { shouldRender, isExiting } = useAnimatedPresence(open, 175);
  if (!shouldRender || typeof document === 'undefined') return null;
  return createPortal(
    <div
      data-testid="shortcut-sheet"
      className={`mh-sheet-scrim mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="键盘快捷键"
        className={`mh-sheet mh-presence-modal${isExiting ? ' is-exiting' : ''}`}
      >
        <header>
          <Keyboard size={18} color="var(--mh-accent)" />
          <strong>键盘快捷键</strong>
          <button type="button" className="mh-icon-btn" aria-label="关闭快捷键表" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="mh-sheet-cols">
          {shortcutGroups(isMac).map((g) => (
            <section key={g.title}>
              <h3>{g.title}</h3>
              {g.rows.map(([label, ...keys]) => (
                <div key={label} className="mh-sheet-row">
                  <span>{label}</span>
                  <span className="mh-tip-keys">
                    {keys.map((k) => (
                      <kbd key={k}>{k}</kbd>
                    ))}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
};
