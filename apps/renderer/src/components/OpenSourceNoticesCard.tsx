import React, { useState } from 'react';
import { ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import {
  APP_VERSION,
  OPEN_SOURCE_COMPLIANCE_SUMMARY,
  OPEN_SOURCE_NOTICES,
  PROJECT_COPYRIGHT_NOTICE,
  PROJECT_LICENSE_NAME,
} from '@meloharbor/shared';

/**
 * OpenSourceNoticesCard:
 * Displayed at the very bottom of Settings drawers (`ScenePanel` & `MeCenterDrawer`),
 * listing every open-source runtime & tooling library and its license used in MeloHarbor.
 */
export const OpenSourceNoticesCard: React.FC = () => {
  const [expanded, setExpanded] = useState(false);

  const runtimeItems = OPEN_SOURCE_NOTICES.filter((i) => i.category === 'runtime');
  const toolingItems = OPEN_SOURCE_NOTICES.filter((i) => i.category === 'tooling');

  return (
    <div
      data-testid="open-source-notices-card"
      style={{
        marginTop: 10,
        padding: 12,
        borderRadius: 14,
        background: 'rgba(255, 255, 255, 0.03)',
        border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={14} color="var(--mh-accent)" />
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
            开源组件与许可协议声明 (v{APP_VERSION})
          </span>
        </div>
        <button
          type="button"
          data-testid="toggle-oss-notices-btn"
          className="mh-btn mh-btn-ghost"
          style={{ fontSize: 11, padding: '3px 8px' }}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? (
            <>
              收起清单 <ChevronUp size={12} />
            </>
          ) : (
            <>
              展开全部 ({OPEN_SOURCE_NOTICES.length} 项) <ChevronDown size={12} />
            </>
          )}
        </button>
      </div>

      <div
        data-testid="project-license-banner"
        style={{
          padding: '7px 10px',
          borderRadius: 10,
          background: 'rgba(var(--mh-accent-rgb), 0.12)',
          border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
        }}
      >
        <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--mh-accent-soft)' }}>
          本项目开源协议：{PROJECT_LICENSE_NAME}
        </div>
        <div style={{ fontSize: 10.5, color: 'rgba(245, 240, 230, 0.78)' }}>
          {PROJECT_COPYRIGHT_NOTICE}
        </div>
      </div>

      <div style={{ fontSize: 11, color: 'rgba(235, 228, 214, 0.74)', lineHeight: 1.5 }}>
        {OPEN_SOURCE_COMPLIANCE_SUMMARY}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        <span
          style={{
            fontSize: 10,
            padding: '2px 7px',
            borderRadius: 999,
            background: 'rgba(230, 195, 122, 0.22)',
            color: '#fff4d2',
            border: '1px solid rgba(230, 195, 122, 0.5)',
            fontWeight: 600,
          }}
        >
          主协议 GPL-3.0
        </span>
        <span
          style={{
            fontSize: 10,
            padding: '2px 7px',
            borderRadius: 999,
            background: 'rgba(var(--mh-accent-rgb), 0.14)',
            color: 'var(--mh-accent-soft)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
          }}
        >
          MIT × {OPEN_SOURCE_NOTICES.filter((i) => i.license === 'MIT').length}
        </span>
        <span
          style={{
            fontSize: 10,
            padding: '2px 7px',
            borderRadius: 999,
            background: 'rgba(112, 184, 255, 0.12)',
            color: '#9fd0ff',
            border: '1px solid rgba(112, 184, 255, 0.26)',
          }}
        >
          Apache-2.0 × {OPEN_SOURCE_NOTICES.filter((i) => i.license === 'Apache-2.0').length}
        </span>
        <span
          style={{
            fontSize: 10,
            padding: '2px 7px',
            borderRadius: 999,
            background: 'rgba(162, 240, 193, 0.12)',
            color: '#aef5ca',
            border: '1px solid rgba(162, 240, 193, 0.26)',
          }}
        >
          ISC × {OPEN_SOURCE_NOTICES.filter((i) => i.license === 'ISC').length}
        </span>
      </div>

      {expanded && (
        <div
          data-testid="open-source-notices-list"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            paddingTop: 6,
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, color: '#fffdf8' }}>
            一、内置运行时开源组件（{runtimeItems.length} 项）
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {runtimeItems.map((item) => (
              <div
                key={item.name}
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                  gap: 8,
                  fontSize: 10.5,
                  padding: '4px 6px',
                  borderRadius: 7,
                  background: 'rgba(255, 255, 255, 0.025)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontWeight: 600, color: '#fffdf8' }}>{item.name}</span>{' '}
                  <span style={{ color: 'rgba(235,228,214,0.52)' }}>v{item.version}</span>
                  <div style={{ fontSize: 10, color: 'rgba(235,228,214,0.68)' }}>{item.purpose}</div>
                </div>
                <span
                  style={{
                    flexShrink: 0,
                    fontSize: 10,
                    fontWeight: 600,
                    color: 'var(--mh-accent)',
                  }}
                >
                  {item.license}
                </span>
              </div>
            ))}
          </div>

          <div style={{ fontSize: 11, fontWeight: 600, color: '#fffdf8', marginTop: 4 }}>
            二、开发构建与测试工具链（{toolingItems.length} 项 · 仅研发期使用）
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {toolingItems.map((item) => (
              <div
                key={item.name}
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                  gap: 8,
                  fontSize: 10.5,
                  padding: '4px 6px',
                  borderRadius: 7,
                  background: 'rgba(255, 255, 255, 0.02)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontWeight: 600, color: '#fffdf8' }}>{item.name}</span>{' '}
                  <span style={{ color: 'rgba(235,228,214,0.52)' }}>v{item.version}</span>
                  <div style={{ fontSize: 10, color: 'rgba(235,228,214,0.64)' }}>{item.purpose}</div>
                </div>
                <span
                  style={{
                    flexShrink: 0,
                    fontSize: 10,
                    fontWeight: 600,
                    color: 'rgba(235,228,214,0.78)',
                  }}
                >
                  {item.license}
                </span>
              </div>
            ))}
          </div>

          <div style={{ fontSize: 10, color: 'rgba(235,228,214,0.58)', lineHeight: 1.5, paddingTop: 2 }}>
            可选外部工具：FFmpeg (LGPL/GPL) 与 mpv (LGPL/GPL) 未随本软件打包或分发，仅在您本机已自行安装时通过外部进程按需探测调用。
          </div>
        </div>
      )}
    </div>
  );
};
