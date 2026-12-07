// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { DEFAULT_MASTER_FX_SETTINGS } from './master-fx.js';
import type {
  AppSettings,
  AudioSettings,
  DesktopSettings,
  EqPresetId,
  UpdateSettings,
  UserProfileSettings,
  VisualSettings,
} from './types.js';

export const APP_NAME = 'Aurune';
export const APP_VERSION = 'Beta v2.5.2';
export const APP_SEMVER = '2.5.2-beta.0';
export const MAC_APP_VERSION = APP_VERSION;
export const MAC_APP_SEMVER = APP_SEMVER;
export const ANDROID_APP_VERSION = 'Beta v1.2.3';
export const ANDROID_APP_SEMVER = '1.2.3-beta.0';
export const ANDROID_VERSION_CODE = 10203;
export const LOCAL_PROTOCOL_SCHEME = 'meloharbor-local';

/**
 * 4-tier anti-404 macOS update manifest feeds (strictly independent of Windows/Android `/releases/latest/`).
 * Uses Cloudflare Edge `/mac/manifest-mac.json` + GitHub rolling pointer tag `mac-latest`.
 */
export const DEFAULT_MAC_UPDATE_FEED_URLS: readonly string[] = [
  'https://dl.moyan-aurune.workers.dev/mac/manifest-mac.json',
  'https://gh-proxy.org/https://github.com/MoYan-JY/Aurune/releases/download/mac-latest/manifest-mac.json',
  'https://ghfast.top/https://github.com/MoYan-JY/Aurune/releases/download/mac-latest/manifest-mac.json',
  'https://github.com/MoYan-JY/Aurune/releases/download/mac-latest/manifest-mac.json',
] as const;

export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_PRESETS: Record<Exclude<EqPresetId, 'custom'>, { label: string; bands: number[] }> = {
  flat: {
    label: '原生平直',
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  harbor_warm: {
    label: '港湾暖声',
    bands: [2.5, 2.0, 1.5, 0.5, 0, -0.5, 0.5, 1.5, 2.0, 1.0],
  },
  vocal_air: {
    label: '清澈人声',
    bands: [-1.5, -1.0, 0, 1.0, 2.5, 3.0, 2.5, 1.5, 1.0, 0.5],
  },
  midnight_bass: {
    label: '深夜低潜',
    bands: [4.5, 3.5, 2.0, 0.5, -0.5, -1.0, 0, 0.5, 1.0, 0.5],
  },
  acoustic_live: {
    label: '现场原声',
    bands: [1.0, 0.5, 0, 0.5, 1.0, 1.5, 2.0, 2.5, 2.0, 1.5],
  },
};

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.flac',
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.wma',
  '.ape',
  '.alac',
  '.aiff',
  '.aif',
]);

export const SUPPORTED_IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.bmp',
]);

export const SUPPORTED_VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.m4v',
  '.mov',
  '.webm',
]);

export const DEFAULT_VISUAL_SETTINGS: VisualSettings = {
  scene: 'startide',
  startidePreset: 'nebula_vortex',
  stageArchitecture: 'preset',
  backgroundLayerId: 'bg_halftone_paper',
  lyricLayerId: 'lyric_clockwork_astrolabe',
  stageChromeStyle: 'classic_bar',
  dockCollapsed: false,
  showUpNextToast: true,
  showBottomMiniLyric: true,
  showStageHudTag: true,
  stageLayout: 'panoramic',
  interactionMode: 'split',
  particlesEnabled: true,
  overlayParticlesOnCustom: true,
  backdropType: 'builtin_harbor',
  backdropPath: '',
  backdropFocusX: 0.5,
  backdropFocusY: 0.5,
  portraitBlurFill: true,
  motion: 1.0,
  dim: 0.14,
  lyricSize: 62,
  showNextLine: true,
  showTranslation: true,
  showRomaji: false,
  lyricOffsetMs: 0,
  spark: true,
  glassDispersion: true,
  adaptiveSmoke: true,
  adaptiveCoverAccent: false,
  weatherSyncEnabled: false,
  chorusIgnitionEnabled: true,
  beatFxMode: 'analyzed_only',
  randomModePerSong: false,
  aiThemeEnabled: false,
  modeTunings: {},
  themeAccent: '#e6c37a',
  glassOpacity: 0.02,
  glassBlur: 4,
  qualityTier: 'ultra',
  autoQualityTier: true,
  recordShelf3D: true,
  autoHideControlsSec: 3,
};

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  volume: 0.65,
  muted: false,
  playMode: 'sequence',
  gaplessEnabled: true,
  replayGainEnabled: true,
  targetLufs: -14,
  eqEnabled: false,
  eqPreset: 'flat',
  eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  crossfadeEnabled: false,
  crossfadeSec: 3.5,
  autoMixEnabled: false,
  playbackRate: 1.0,
  outputDeviceId: 'default',
  ffmpegPath: '',
  stemMixer: {
    enabled: false,
    preset: 'original',
    gains: { vocals: 1, drums: 1, bass: 1, other: 1 },
    pitchSemitones: 0,
    useOnnxDemucs: false,
  },
  soundscape: {
    reverbRoom: 'off',
    reverbWet: 0.44,
    ambientMix: {
      rain: 0,
      waves: 0,
      fireplace: 0,
      night_wind: 0,
      vinyl_crackle: 0,
    },
    keepAmbientOnPause: true,
    activeRecipe: null,
    pomodoroEndsAtMs: null,
  },
  immersive: {
    binaural: {
      enabled: false,
      preset: 'livehouse_front',
      stageCoupled: false,
      customPositions: {
        vocals: { x: 0, z: -1.35 },
        drums: { x: 0, z: -3.0 },
        bass: { x: -1.1, z: -2.1 },
        other: { x: 1.75, z: -1.8 },
      },
    },
    chamber: {
      mode: 'off',
      distance: 0.45,
    },
    chorusExpander: {
      enabled: false,
      intensity: 0.85,
    },
    ritual: {
      startMode: 'off',
      breathingSleepEnabled: false,
      harmonicFoleyEnabled: true,
    },
  },
  masterFx: { ...DEFAULT_MASTER_FX_SETTINGS },
  hifi: {
    enabled: false,
    mpvPath: '',
    exclusiveMode: true,
    audioDevice: 'auto',
  },
};

export const DEFAULT_UPDATE_SETTINGS: UpdateSettings = {
  autoCheckOnStartup: true,
  channel: 'stable',
  silentInstall: true,
  skippedVersion: null,
  customFeedUrls: [],
  lastCheckedAt: null,
};

export const DEFAULT_PROFILE_SETTINGS: UserProfileSettings = {
  nickname: '',
  signature: '在星港聆听此刻',
  avatarPath: null,
  updatedAt: null,
};

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  closeToTray: false,
  globalHotkeysEnabled: true,
  desktopLyricsEnabled: false,
  desktopLyricsLocked: true,
  desktopLyricsFontSize: 30,
  desktopLyricsY: 0.85,
  miniCapsuleEnabled: false,
  taskbarWidgetEnabled: false,
  preferredLocalLossless: true,
  watchedFolders: [],
  wallpaperEnginePath: '',
  weatherCity: '',
  wallpaper: {
    displayId: null,
    interactiveMouse: true,
    pauseOnFullscreen: true,
    confirmedFirstWarning: false,
  },
  stageGateway: {
    enabled: false,
    port: 19735,
    allowLanRemote: false,
    autoEcoOnObsConnect: true,
  },
  crossSourceFallbackEnabled: true,
  lattice: {
    autoFocusOnTrackChange: true,
    zoom: 1.0,
    source: 'queue',
    layoutMode: 'bento',
    inlineHeroLyrics: true,
  },
  onboardingSeen: {},
  sync: {
    enabled: false,
    endpointUrl: '',
    deviceId: '',
    hasAuthToken: false,
    autoSyncOnStartup: false,
  },
  meloModSafeMode: false,
  macMenuBarLyricsMode: 'off',
  pauseOnAudioDeviceDisconnect: true,
  launchAtLogin: false,
  updater: DEFAULT_UPDATE_SETTINGS,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  visual: DEFAULT_VISUAL_SETTINGS,
  audio: DEFAULT_AUDIO_SETTINGS,
  desktop: DEFAULT_DESKTOP_SETTINGS,
  ai: {
    mode: 'offline_rules',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    hasApiKey: false,
    defaultPreviewSec: 15,
  },
  playback: {
    currentTrackId: null,
    currentQueueItemId: null,
    positionSec: 0,
  },
  profile: DEFAULT_PROFILE_SETTINGS,
  migratedFromV0: false,
};
