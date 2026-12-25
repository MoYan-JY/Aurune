// SPDX-License-Identifier: GPL-3.0-only

import type { GpuHardwareClass } from './gpu-profile.js';
import {
  BUILTIN_LYRIC_LAYERS,
  type BackgroundLayerId,
  type LyricLayerId,
} from './stage-layers.js';
import {
  BUILTIN_STAGE_MODE_IDS,
  type BuiltinStageModeId,
} from './stage-modes.js';
import type { AdaptiveEmotionKind, StageArchitecture } from './types.js';

export type AutoStageArchetype =
  | 'rain_snow_melancholic'
  | 'guofeng_poetic'
  | 'retro_vinyl_cinema'
  | 'high_energy_cyber'
  | 'upbeat_pop_kinetic'
  | 'serene_cosmic'
  | 'zero_gpu_minimal';

export interface AutoStageDirectorInput {
  trackId?: string;
  title?: string;
  artist?: string;
  album?: string;
  lyricsSample?: string;
  bpm?: number | null;
  energy?: number | null;
  brightness?: number | null;
  vocalness?: number | null;
  moodTags?: string[] | null;
  emotionKind?: AdaptiveEmotionKind | null;
  emotionLabel?: string | null;
  previousPreset?: BuiltinStageModeId | null;
  /** Full stage key of the currently active stage (`preset:<id>` or `layered:<lyricLayerId>`). */
  previousStageKey?: string | null;
  /** Sliding history of recently chosen stage keys to avoid repetitive loops across tracks. */
  recentStageKeys?: readonly string[] | null;
  /** Monotonic rotation nonce incremented on each track switch / re-trigger for broad exploration. */
  rotationNonce?: number | null;
  /** Whether dual-layer mix stages (`layered_mix`) may be chosen alongside all 79 built-in presets (default: true). */
  includeLayeredMix?: boolean;
  gpuClass?: GpuHardwareClass | null;
}

export interface AutoStageCandidate {
  /** Stable unique identifier: `preset:<presetId>` or `layered:<lyricLayerId>` */
  key: string;
  stageArchitecture: StageArchitecture;
  /** Always populated with a valid built-in preset (also acts as fallback for layered_mix) */
  preset: BuiltinStageModeId;
  backgroundLayerId?: BackgroundLayerId;
  lyricLayerId?: LyricLayerId;
  themeAccent: string;
  themeName: string;
}

export interface AutoStageDirectorVerdict {
  archetype: AutoStageArchetype;
  stageKey: string;
  stageArchitecture: StageArchitecture;
  startidePreset: BuiltinStageModeId;
  backgroundLayerId?: BackgroundLayerId;
  lyricLayerId?: LyricLayerId;
  themeAccent: string;
  themeName: string;
  reasonLabel: string;
  bpmUsed: number;
}

function presetCand(
  preset: BuiltinStageModeId,
  themeAccent: string,
  themeName: string
): AutoStageCandidate {
  return {
    key: `preset:${preset}`,
    stageArchitecture: 'preset',
    preset,
    themeAccent,
    themeName,
  };
}

function layeredCand(
  lyricLayerId: LyricLayerId,
  backgroundLayerId: BackgroundLayerId,
  fallbackPreset: BuiltinStageModeId,
  themeAccent: string,
  themeName: string
): AutoStageCandidate {
  return {
    key: `layered:${lyricLayerId}`,
    stageArchitecture: 'layered_mix',
    preset: fallbackPreset,
    backgroundLayerId,
    lyricLayerId,
    themeAccent,
    themeName,
  };
}

/**
 * Full-coverage archetype pools covering 100% of all 79 built-in preset stages,
 * 100% of all 30 dual-layer lyric choreography stages, and all 8 background layers.
 */
const ARCHETYPE_POOLS: Record<AutoStageArchetype, readonly AutoStageCandidate[]> = {
  rain_snow_melancholic: [
    presetCand('bokeh_focus', '#ffb066', '焦外夜语'),
    presetCand('slow_journal', '#8fb0cc', '慢页诗刊'),
    presetCand('mist_window_ink', '#7cb8e8', '霜蓝雨夜'),
    presetCand('frost_aurora_pane', '#7ee2f2', '极光冰蓝'),
    presetCand('rain_pane', '#6fa8dc', '细雨青灰'),
    presetCand('ink_lotus_pond', '#8bb8c8', '水墨烟青'),
    presetCand('echo_scroll', '#88b6e0', '回声长卷'),
    presetCand('duet_dialogue', '#92bde8', '双声轻诉'),
    presetCand('tyndall_carving', '#8cc8f2', '光刻微雨'),
    presetCand('lyric_dissolve', '#9ec5f0', '雾散碎词'),
    presetCand('liquid_silk_wave', '#84b4d8', '静夜丝澜'),
    presetCand('crystal_shard_morph', '#9be4ff', '霜晶碎雪'),
    presetCand('stardust_forge_glyph', '#96c8ff', '寒星浮尘'),
    presetCand('minimal_still', '#9cb4cc', '静谧留白'),
    presetCand('sdf_isoline_morph', '#8cc4ee', '字场微澜'),
    presetCand('ridge_line_glyph', '#a6bedc', '百变活字'),
    presetCand('watercolor_reserve', '#8ab4dc', '水彩留白'),
    presetCand('depth_walk', '#ffb35c', '字阵穿行'),
    layeredCand('lyric_raindrop_ink_pond', 'bg_ink_smoke', 'mist_window_ink', '#7cb8e8', '雨漪砚池'),
    layeredCand('lyric_frost_etch', 'bg_midnight_train', 'frost_aurora_pane', '#82dff5', '冰霜刻痕'),
    layeredCand('lyric_midnight_commuter', 'bg_midnight_train', 'rain_pane', '#7aa4d6', '夜行电车'),
    layeredCand('lyric_shadow_condense', 'bg_monet_canvas', 'echo_scroll', '#89b0d8', '巨影回声'),
    layeredCand('lyric_poetic_drift', 'bg_ink_smoke', 'liquid_silk_wave', '#88d4e8', '冰青晕环'),
  ],
  guofeng_poetic: [
    presetCand('slow_journal', '#c8925a', '慢页诗刊'),
    presetCand('hyper_brush_poster', '#f2b84b', '泼彩狂飙'),
    presetCand('ink_splash_calligraphy', '#e6c37a', '狂草鎏金'),
    presetCand('stroke_trace_ignition', '#f2c86b', '笔锋流火'),
    presetCand('ink_lotus_pond', '#d8b370', '鎏金烟墨'),
    presetCand('cross_stitch_glyph', '#e2a45c', '千针绣字'),
    presetCand('glyph_mosaic_swarm', '#dcb56c', '万字成字'),
    presetCand('blossom_branch', '#e89ab0', '枝头生字'),
    presetCand('ukiyoe_gold_screen', '#e6c37a', '描金屏风'),
    presetCand('poetic_oblique_duet', '#dfc48c', '宣纸暖金'),
    presetCand('tide_editorial', '#d4b483', '诗稿米金'),
    presetCand('tyndall_carving', '#e8c47a', '金刻诗痕'),
    presetCand('cathedral_stained_glass', '#d9a464', '琉璃金光'),
    presetCand('liquid_silk_wave', '#e2be76', '流金丝绸'),
    presetCand('duet_dialogue', '#d8b882', '对吟诗行'),
    presetCand('echo_scroll', '#cdb284', '宣纸长卷'),
    layeredCand('lyric_ukiyoe_screen', 'bg_ink_smoke', 'ukiyoe_gold_screen', '#e6c37a', '浮世折屏'),
    layeredCand('lyric_movable_sundial', 'bg_halftone_paper', 'tide_editorial', '#dfc07c', '活字日晷'),
    layeredCand('lyric_raindrop_ink_pond', 'bg_ink_smoke', 'ink_lotus_pond', '#b8c8b4', '松烟砚池'),
    layeredCand('lyric_poetic_drift', 'bg_ink_smoke', 'poetic_oblique_duet', '#d4c496', '烟墨诗雾'),
    layeredCand('lyric_darkroom_silver', 'bg_monet_canvas', 'tyndall_carving', '#d9bc88', '暗房银盐'),
  ],
  retro_vinyl_cinema: [
    presetCand('retro_trails', '#f2b23a', '复古彩轨'),
    presetCand('slice_type', '#e8a41a', '切片合字'),
    presetCand('zine_smash_collage', '#f0b85c', '流金潮壁'),
    presetCand('molten_stroke_burn', '#ff8a42', '炽焰赤金'),
    presetCand('vinyl_chronicle', '#e2b46d', '暖琥珀金'),
    presetCand('cinema_film_strip', '#d9a55b', '胶片暖橘'),
    presetCand('kowloon_diorama', '#ff8e6b', '维港霓虹'),
    presetCand('cathedral_stained_glass', '#d99b66', '圣殿流金'),
    presetCand('risograph_zine', '#ff8a65', '孔版画报'),
    presetCand('kinetic_editorial', '#e8c074', '电影刊印'),
    presetCand('tide_editorial', '#d4b483', '诗稿暖纸'),
    presetCand('poetic_oblique_duet', '#e0b878', '双幕斜影'),
    presetCand('duet_dialogue', '#dfa870', '对白剧场'),
    presetCand('echo_scroll', '#d6ae76', '复古卷轴'),
    presetCand('minimal_still', '#e6c37a', '黑金静帧'),
    presetCand('glyph_jumpcut_poster', '#f08a4b', '一字一镜'),
    presetCand('cross_stitch_glyph', '#d98a5c', '千针绣字'),
    layeredCand('lyric_retro_vhs_arcade', 'bg_starfield_void', 'kowloon_diorama', '#ff7b89', '霓虹音像店'),
    layeredCand('lyric_split_flap', 'bg_monet_canvas', 'cinema_film_strip', '#e6b868', '机械翻牌'),
    layeredCand('lyric_letterpress_matrix', 'bg_prism_planes', 'risograph_zine', '#e0b478', '活字印局'),
    layeredCand('lyric_director_cut', 'bg_classic_media', 'vinyl_chronicle', '#e8be72', '导演剪辑幕'),
    layeredCand('lyric_darkroom_silver', 'bg_monet_canvas', 'cinema_film_strip', '#d4b888', '胶片暗房'),
    layeredCand('lyric_zine_collage', 'bg_halftone_paper', 'zine_smash_collage', '#f0a65c', '剪报拼贴'),
  ],
  high_energy_cyber: [
    presetCand('comic_panels', '#ffb020', '热血漫格'),
    presetCand('slice_type', '#ff4c3c', '切片合字'),
    presetCand('monolith_atlas_overdrive', '#60e6ff', '巨构狂想'),
    presetCand('kinetic_billboard_rush', '#ff5ea8', '暴走巨屏'),
    presetCand('gravity_drop_typography', '#ffd166', '重锤诗塔'),
    presetCand('split_shutter_cinema', '#ff6b7a', '裂幕分镜'),
    presetCand('vortex_wall_whippan', '#78e6ff', '穹壁飞镜'),
    presetCand('katana_slice_glyph', '#78e2ff', '居合霜刃'),
    presetCand('arc_lightning_glyph', '#6cd8ff', '高压电弧'),
    presetCand('phantom_trail_kinetic', '#ffd166', '幻影疾锋'),
    presetCand('laser_scanline_weave', '#5ce4ff', '激光织影'),
    presetCand('cyber_terminal_matrix', '#52f2a8', '赛博翠绿'),
    presetCand('chroma_construct', '#60d5ff', '电光棱青'),
    presetCand('hanabi_pop_pv', '#ff7a90', '花火绯红'),
    presetCand('poster_atlas_wall', '#f2b84b', '巨幕炽金'),
    presetCand('cyber_cube', '#4ce8ff', '赛博魔方'),
    presetCand('pointcloud_tunnel', '#64d8ff', '点阵穹廊'),
    presetCand('blackhole_accretion', '#ff9648', '黑洞吸积'),
    presetCand('sound_contour', '#58f0b8', '声浪等高线'),
    presetCand('dna_helix', '#74d8ff', '基因螺旋'),
    presetCand('quantum_sphere', '#80c8ff', '量子脉冲球'),
    presetCand('needle_field_glyph', '#6fe0ff', '万针指字'),
    presetCand('elastic_fullbleed_type', '#ff7d5c', '弹性满版'),
    presetCand('glyph_jumpcut_poster', '#ff5c6c', '一字一镜'),
    layeredCand('lyric_ferrofluid_pulse', 'bg_starfield_void', 'sound_contour', '#5ce6ff', '脉冲音柱'),
    layeredCand('lyric_kinetic_hud', 'bg_starfield_void', 'cyber_terminal_matrix', '#52f0c0', '脉冲准星HUD'),
    layeredCand('lyric_oscilloscope_vector', 'bg_starfield_void', 'sound_contour', '#56f2a8', '声纹织锦'),
    layeredCand('lyric_moire_kinetic', 'bg_halftone_paper', 'laser_scanline_weave', '#68d8ff', '光栅视错'),
    layeredCand('lyric_prism_fracture', 'bg_porcelain_fold', 'chroma_construct', '#ff64b4', '碎镜折光'),
    layeredCand('lyric_physics_sandbox', 'bg_monet_canvas', 'gravity_drop_typography', '#ffbe58', '引力沙盒'),
  ],
  upbeat_pop_kinetic: [
    presetCand('ridge_line_glyph', '#ffb454', '百变活字'),
    presetCand('sticker_pop', '#ff6fa0', '贴纸乐园'),
    presetCand('coaster_type', '#ffb65c', '过山飞字'),
    presetCand('block_tower', '#f2a63c', '积木顶字'),
    presetCand('comic_panels', '#ffc02e', '热血漫格'),
    presetCand('retro_trails', '#ff9a3c', '复古彩轨'),
    presetCand('zine_smash_collage', '#ffd670', '流金潮壁'),
    presetCand('split_shutter_cinema', '#60d5ff', '裂幕快门'),
    presetCand('phantom_trail_kinetic', '#48d1ff', '电青残影'),
    presetCand('laser_scanline_weave', '#70e8ff', '全息光栅'),
    presetCand('oblique_ring_scanner', '#7cc6ff', '极昼天蓝'),
    presetCand('poster_atlas_wall', '#e6c37a', '黑金潮流'),
    presetCand('risograph_zine', '#ff8a65', '孔版暖橙'),
    presetCand('origami_prism_theatre', '#a5b4fc', '折纸星靛'),
    presetCand('cover_particles', '#e6c37a', '封面星尘'),
    presetCand('hanabi_pop_pv', '#ff7a90', '夏日花火'),
    presetCand('kinetic_editorial', '#f2c464', '跃动刊印'),
    presetCand('orbit_ring', '#7cd4ff', '轨道星环'),
    presetCand('tidal_ring', '#6be0d6', '潮汐声环'),
    presetCand('sound_contour', '#68e8c8', '律动等高'),
    presetCand('dna_helix', '#88c8ff', '双链律动'),
    presetCand('hyper_brush_poster', '#ffb84d', '潮流泼彩'),
    presetCand('gravity_drop_typography', '#ffd166', '节拍重锤'),
    presetCand('inflated_pearl_glyph', '#ff8fb8', '鼓胀珠光'),
    presetCand('elastic_fullbleed_type', '#ffc24d', '弹性满版'),
    presetCand('metro_route', '#f2b83c', '一字一站'),
    presetCand('tape_rush', '#ff5a1f', '斜带飞字'),
    presetCand('pool_ripple', '#4cc8d4', '池影漾字'),
    presetCand('glyph_jumpcut_poster', '#ffb03b', '一字一镜'),
    layeredCand('lyric_tracking_type', 'bg_midnight_train', 'kinetic_editorial', '#a2ddea', '逐字追镜'),
    layeredCand('lyric_prism_editorial', 'bg_prism_planes', 'kinetic_editorial', '#f2b868', '错落刊印宋'),
    layeredCand('lyric_diorama_ribbon', 'bg_porcelain_fold', 'oblique_ring_scanner', '#ff78b8', '纵深霓虹廊'),
    layeredCand('lyric_origami_fold', 'bg_prism_planes', 'origami_prism_theatre', '#a5b4fc', '折纸建筑'),
    layeredCand('lyric_zine_collage', 'bg_halftone_paper', 'zine_smash_collage', '#ff9268', '波普剪报'),
    layeredCand('lyric_blueprint_cad', 'bg_starfield_void', 'sonnet_blueprint', '#6ce4ff', '经纬蓝图'),
    layeredCand('lyric_stem_terrarium', 'bg_ink_smoke', 'cover_particles', '#76e8b8', '四轨声场生态'),
  ],
  serene_cosmic: [
    presetCand('bokeh_focus', '#ffc27a', '焦外夜语'),
    presetCand('coaster_type', '#ffc88a', '过山飞字'),
    presetCand('orbital_cartography_pv', '#7ceeff', '星图测绘'),
    presetCand('stardust_forge_glyph', '#a8d8ff', '星尘银河'),
    presetCand('mirror_echo_cascade', '#82e4ff', '千镜深渊'),
    presetCand('crystal_shard_morph', '#a4ecff', '冰钻碎晶'),
    presetCand('nebula_vortex', '#b89cff', '星云紫金'),
    presetCand('aurora_ribbon', '#63e6be', '极光翡青'),
    presetCand('star_waterfall', '#8bc4ff', '星瀑湛蓝'),
    presetCand('liquid_silk_wave', '#e6c37a', '流光丝绸'),
    presetCand('sonnet_blueprint', '#d8c29d', '典藏星图'),
    presetCand('astrolabe_clock', '#c8b4ff', '星盘时计'),
    presetCand('blackhole_accretion', '#f0a868', '星海奇点'),
    presetCand('quantum_sphere', '#88d4ff', '星际量子'),
    presetCand('orbit_ring', '#8ce0ff', '星轨环词'),
    presetCand('tidal_ring', '#6ce2d8', '星汐涟漪'),
    presetCand('lyric_dissolve', '#a6c8ff', '星屑消散'),
    presetCand('pointcloud_tunnel', '#84c8ff', '星河穹廊'),
    presetCand('cover_particles', '#d8c08a', '浮星封面'),
    presetCand('needle_field_glyph', '#a8d4ff', '万针指字'),
    presetCand('sdf_isoline_morph', '#9ad8e8', '字场相变'),
    presetCand('glyph_mosaic_swarm', '#b4c4ff', '万字成字'),
    presetCand('ridge_line_glyph', '#c4ccff', '百变活字'),
    presetCand('watercolor_reserve', '#a4b0e8', '水彩留白'),
    layeredCand('lyric_celestial_armillary', 'bg_starfield_void', 'orbital_cartography_pv', '#92d8ff', '浑天星仪'),
    layeredCand('lyric_clockwork_astrolabe', 'bg_halftone_paper', 'astrolabe_clock', '#d8c088', '齿轮星轨盘'),
    layeredCand('lyric_mobius_ribbon', 'bg_porcelain_fold', 'aurora_ribbon', '#84e4d8', '莫比乌斯星轨'),
    layeredCand('lyric_underwater_caustics', 'bg_porcelain_fold', 'liquid_silk_wave', '#74dcff', '焦散潜影'),
    layeredCand('lyric_acoustic_lathe', 'bg_starfield_void', 'vinyl_chronicle', '#c8b8ff', '黑胶声纹年轮'),
    layeredCand('lyric_blueprint_cad', 'bg_starfield_void', 'sonnet_blueprint', '#88d4ff', '天文蓝图'),
  ],
  zero_gpu_minimal: [
    presetCand('slow_journal', '#c0935c', '慢页诗刊'),
    presetCand('minimal_still', '#e6c37a', '极简黑金'),
    presetCand('tide_editorial', '#d4b483', '诗稿米金'),
    presetCand('vinyl_chronicle', '#e2b46d', '暖琥珀金'),
    presetCand('echo_scroll', '#88b6e0', '静谧长卷'),
    presetCand('duet_dialogue', '#d8b882', '双声轻语'),
    presetCand('poetic_oblique_duet', '#dfc48c', '宣纸暖金'),
    presetCand('sonnet_blueprint', '#d8c29d', '典藏蓝图'),
    presetCand('risograph_zine', '#ff8a65', '孔版画报'),
    presetCand('cinema_film_strip', '#d9a55b', '胶片暖橘'),
    presetCand('mist_window_ink', '#7cb8e8', '霜蓝雨窗'),
  ],
};

/** Adjacent mood affinities so broad discovery still feels musically harmonious */
const ADJACENT_ARCHETYPES: Record<AutoStageArchetype, readonly AutoStageArchetype[]> = {
  rain_snow_melancholic: ['serene_cosmic', 'guofeng_poetic', 'retro_vinyl_cinema'],
  guofeng_poetic: ['rain_snow_melancholic', 'retro_vinyl_cinema', 'serene_cosmic'],
  retro_vinyl_cinema: ['upbeat_pop_kinetic', 'guofeng_poetic', 'rain_snow_melancholic'],
  high_energy_cyber: ['upbeat_pop_kinetic', 'serene_cosmic', 'retro_vinyl_cinema'],
  upbeat_pop_kinetic: ['high_energy_cyber', 'retro_vinyl_cinema', 'serene_cosmic'],
  serene_cosmic: ['rain_snow_melancholic', 'upbeat_pop_kinetic', 'guofeng_poetic'],
  zero_gpu_minimal: ['zero_gpu_minimal'],
};

const ARCHETYPE_LABELS: Record<AutoStageArchetype, string> = {
  rain_snow_melancholic: '雨雪抒情',
  guofeng_poetic: '国风诗韵',
  retro_vinyl_cinema: '复古胶片',
  high_energy_cyber: '高能燃向',
  upbeat_pop_kinetic: '轻快律动',
  serene_cosmic: '空灵星海',
  zero_gpu_minimal: '轻载护航',
};

/**
 * Returns the complete deduplicated global catalog of all auto-stage candidates,
 * dynamically guaranteeing 100% coverage of all `BUILTIN_STAGE_MODE_IDS` and `BUILTIN_LYRIC_LAYERS`.
 */
export function listAllAutoStageCandidates(includeLayeredMix = true): AutoStageCandidate[] {
  const seen = new Set<string>();
  const out: AutoStageCandidate[] = [];

  const pushUnique = (cand: AutoStageCandidate) => {
    if (!includeLayeredMix && cand.stageArchitecture === 'layered_mix') return;
    if (seen.has(cand.key)) return;
    seen.add(cand.key);
    out.push(cand);
  };

  for (const arch of Object.keys(ARCHETYPE_POOLS) as AutoStageArchetype[]) {
    if (arch === 'zero_gpu_minimal') continue;
    for (const cand of ARCHETYPE_POOLS[arch]) {
      pushUnique(cand);
    }
  }

  // Future-proof safety net: ensure any newly added built-in preset mode is ALWAYS eligible
  for (const modeId of BUILTIN_STAGE_MODE_IDS) {
    const key = `preset:${modeId}`;
    if (!seen.has(key)) {
      pushUnique(presetCand(modeId, '#e6c37a', '全库探索'));
    }
  }

  // Future-proof safety net: ensure any newly added dual-layer lyric stage is ALWAYS eligible
  if (includeLayeredMix) {
    for (const layer of BUILTIN_LYRIC_LAYERS) {
      const key = `layered:${layer.id}`;
      if (!seen.has(key)) {
        pushUnique(layeredCand(layer.id, layer.recommendedBgId, 'nebula_vortex', '#88d4ff', layer.shortName));
      }
    }
  }

  return out;
}

function stableSeedHash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

/**
 * Music-Aware Full-Catalog Auto-Stage Director v2:
 * - Covers 100% of all 79 built-in presets + 100% of all 30 dual-layer stages (112 distinct stages)
 * - Uses sliding-window history (`recentStageKeys`) + cross-archetype discovery blending so
 *   playlists NEVER get stuck cycling inside 3–4 repetitive modes
 * - Preserves deterministic behavior when `rotationNonce` is omitted, and smooth full-library
 *   exploration when `rotationNonce` is supplied during live playback
 * - Maintains automatic light-load protection on GPU-less/software systems
 */
export function selectAutoStageForTrack(input: AutoStageDirectorInput): AutoStageDirectorVerdict {
  const rawBpm = Number(input.bpm);
  const bpmUsed = Number.isFinite(rawBpm) && rawBpm >= 40 && rawBpm <= 220 ? Math.round(rawBpm) : 96;
  const energy = Number.isFinite(Number(input.energy))
    ? Math.max(0, Math.min(1, Number(input.energy)))
    : 0.46;
  const brightness = Number.isFinite(Number(input.brightness))
    ? Math.max(0, Math.min(1, Number(input.brightness)))
    : 0.5;
  const allowLayered = input.includeLayeredMix !== false && input.gpuClass !== 'software';

  const textBlob = [
    input.title || '',
    input.artist || '',
    input.album || '',
    (input.moodTags ?? []).join(' '),
    input.emotionLabel || '',
    (input.lyricsSample || '').slice(0, 320),
  ]
    .join(' ')
    .toLowerCase();

  let archetype: AutoStageArchetype;

  if (input.gpuClass === 'software') {
    archetype = 'zero_gpu_minimal';
  } else {
    const hasGuofengCue =
      /(古风|国风|戏腔|侠|剑|江湖|天龙|宿敌|烟雨|水墨|莲|荷|兰亭|青花|红尘|琵琶|古筝|竹笛|浮生|长相思|醉|月下|江南|长安|锦鲤)/.test(
        textBlob
      );
    const hasRainSnowCue =
      /(雨|雪|冬眠|冬至|霜|寒|冷|泪|孤单|失眠|雨夜|落叶|离别|思念|忧郁|伤感|rain|snow|winter|frost|cry|lonely|tear|sad|melanchol)/.test(
        textBlob
      );
    const hasCyberRockCue =
      /(电音|摇滚|说唱|赛博|电子|燃|热血|朋克|舞曲|金属|dj|remix|edm|rock|cyber|neon|synth|metal|trap|hiphop|club|rave|dubstep|phonk|hyper)/.test(
        textBlob
      );
    const hasRetroVinylCue =
      /(黑胶|复古|港风|粤语|爵士|蓝调|老歌|怀旧|胶片|电影|香港|维港|citypop|city pop|jazz|blues|retro|vintage|vinyl|lofi|lo-fi|soul|r&b|ballad|bossa)/.test(
        textBlob
      );
    const hasCosmicCalmCue =
      /(星海|宇宙|星河|极光|冥想|助眠|晚安|纯音乐|钢琴|治愈|微风|海洋|星辰|cosmos|nebula|aurora|galaxy|star|ambient|piano|sleep|chill|dream|lullaby)/.test(
        textBlob
      );

    if (hasGuofengCue && bpmUsed <= 122) {
      archetype = 'guofeng_poetic';
    } else if (hasCyberRockCue || bpmUsed >= 126 || (energy >= 0.72 && bpmUsed >= 112)) {
      archetype = 'high_energy_cyber';
    } else if (hasRainSnowCue && bpmUsed <= 106) {
      archetype = 'rain_snow_melancholic';
    } else if (hasRetroVinylCue && bpmUsed <= 118) {
      archetype = 'retro_vinyl_cinema';
    } else if (hasCosmicCalmCue && energy <= 0.62) {
      archetype = 'serene_cosmic';
    } else if (input.emotionKind === 'melancholic' || (bpmUsed < 86 && brightness < 0.48)) {
      archetype = 'rain_snow_melancholic';
    } else if (input.emotionKind === 'euphoric' || input.emotionKind === 'energetic' || bpmUsed >= 108) {
      archetype = 'upbeat_pop_kinetic';
    } else if (input.emotionKind === 'warm' || (bpmUsed >= 86 && bpmUsed < 108 && energy >= 0.36)) {
      archetype = 'retro_vinyl_cinema';
    } else {
      archetype = 'serene_cosmic';
    }
  }

  // Build blocked set from previous stage + sliding history window
  const recentSet = new Set<string>();
  if (input.previousStageKey) recentSet.add(input.previousStageKey);
  if (input.previousPreset) recentSet.add(`preset:${input.previousPreset}`);
  if (input.recentStageKeys) {
    for (const k of input.recentStageKeys) {
      if (k) recentSet.add(k);
    }
  }

  const isImmediateRepeat = (c: AutoStageCandidate): boolean => {
    if (input.previousStageKey && c.key === input.previousStageKey) return true;
    if (input.previousPreset && c.preset === input.previousPreset) return true;
    return false;
  };

  const primaryPool = ARCHETYPE_POOLS[archetype].filter(
    (c) => allowLayered || c.stageArchitecture === 'preset'
  );
  const primaryUnseen = primaryPool.filter((c) => !recentSet.has(c.key) && !isImmediateRepeat(c));

  const hasRotation = Number.isFinite(Number(input.rotationNonce));
  const rot = hasRotation ? Math.max(0, Math.floor(Number(input.rotationNonce))) : 0;
  // Every 3rd live track switch, widen to full-catalog exploration so users discover ALL 90 stages effortlessly!
  const triggerFullDiscovery =
    archetype !== 'zero_gpu_minimal' && hasRotation && (rot % 3 === 2 || primaryUnseen.length <= 2);

  let activePool: AutoStageCandidate[] = primaryUnseen;
  let discoveryTag = '';

  if (archetype !== 'zero_gpu_minimal' && (triggerFullDiscovery || activePool.length === 0)) {
    // 1. Try unseen stages from adjacent harmonious archetypes first
    const adjSeen = new Set<string>();
    const adjUnseen: AutoStageCandidate[] = [];
    for (const adj of ADJACENT_ARCHETYPES[archetype]) {
      for (const c of ARCHETYPE_POOLS[adj]) {
        if (!allowLayered && c.stageArchitecture === 'layered_mix') continue;
        if (adjSeen.has(c.key) || recentSet.has(c.key) || isImmediateRepeat(c)) continue;
        adjSeen.add(c.key);
        adjUnseen.push(c);
      }
    }

    // 2. Full global catalog (all 82 presets + all 30 layered stages) unseen stages
    const globalCatalog = listAllAutoStageCandidates(allowLayered);
    const globalUnseen = globalCatalog.filter((c) => !recentSet.has(c.key) && !isImmediateRepeat(c));

    if (hasRotation && rot % 6 === 5 && globalUnseen.length > 0) {
      activePool = globalUnseen;
      discoveryTag = ' · 全库漫游';
    } else if (adjUnseen.length > 0) {
      activePool = triggerFullDiscovery && primaryUnseen.length > 0
        ? [...adjUnseen, ...globalUnseen.filter((g) => !adjSeen.has(g.key))]
        : adjUnseen;
      discoveryTag = ' · 跨界探索';
    } else if (globalUnseen.length > 0) {
      activePool = globalUnseen;
      discoveryTag = ' · 全库漫游';
    }
  }

  // Fallback if sliding window covered everything: avoid at least the immediate previous stage
  if (activePool.length === 0) {
    const nonImmediate = primaryPool.filter((c) => !isImmediateRepeat(c));
    activePool = nonImmediate.length > 0 ? nonImmediate : primaryPool;
  }

  const seedInput = hasRotation
    ? `${input.trackId || ''}|${input.title || ''}|${input.artist || ''}|${archetype}|rot=${rot}|n=${activePool.length}`
    : `${input.trackId || ''}|${input.title || ''}|${input.artist || ''}|${archetype}`;
  const seed = stableSeedHash(seedInput);
  const picked = activePool[seed % activePool.length];

  const archTag = picked.stageArchitecture === 'layered_mix' ? '双层混搭' : '一体舞台';

  return {
    archetype,
    stageKey: picked.key,
    stageArchitecture: picked.stageArchitecture,
    startidePreset: picked.preset,
    backgroundLayerId: picked.backgroundLayerId,
    lyricLayerId: picked.lyricLayerId,
    themeAccent: picked.themeAccent,
    themeName: picked.themeName,
    reasonLabel: `${ARCHETYPE_LABELS[archetype]}${discoveryTag} · ${archTag} · ${bpmUsed} BPM · ${picked.themeName}`,
    bpmUsed,
  };
}
