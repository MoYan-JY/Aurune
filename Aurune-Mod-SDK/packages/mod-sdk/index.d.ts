// SPDX-License-Identifier: MIT

export type AuruneModCategory =
  | 'stage_theme'
  | 'ui_extension'
  | 'audio_fx'
  | 'lyric_extension'
  | 'automation'
  | 'source_provider';

export type AuruneModSlotId =
  | 'home.widget'
  | 'player.tools'
  | 'track.context_menu'
  | 'nav.page'
  | 'lyric.tab'
  | 'settings.section'
  | 'stage.canvas';

export type AuruneModPermission =
  | 'player:read'
  | 'player:control'
  | 'library:read'
  | 'library:import'
  | 'lyrics:provide'
  | 'audio_fx:preset'
  | 'ui:render'
  | 'ui:toast'
  | 'storage:kv'
  | 'net:https'
  | 'net:loopback';

export type ModIconName =
  | 'sparkles'
  | 'sliders'
  | 'music'
  | 'timer'
  | 'radio'
  | 'globe'
  | 'layers'
  | 'wand'
  | 'file-text'
  | 'headphones'
  | 'zap'
  | 'heart'
  | 'play'
  | 'pause'
  | 'refresh'
  | 'search'
  | 'shield'
  | 'puzzle';

export type ModCanvasCommand =
  | { op: 'clear' }
  | { op: 'rect'; x: number; y: number; w: number; h: number; r?: number; fill?: string; stroke?: string; alpha?: number }
  | { op: 'circle'; x: number; y: number; r: number; fill?: string; stroke?: string; alpha?: number }
  | { op: 'line'; x1: number; y1: number; x2: number; y2: number; stroke?: string; width?: number; alpha?: number }
  | { op: 'text'; x: number; y: number; text: string; fill?: string; size?: number; align?: 'left' | 'center' | 'right'; alpha?: number }
  | { op: 'bars'; x: number; y: number; w: number; h: number; values: number[]; fill?: string; gap?: number; radius?: number };

export interface ModUiListItemAction {
  label: string;
  actionId: string;
  payload?: unknown;
  variant?: 'gold' | 'active' | 'ghost' | 'default';
  icon?: ModIconName;
}

export interface ModUiListItem {
  id: string;
  title: string;
  subtitle?: string;
  badge?: string;
  thumbnailUrl?: string;
  actionId?: string;
  payload?: unknown;
  actions?: ModUiListItemAction[];
}

export type ModUiNode =
  | { type: 'card'; title?: string; subtitle?: string; badge?: string; glass?: 'surface' | 'popover' | 'subtle'; children: ModUiNode[] }
  | { type: 'stack'; direction?: 'vertical' | 'horizontal'; gap?: number; align?: 'start' | 'center' | 'end' | 'stretch'; justify?: 'start' | 'between' | 'end'; wrap?: boolean; children: ModUiNode[] }
  | { type: 'grid'; columns?: 1 | 2 | 3 | 4; gap?: number; children: ModUiNode[] }
  | { type: 'text'; value: string; variant?: 'title' | 'body' | 'muted' | 'accent' | 'mono'; align?: 'left' | 'center' | 'right' }
  | { type: 'badge'; label: string; tone?: 'accent' | 'success' | 'warn' | 'neutral' }
  | { type: 'stat'; label: string; value: string; hint?: string }
  | { type: 'button'; label: string; actionId: string; payload?: unknown; variant?: 'gold' | 'active' | 'ghost' | 'default'; icon?: ModIconName; disabled?: boolean; size?: 'sm' | 'md' }
  | { type: 'toggle'; label: string; description?: string; checked: boolean; actionId: string }
  | { type: 'slider'; label: string; min: number; max: number; step?: number; value: number; unit?: string; actionId: string }
  | { type: 'select'; label: string; value: string; options: Array<{ label: string; value: string }>; actionId: string }
  | { type: 'input'; label?: string; value: string; placeholder?: string; actionId: string; submitActionId?: string }
  | { type: 'progress'; value: number; max?: number; label?: string }
  | { type: 'list'; emptyText?: string; items: ModUiListItem[] }
  | { type: 'image'; src: string; alt?: string; width?: number; height?: number; radius?: number }
  | { type: 'link'; label: string; url: string; variant?: 'default' | 'accent' | 'muted' }
  | { type: 'tabs'; activeId: string; actionId: string; tabs: Array<{ id: string; label: string; badge?: string }> }
  | { type: 'divider' }
  | { type: 'canvas_2d'; width?: number; height: number; commands: ModCanvasCommand[] };

export interface AuruneModAudioPreset {
  id: string;
  name: string;
  badge?: string;
  subtitle?: string;
  accentColor?: string;
  spatialMode?: 'off' | 'dome_714_brir' | 'stage_51_ooh' | 'bs2b_nearfield';
  params: {
    bassBoost: number;
    clarity: number;
    stereoWidth: number;
    tubeWarmth: number;
    crossfeed: number;
    surroundReverb: number;
  };
  voicing?: {
    lowShelfDb?: number;
    mudCutDb?: number;
    presenceDb?: number;
    airShelfDb?: number;
    fatigueCutDb?: number;
  };
}

export interface ModSettingField {
  key: string;
  label: string;
  description?: string;
  type: 'boolean' | 'number' | 'string' | 'select' | 'password';
  defaultValue: boolean | number | string;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ label: string; value: string }>;
}

export interface AuruneModCommandDeclaration {
  id: string;
  title: string;
  subtitle?: string;
  icon?: ModIconName;
}

export interface AuruneModManifestV2 {
  schemaVersion: 2;
  apiVersion: '2.0' | '2.1' | `2.${number}`;
  minHostVersion?: string;
  id: string;
  name: string;
  version: string;
  author: string;
  description?: string;
  homepage?: string;
  license?: string;
  badgeText?: string;
  categories: AuruneModCategory[];
  permissions: AuruneModPermission[];
  networkDomains?: string[];
  localBridgePorts?: number[];
  companionBridge?: {
    runtime: 'python';
    script: string;
    port: number;
    healthPath?: string;
    pipPackages?: string[];
    importCheckModule?: string;
    autoInstallDeps?: boolean;
    pythonVersionRange?: string;
    dependencyLockSha256?: string;
    allowExternalManualBridge?: boolean;
    displayName?: string;
  };
  commands?: AuruneModCommandDeclaration[];
  entry?: string;
  slots?: Array<{
    slot: AuruneModSlotId;
    id: string;
    title: string;
    icon?: ModIconName;
    order?: number;
  }>;
  theme?: {
    baseEngine?: 'three_spatial' | 'canvas2d' | 'dom_editorial';
    baseStageMode?: string;
    accentColor?: string;
    cssVariables?: Record<string, string>;
    modeTuning?: Record<string, number>;
  };
  audioPresets?: AuruneModAudioPreset[];
  settingsSchema?: ModSettingField[];
  config?: Record<string, string | number | boolean>;
}

export interface ModHostInfo {
  appVersion: string;
  apiVersion: string;
  platform: 'desktop' | 'web' | 'android' | 'ios';
  locale: string;
  accentHex: string;
}

export interface ModAudioTelemetry {
  bass: number;
  mid: number;
  high: number;
  rms: number;
  beat: number;
  timeSec: number;
}

export interface ModSourceTrackCandidate {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
  coverUrl?: string;
  streamUrl?: string;
  lossless?: boolean;
  codec?: string;
  /** Optional platform/sub-source label (e.g. "酷我", "QQ音乐") */
  sourceLabel?: string;
  /** Optional owning Mod display name */
  modName?: string;
  /** Optional concise source badge shown inside Aurune library/favorites/playlists */
  modBadge?: string;
  /** Default true on collection/import so track also joins Aurune Favorites */
  favorite?: boolean;
}

export interface ModPlayerSnapshot {
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  volume: number;
  track: {
    trackId: string;
    title: string;
    artist: string;
    album: string;
    source: string;
    durationMs: number;
    audioSpec?: {
      codec?: string;
      sampleRate?: number;
      bitDepth?: number;
      bitrateKbps?: number;
      lossless?: boolean;
    };
  } | null;
}

export interface ModNetResponse {
  ok: boolean;
  status: number;
  contentType?: string;
  bodyText: string;
  error?: string;
}

export interface ModUiBuilderHelpers {
  card(props: Omit<Extract<ModUiNode, { type: 'card' }>, 'type' | 'children'>, children: ModUiNode[]): ModUiNode;
  stack(props: Omit<Extract<ModUiNode, { type: 'stack' }>, 'type' | 'children'>, children: ModUiNode[]): ModUiNode;
  row(children: ModUiNode[], gap?: number): ModUiNode;
  grid(columns: 1 | 2 | 3 | 4, children: ModUiNode[], gap?: number): ModUiNode;
  text(value: string, variant?: 'title' | 'body' | 'muted' | 'accent' | 'mono'): ModUiNode;
  badge(label: string, tone?: 'accent' | 'success' | 'warn' | 'neutral'): ModUiNode;
  stat(label: string, value: string, hint?: string): ModUiNode;
  button(
    label: string,
    actionId: string,
    opts?: Omit<Extract<ModUiNode, { type: 'button' }>, 'type' | 'label' | 'actionId'>
  ): ModUiNode;
  toggle(label: string, checked: boolean, actionId: string, description?: string): ModUiNode;
  slider(
    label: string,
    value: number,
    min: number,
    max: number,
    actionId: string,
    opts?: { step?: number; unit?: string }
  ): ModUiNode;
  select(
    label: string,
    value: string,
    options: Array<{ label: string; value: string }>,
    actionId: string
  ): ModUiNode;
  input(
    value: string,
    actionId: string,
    opts?: { label?: string; placeholder?: string; submitActionId?: string }
  ): ModUiNode;
  progress(value: number, max?: number, label?: string): ModUiNode;
  list(items: ModUiListItem[], emptyText?: string): ModUiNode;
  image(src: string, opts?: { alt?: string; width?: number; height?: number; radius?: number }): ModUiNode;
  link(label: string, url: string, variant?: 'default' | 'accent' | 'muted'): ModUiNode;
  tabs(tabs: Array<{ id: string; label: string; badge?: string }>, activeId: string, actionId: string): ModUiNode;
  divider(): ModUiNode;
  canvas2d(height: number, commands: ModCanvasCommand[], width?: number): ModUiNode;
}

export type AuruneModEventName =
  | 'track:changed'
  | 'playback:state'
  | 'config:changed'
  | 'lyrics:line'
  | 'track:selected'
  | 'audio:telemetry'
  | 'companion:status';

export interface AuruneModContext {
  readonly modId: string;
  readonly manifest: AuruneModManifestV2;
  readonly config: Record<string, string | number | boolean>;
  readonly host: {
    getInfo(): Promise<ModHostInfo>;
  };
  readonly ui: ModUiBuilderHelpers & {
    updateSlot(slotId: AuruneModSlotId, node: ModUiNode, title?: string): Promise<{ ok: boolean }>;
    clearSlot(slotId: AuruneModSlotId): Promise<{ ok: boolean }>;
    toast(message: string, tone?: 'info' | 'success' | 'warn'): Promise<{ ok: boolean }>;
    copyText(text: string): Promise<{ ok: boolean }>;
  };
  readonly player: {
    getState(): Promise<ModPlayerSnapshot>;
    getLyrics(): Promise<{
      sourceLabel?: string;
      lines: Array<{ startMs: number; text: string; translation?: string; romaji?: string }>;
      activeIndex: number;
    } | null>;
    getQueue(): Promise<Array<{ trackId: string; title: string; artist: string; album?: string; durationMs?: number }>>;
    play(): Promise<void>;
    pause(): Promise<void>;
    toggle(): Promise<void>;
    next(): Promise<void>;
    prev(): Promise<void>;
    seek(sec: number): Promise<void>;
    playTrack(candidate: ModSourceTrackCandidate, opts?: { goToStage?: boolean }): Promise<{ ok: boolean }>;
    playQueue(candidates: ModSourceTrackCandidate[], startIndex?: number): Promise<{ ok: boolean }>;
    enqueue(candidate: ModSourceTrackCandidate): Promise<{ ok: boolean }>;
  };
  readonly library: {
    search(keyword: string): Promise<Array<{ trackId: string; title: string; artist: string; album: string }>>;
    getPlaylists(): Promise<Array<{ id: string; name: string; trackCount: number }>>;
    importTracks(
      playlistName: string,
      tracks: ModSourceTrackCandidate[]
    ): Promise<{ imported: number }>;
  };
  readonly audioFx: {
    registerPreset(preset: AuruneModAudioPreset): Promise<{ ok: boolean; fullPresetId: string }>;
    applyPreset(presetId: string): Promise<{ ok: boolean }>;
  };
  readonly storage: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<{ ok: boolean; error?: string }>;
    remove(key: string): Promise<{ ok: boolean }>;
    keys(): Promise<string[]>;
  };
  readonly net: {
    fetch(
      url: string,
      opts?: {
        method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD';
        headers?: Record<string, string>;
        body?: string;
        timeoutMs?: number;
      }
    ): Promise<ModNetResponse>;
  };
  readonly events: {
    on(event: AuruneModEventName, handler: (payload: unknown) => void): () => void;
  };
}

export interface AuruneModDefinition {
  onActivate?(ctx: AuruneModContext): void | Promise<void>;
  onDeactivate?(ctx: AuruneModContext): void | Promise<void>;
  onConfigChanged?(ctx: AuruneModContext, config: Record<string, string | number | boolean>): void | Promise<void>;
  onCommand?(ctx: AuruneModContext, cmd: { commandId: string }): void | Promise<void>;
  onAction?(
    ctx: AuruneModContext,
    action: { slotId: AuruneModSlotId; actionId: string; payload?: unknown }
  ): void | Promise<void>;
  lyricsProvider?: {
    search(
      ctx: AuruneModContext,
      query: { title: string; artist: string; album?: string; durationMs?: number; trackId?: string; source?: string }
    ): Promise<{ lrcText?: string; translatedLrcText?: string; romajiLrcText?: string; sourceLabel?: string } | null>;
  };
  sourceProvider?: {
    searchTracks(ctx: AuruneModContext, keyword: string): Promise<ModSourceTrackCandidate[]>;
    resolveStream?(ctx: AuruneModContext, id: string, candidate?: ModSourceTrackCandidate): Promise<string | null>;
  };
}

export declare function defineAuruneMod(def: AuruneModDefinition): AuruneModDefinition;
export declare const ui: ModUiBuilderHelpers;
