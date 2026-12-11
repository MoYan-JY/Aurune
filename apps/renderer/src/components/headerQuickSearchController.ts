// SPDX-License-Identifier: GPL-3.0-only

import type { ProviderId, Track } from '@meloharbor/shared';

export interface QuickSearchSnapshot {
  results: Track[];
  searchedKey: string;
  searching: boolean;
  error: string | null;
}

export function makeQuickSearchKey(query: string, providers: readonly ProviderId[]): string {
  const trimmed = String(query || '').trim();
  if (!trimmed || providers.length === 0) return '';
  return `${trimmed}::${providers.join(',')}`;
}

export function isQuickSearchSnapshotFresh(
  snapshot: QuickSearchSnapshot,
  query: string,
  providers: readonly ProviderId[]
): boolean {
  const expectedKey = makeQuickSearchKey(query, providers);
  return Boolean(expectedKey) && snapshot.searchedKey === expectedKey;
}

/**
 * Deterministic sequence-guarded controller for HeaderQuickSearch async races (A08).
 *
 * Guarantees:
 * - Any change in query or logged-in provider set immediately bumps `seq`,
 *   cancels pending debounce, and drops any earlier in-flight response.
 * - Logout of the last platform, clearing input, closing the sheet, or unmount
 *   immediately invalidates in-flight requests and clears visible results.
 * - Results are tagged with canonical `${trimmed}::${providers.join(',')}` so the UI
 *   and Enter-to-play NEVER act on stale results from a previous keyword or provider set.
 */
export class HeaderQuickSearchController {
  private seq = 0;
  private disposed = false;
  private snapshot: QuickSearchSnapshot = {
    results: [],
    searchedKey: '',
    searching: false,
    error: null,
  };
  private readonly onChange: (next: QuickSearchSnapshot) => void;

  constructor(onChange: (next: QuickSearchSnapshot) => void) {
    this.onChange = onChange;
  }

  public getSnapshot(): QuickSearchSnapshot {
    return this.snapshot;
  }

  public getCurrentSeq(): number {
    return this.seq;
  }

  private emit(next: QuickSearchSnapshot): void {
    this.snapshot = next;
    if (!this.disposed) {
      this.onChange(next);
    }
  }

  /**
   * Immediately invalidate any in-flight search (call on every query/provider scope change,
   * close/reset, or unmount BEFORE waiting for debounce).
   */
  public invalidate(options?: { clearResults?: boolean }): number {
    this.seq += 1;
    const clearResults = options?.clearResults ?? true;
    this.emit({
      results: clearResults ? [] : this.snapshot.results,
      searchedKey: clearResults ? '' : this.snapshot.searchedKey,
      searching: false,
      error: null,
    });
    return this.seq;
  }

  public dispose(): void {
    this.disposed = true;
    this.seq += 1;
  }

  public async executeSearch(
    keywordRaw: string,
    providers: readonly ProviderId[],
    fetcher: (keyword: string, providers: ProviderId[]) => Promise<Track[]>
  ): Promise<boolean> {
    const trimmed = String(keywordRaw || '').trim();
    const providerList = [...providers];
    const searchKey = makeQuickSearchKey(trimmed, providerList);

    if (!trimmed || providerList.length === 0 || !searchKey) {
      this.invalidate({ clearResults: true });
      return false;
    }

    const seq = ++this.seq;
    this.emit({
      results: [],
      searchedKey: '',
      searching: true,
      error: null,
    });

    try {
      const tracks = await fetcher(trimmed, providerList);
      if (this.disposed || seq !== this.seq) {
        return false;
      }
      this.emit({
        results: Array.isArray(tracks) ? tracks : [],
        searchedKey: searchKey,
        searching: false,
        error: null,
      });
      return true;
    } catch (err) {
      if (this.disposed || seq !== this.seq) {
        return false;
      }
      this.emit({
        results: [],
        searchedKey: searchKey,
        searching: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }
}
