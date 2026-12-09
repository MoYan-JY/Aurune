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
  | { type: 'list'; emptyText?: string; items: Array<{ id: string; title: string; subtitle?: string; badge?: string; actionId?: string; payload?: unknown }> }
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
  type: 'boolean' | 'number' | 'string' | 'select';
  defaultValue: boolean | number | string;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ label: string; value: string }>;
}

export interface AuruneModManifestV2 {
  schemaVersion: 2;
  apiVersion: '2.0';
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
  list(items: Extract<ModUiNode, { type: 'list' }>['items'], emptyText?: string): ModUiNode;
  divider(): ModUiNode;
  canvas2d(height: number, commands: ModCanvasCommand[], width?: number): ModUiNode;
}

export interface AuruneModContext {
  readonly modId: string;
  readonly manifest: AuruneModManifestV2;
  readonly config: Record<string, string | number | boolean>;
  readonly ui: ModUiBuilderHelpers & {
    updateSlot(slotId: AuruneModSlotId, node: ModUiNode, title?: string): Promise<{ ok: boolean }>;
    clearSlot(slotId: AuruneModSlotId): Promise<{ ok: boolean }>;
    toast(message: string, tone?: 'info' | 'success' | 'warn'): Promise<{ ok: boolean }>;
  };
  readonly player: {
    getState(): Promise<ModPlayerSnapshot>;
    play(): Promise<void>;
    pause(): Promise<void>;
    toggle(): Promise<void>;
    next(): Promise<void>;
    prev(): Promise<void>;
    seek(sec: number): Promise<void>;
  };
  readonly library: {
    search(keyword: string): Promise<Array<{ trackId: string; title: string; artist: string; album: string }>>;
    getPlaylists(): Promise<Array<{ id: string; name: string; trackCount: number }>>;
    importTracks(
      playlistName: string,
      tracks: Array<{ id: string; title: string; artist: string; album?: string; streamUrl?: string }>
    ): Promise<{ imported: number }>;
  };
  readonly audioFx: {
    registerPreset(preset: AuruneModAudioPreset): Promise<{ ok: boolean; fullPresetId: string }>;
    applyPreset(presetId: string): Promise<{ ok: boolean }>;
  };
  readonly storage: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<{ ok: boolean; error?: string }>;
  };
  readonly net: {
    fetch(
      url: string,
      opts?: { method?: 'GET' | 'POST' | 'HEAD'; headers?: Record<string, string>; body?: string; timeoutMs?: number }
    ): Promise<ModNetResponse>;
  };
  readonly events: {
    on(event: 'track:changed' | 'playback:state' | 'config:changed', handler: (payload: unknown) => void): () => void;
  };
}

export interface AuruneModDefinition {
  onActivate?(ctx: AuruneModContext): void | Promise<void>;
  onDeactivate?(ctx: AuruneModContext): void | Promise<void>;
  onAction?(
    ctx: AuruneModContext,
    action: { slotId: AuruneModSlotId; actionId: string; payload?: unknown }
  ): void | Promise<void>;
  lyricsProvider?: {
    search(
      ctx: AuruneModContext,
      query: { title: string; artist: string; album?: string; durationMs?: number }
    ): Promise<{ lrcText?: string; translatedLrcText?: string; sourceLabel?: string } | null>;
  };
  sourceProvider?: {
    searchTracks(
      ctx: AuruneModContext,
      keyword: string
    ): Promise<Array<{ id: string; title: string; artist: string; album?: string; durationMs?: number; coverUrl?: string; streamUrl?: string }>>;
    resolveStream?(ctx: AuruneModContext, id: string): Promise<string | null>;
  };
}

export declare function defineAuruneMod(def: AuruneModDefinition): AuruneModDefinition;
export declare const ui: ModUiBuilderHelpers;
