// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { BookOpen, Clock, Download, Edit3, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { SongNote } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { playbackClock } from '../audio/playbackClock';
import { usePlayerStore } from '../stores/usePlayerStore';

const MOOD_TAGS = ['深夜共鸣', '词境金句', '编曲惊艳', '练唱要点', '回忆坐标'];

function formatTs(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export const SongNotesModal: React.FC = () => {
  const open = usePlayerStore((s) => s.songNotesModalOpen);
  const close = usePlayerStore((s) => s.closeSongNotesModal);
  const targetTrack = usePlayerStore((s) => s.songNotesTargetTrack ?? s.currentTrack);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const activeLyricIndex = usePlayerStore((s) => s.activeLyricIndex);
  const seekTo = usePlayerStore((s) => s.seekTo);
  const pushToast = usePlayerStore((s) => s.pushToast);
  const isMac = usePlayerStore((s) => s.capabilities.isMac);

  const [scope, setScope] = useState<'track' | 'all'>('track');
  const [notes, setNotes] = useState<SongNote[]>([]);
  const [content, setContent] = useState('');
  const [moodTag, setMoodTag] = useState<string>('深夜共鸣');
  const [capturedTs, setCapturedTs] = useState(0);
  const [capturedExcerpt, setCapturedExcerpt] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [busy, setBusy] = useState(false);

  const loadNotes = async (activeScope: 'track' | 'all') => {
    const tid = activeScope === 'track' ? targetTrack?.trackId : undefined;
    if (activeScope === 'track' && !tid) {
      setNotes([]);
      return;
    }
    const list = await window.meloharbor.notesList(tid).catch(() => []);
    setNotes(list);
  };

  useEffect(() => {
    if (!open) return;
    const isSameAsPlaying = Boolean(targetTrack && currentTrack && targetTrack.trackId === currentTrack.trackId);
    const ts = isSameAsPlaying ? playbackClock.getTimeSec() : 0;
    const activeLine =
      isSameAsPlaying && lyrics && activeLyricIndex >= 0 ? lyrics.lines[activeLyricIndex] : null;
    setCapturedTs(ts);
    setCapturedExcerpt(activeLine?.text || '');
    setContent('');
    setEditingId(null);
    void loadNotes(scope);
  }, [open, targetTrack?.trackId, scope]);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 180);
  if (!shouldRender) return null;

  const handleAdd = async () => {
    if (!targetTrack || !content.trim() || busy) return;
    setBusy(true);
    try {
      await window.meloharbor.notesAdd({
        trackId: targetTrack.trackId,
        timestampSec: capturedTs,
        lyricExcerpt: capturedExcerpt,
        content: content.trim(),
        moodTag: moodTag || null,
      });
      setContent('');
      await loadNotes(scope);
      pushToast('已保存时间戳歌曲笔记', 'success');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async (noteId: string) => {
    if (!editingText.trim()) return;
    await window.meloharbor.notesUpdate(noteId, { content: editingText.trim() });
    setEditingId(null);
    await loadNotes(scope);
    pushToast('已更新笔记内容', 'success');
  };

  const handleDelete = async (noteId: string) => {
    await window.meloharbor.notesDelete(noteId);
    await loadNotes(scope);
    pushToast('已删除该条笔记', 'info');
  };

  const handleExportMd = async () => {
    const res = await window.meloharbor.notesExportMarkdown(
      scope === 'track' ? targetTrack?.trackId : undefined
    );
    if (res.saved) {
      pushToast(`已导出 Markdown 听歌日记：${res.filePath}`, 'success');
    } else if (res.markdown) {
      try {
        await navigator.clipboard.writeText(res.markdown);
        pushToast('已将 Markdown 听歌日记复制到剪贴板', 'info');
      } catch {
        pushToast('已取消保存', 'info');
      }
    }
  };

  return (
    <div
      data-testid="song-notes-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 92,
        background: 'rgba(3, 5, 8, 0.64)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
      }}
      onClick={close}
    >
      <MeloGlass
        dense
        interactive={false}
        className={`mh-presence-modal${isExiting ? ' is-exiting' : ''}`}
        style={{
          width: 'min(740px, 100%)',
          maxHeight: 'min(88dvh, 100%)',
          padding: 'clamp(14px, 2.8vw, 22px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          boxSizing: 'border-box',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <BookOpen size={18} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 17, fontWeight: 600, color: '#fffdf8' }}>私密歌曲笔记 · 听歌日记</div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                {targetTrack ? `当前关联：《${targetTrack.title}》 — ${targetTrack.artist}` : '浏览全部歌曲批注'}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              className={`mh-btn ${scope === 'track' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ fontSize: 11, padding: '4px 10px' }}
              onClick={() => setScope('track')}
            >
              当前歌曲
            </button>
            <button
              className={`mh-btn ${scope === 'all' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ fontSize: 11, padding: '4px 10px' }}
              onClick={() => setScope('all')}
            >
              全部日记
            </button>
            <button
              data-testid="notes-export-md-btn"
              className="mh-btn mh-btn-gold"
              style={{ fontSize: 11, padding: '5px 11px' }}
              onClick={() => void handleExportMd()}
            >
              <Download size={12} /> 导出 Markdown
            </button>
            <button className="mh-btn mh-btn-ghost" style={{ padding: 5 }} onClick={close}>
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Scrollable Composer + Notes Body (prevents 390px landscape from squashing notes list to 0px) */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            paddingRight: 4,
          }}
        >

          {/* Composer */}
          {targetTrack && (
            <div
              style={{
                padding: 14,
                borderRadius: 16,
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                display: 'flex',
                flexDirection: 'column',
                gap: 9,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--mh-accent)' }}>
                  <Clock size={13} /> 时间锚点 [{formatTs(capturedTs)}]
                </span>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  {MOOD_TAGS.map((tag) => (
                    <button
                      key={tag}
                      className={`mh-btn ${moodTag === tag ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                      style={{ fontSize: 10.5, padding: '2px 8px' }}
                      onClick={() => setMoodTag(moodTag === tag ? '' : tag)}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              </div>

              <input
                value={capturedExcerpt}
                onChange={(e) => setCapturedExcerpt(e.target.value)}
                placeholder="摘录歌词（自动捕获当前播放句，可手动微调）…"
                style={{
                  width: '100%',
                  padding: '6px 10px',
                  borderRadius: 10,
                  background: 'rgba(0,0,0,0.22)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  color: 'var(--mh-accent-soft)',
                  fontSize: 12,
                  fontStyle: 'italic',
                }}
              />

              <div style={{ display: 'flex', gap: 8 }}>
                <textarea
                  data-testid="song-note-input"
                  rows={2}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  onKeyDown={(e) => {
                    if (!e.nativeEvent.isComposing && e.keyCode !== 229 && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      void handleAdd();
                    }
                  }}
                  placeholder={`记下此刻听这句旋律的感受、故事或扒谱注脚…（${isMac ? '⌘+Enter' : 'Ctrl+Enter'} 快速保存）`}
                  style={{
                    flex: 1,
                    padding: '8px 11px',
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.06)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#fffdf8',
                    fontSize: 13,
                    resize: 'none',
                    outline: 'none',
                  }}
                />
                <button
                  data-testid="song-note-submit-btn"
                  className="mh-btn mh-btn-gold"
                  style={{ alignSelf: 'stretch', padding: '0 16px', fontSize: 12 }}
                  disabled={!content.trim() || busy}
                  onClick={() => void handleAdd()}
                >
                  <Plus size={14} /> 记录
                </button>
              </div>
            </div>
          )}

          {/* Notes List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {notes.length === 0 ? (
              <div style={{ padding: 34, textAlign: 'center', color: 'var(--mh-text-muted)', fontSize: 13 }}>
                <Sparkles size={20} color="var(--mh-accent)" style={{ marginBottom: 8, opacity: 0.7 }} />
                <div>还没有私密听歌笔记。记录的笔记仅存本机 SQLite（支持可选加密云同步），永不外泄。</div>
              </div>
            ) : (
              notes.map((note) => (
                <div
                  key={note.noteId}
                  data-testid="song-note-item"
                  style={{
                    padding: '11px 14px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        className="mh-btn mh-btn-ghost"
                        style={{ padding: '2px 7px', fontSize: 11, color: 'var(--mh-accent)' }}
                        onClick={() => {
                          if (currentTrack?.trackId === note.trackId) {
                            seekTo(note.timestampSec);
                            pushToast(`已跳转至 [${formatTs(note.timestampSec)}]`, 'info');
                          }
                        }}
                        title="点击跳转到该时间点"
                      >
                        [{formatTs(note.timestampSec)}]
                      </button>
                      {scope === 'all' && note.trackTitle && (
                        <span style={{ fontSize: 12, fontWeight: 600, color: '#fffdf8' }}>
                          《{note.trackTitle}》· {note.trackArtist}
                        </span>
                      )}
                      {note.moodTag && (
                        <span
                          style={{
                            fontSize: 10,
                            padding: '1px 7px',
                            borderRadius: 99,
                            background: 'rgba(var(--mh-accent-rgb), 0.16)',
                            color: 'var(--mh-accent-soft)',
                          }}
                        >
                          #{note.moodTag}
                        </span>
                      )}
                      <span style={{ fontSize: 10.5, color: 'var(--mh-text-muted)' }}>
                        {note.createdAt.slice(0, 16).replace('T', ' ')}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        className="mh-btn mh-btn-ghost"
                        style={{ padding: 4 }}
                        onClick={() => {
                          setEditingId(note.noteId);
                          setEditingText(note.content);
                        }}
                        title="编辑"
                      >
                        <Edit3 size={12} />
                      </button>
                      <button
                        className="mh-btn mh-btn-ghost"
                        style={{ padding: 4, color: '#f3a48e' }}
                        onClick={() => void handleDelete(note.noteId)}
                        title="删除"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  {note.lyricExcerpt && (
                    <div
                      style={{
                        borderLeft: '2px solid rgba(var(--mh-accent-rgb), 0.55)',
                        paddingLeft: 10,
                        fontSize: 12,
                        color: 'var(--mh-accent-soft)',
                        fontStyle: 'italic',
                      }}
                    >
                      “{note.lyricExcerpt}”
                    </div>
                  )}

                  {editingId === note.noteId ? (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        style={{
                          flex: 1,
                          padding: '6px 10px',
                          borderRadius: 8,
                          background: 'rgba(0,0,0,0.35)',
                          border: '1px solid rgba(var(--mh-accent-rgb), 0.4)',
                          color: '#fff',
                          fontSize: 12.5,
                        }}
                      />
                      <button className="mh-btn mh-btn-gold" style={{ fontSize: 11 }} onClick={() => void handleSaveEdit(note.noteId)}>
                        保存
                      </button>
                      <button className="mh-btn" style={{ fontSize: 11 }} onClick={() => setEditingId(null)}>
                        取消
                      </button>
                    </div>
                  ) : (
                    <div style={{ fontSize: 13, color: '#f5f2ea', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                      {note.content}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </MeloGlass>
    </div>
  );
};
