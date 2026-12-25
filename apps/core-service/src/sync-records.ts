// SPDX-License-Identifier: GPL-3.0-only

import type { LibraryDatabase } from '@meloharbor/library';
import type { AppSettings, TrackMoodTheme } from '@meloharbor/shared';
import { sanitizeSyncRecord, type SyncRecord } from '@meloharbor/sync-protocol';

export function buildLocalSyncRecords(db: LibraryDatabase): SyncRecord[] {
  const records: SyncRecord[] = [];
  const settings = db.getSettings();
  const { backdropPath: _omitLocalPath, ...safeVisual } = settings.visual;
  const visualUpdatedAt = db.getKv<string>('syncVisualUpdatedAt') || new Date(0).toISOString();
  records.push(
    sanitizeSyncRecord({
      key: 'visual:default',
      namespace: 'visual_settings',
      updatedAt: visualUpdatedAt,
      payload: {
        ...safeVisual,
        backdropType:
          safeVisual.backdropType === 'builtin_video' ? 'builtin_video' : 'builtin_harbor',
      },
    })
  );

  for (const theme of db.listAllTrackThemes()) {
    records.push(
      sanitizeSyncRecord({
        key: `theme:${theme.trackId}`,
        namespace: 'ai_theme',
        updatedAt: theme.generatedAt,
        payload: {
          trackId: theme.trackId,
          moodLabel: theme.moodLabel,
          poetLine: theme.poetLine ?? null,
          dark: theme.dark,
          light: theme.light,
          source: theme.source,
          modelUsed: theme.modelUsed ?? null,
          generatedAt: theme.generatedAt,
        },
      })
    );
  }

  for (const pl of db.listCustomPlaylistsWithTrackIds()) {
    records.push(
      sanitizeSyncRecord({
        key: `playlist:${pl.playlistId}`,
        namespace: 'custom_playlist',
        updatedAt: pl.updatedAt,
        payload: {
          playlistId: pl.playlistId,
          name: pl.name,
          description: pl.description,
          trackIds: pl.trackIds,
        },
      })
    );
  }

  for (const pref of db.listAllTrackLyricPrefs()) {
    records.push(
      sanitizeSyncRecord({
        key: `lyric_offset:${pref.trackId}`,
        namespace: 'lyric_offset',
        updatedAt: pref.updatedAt,
        payload: {
          trackId: pref.trackId,
          offsetMs: pref.offsetMs,
          preferredSource: pref.preferredSource ?? null,
        },
      })
    );
  }

  for (const note of db.listSongNotes()) {
    records.push(
      sanitizeSyncRecord({
        key: `note:${note.noteId}`,
        namespace: 'song_note',
        updatedAt: note.updatedAt,
        payload: {
          noteId: note.noteId,
          trackId: note.trackId,
          timestampSec: note.timestampSec,
          lyricExcerpt: note.lyricExcerpt,
          content: note.content,
          moodTag: note.moodTag ?? null,
          createdAt: note.createdAt,
        },
      })
    );
  }

  for (const del of db.listSyncDeletions()) {
    records.push(
      sanitizeSyncRecord({
        key: del.entity === 'playlist' ? `playlist:${del.id}` : `note:${del.id}`,
        namespace: del.entity === 'playlist' ? 'custom_playlist' : 'song_note',
        updatedAt: del.deletedAt,
        deleted: true,
        payload: {},
      })
    );
  }

  return records;
}

function applyDeletion(db: LibraryDatabase, rec: SyncRecord): void {
  const id = rec.key.slice(rec.key.indexOf(':') + 1);
  if (!id) return;
  if (rec.namespace === 'custom_playlist') db.applySyncedPlaylistDeletion(id, rec.updatedAt);
  else if (rec.namespace === 'song_note') db.applySyncedSongNoteDeletion(id, rec.updatedAt);
}

export function applyPulledSyncRecords(db: LibraryDatabase, pulled: SyncRecord[]): void {
  // Deletions first: older clients stored the same note under a second key (`song_note:<id>`), and that
  // stale copy must not bring a deleted note back.
  const ordered = [...pulled.filter((r) => r.deleted), ...pulled.filter((r) => !r.deleted)];
  for (const rec of ordered) {
    try {
      if (rec.deleted) {
        applyDeletion(db, rec);
      } else if (rec.namespace === 'visual_settings') {
        const cur = db.getSettings();
        const p = rec.payload as Partial<AppSettings['visual']>;
        db.updateSettings({
          visual: {
            ...cur.visual,
            ...p,
            backdropPath: cur.visual.backdropPath, // Never overwrite local machine paths
          },
        });
        db.setKv('syncVisualUpdatedAt', rec.updatedAt);
      } else if (rec.namespace === 'ai_theme') {
        const p = rec.payload as unknown as TrackMoodTheme;
        if (p.trackId && p.dark && p.light && db.getTrackById(p.trackId)) {
          db.saveTrackTheme(p);
        }
      } else if (rec.namespace === 'custom_playlist') {
        const p = rec.payload as {
          playlistId?: string;
          name?: string;
          description?: string | null;
          trackIds?: string[];
        };
        if (p.playlistId && p.name) {
          db.applySyncedPlaylist({
            playlistId: p.playlistId,
            name: p.name,
            description: p.description ?? null,
            trackIds: Array.isArray(p.trackIds) ? p.trackIds.map(String) : null,
            updatedAt: rec.updatedAt,
          });
        }
      } else if (rec.namespace === 'lyric_offset') {
        const p = rec.payload as { trackId?: string; offsetMs?: number; preferredSource?: string | null };
        if (p.trackId && db.getTrackById(p.trackId)) {
          db.saveTrackLyricPrefs(p.trackId, {
            offsetMs: Number(p.offsetMs ?? 0),
            preferredSource: p.preferredSource ?? null,
            updatedAt: rec.updatedAt,
          });
        }
      } else if (rec.namespace === 'song_note') {
        const p = rec.payload as {
          noteId?: string;
          trackId?: string;
          timestampSec?: number;
          lyricExcerpt?: string;
          content?: string;
          moodTag?: string | null;
          createdAt?: string;
        };
        if (p.noteId && p.trackId && p.content) {
          db.applySyncedSongNote({
            noteId: p.noteId,
            trackId: p.trackId,
            timestampSec: Number(p.timestampSec || 0),
            lyricExcerpt: String(p.lyricExcerpt || ''),
            content: String(p.content),
            moodTag: p.moodTag ?? null,
            createdAt: p.createdAt || rec.updatedAt,
            updatedAt: rec.updatedAt,
          });
        }
      }
    } catch {
      // Isolate single record merge error
    }
  }
}

/** Applies one finished sync run: remote changes first, then remembers which playlists the server now holds. */
export function applySyncOutcome(db: LibraryDatabase, local: SyncRecord[], pulled: SyncRecord[]): void {
  applyPulledSyncRecords(db, pulled);
  const pulledKeys = new Set(pulled.map((r) => r.key));
  for (const rec of local) {
    if (rec.namespace !== 'custom_playlist' || rec.deleted || pulledKeys.has(rec.key)) continue;
    const p = rec.payload as { playlistId: string; trackIds: string[] };
    db.confirmSyncedPlaylist(p.playlistId, rec.updatedAt, p.trackIds);
  }
}
