// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune — Orthogonal Dual-Layer Stage Matrix & Creative DSP Pure Math (100% Clean-Room)
 *
 * Decouples 8 independent Background Layers from 30 independent Lyric Choreography Layers
 * (8 × 30 = 240 live combinations across 6 aesthetic families), plus pure deterministic math
 * kernels shared across renderer stages, audio engines, and Vitest unit verification.
 */

export const BUILTIN_BACKGROUND_LAYER_IDS = [
  'bg_halftone_paper',
  'bg_ink_smoke',
  'bg_porcelain_fold',
  'bg_prism_planes',
  'bg_starfield_void',
  'bg_monet_canvas',
  'bg_midnight_train',
  'bg_classic_media',
] as const;

export type BackgroundLayerId = (typeof BUILTIN_BACKGROUND_LAYER_IDS)[number];

export const BUILTIN_LYRIC_LAYER_IDS = [
  'lyric_clockwork_astrolabe',
  'lyric_diorama_ribbon',
  'lyric_prism_editorial',
  'lyric_kinetic_hud',
  'lyric_shadow_condense',
  'lyric_poetic_drift',
  'lyric_director_cut',
  'lyric_stem_terrarium',
  'lyric_acoustic_lathe',
  'lyric_physics_sandbox',
  'lyric_movable_sundial',
  'lyric_prism_fracture',
  'lyric_mobius_ribbon',
  'lyric_origami_fold',
  'lyric_split_flap',
  'lyric_zine_collage',
  'lyric_letterpress_matrix',
  'lyric_raindrop_ink_pond',
  'lyric_frost_etch',
  'lyric_midnight_commuter',
  'lyric_oscilloscope_vector',
  'lyric_moire_kinetic',
  'lyric_blueprint_cad',
  'lyric_underwater_caustics',
  'lyric_ferrofluid_pulse',
  'lyric_darkroom_silver',
  'lyric_celestial_armillary',
  'lyric_retro_vhs_arcade',
  'lyric_ukiyoe_screen',
  'lyric_tracking_type',
] as const;

export type LyricLayerId = (typeof BUILTIN_LYRIC_LAYER_IDS)[number];

export type LyricLayerCategory =
  | 'classic'
  | 'editorial'
  | 'optical'
  | 'spatial3d'
  | 'diorama'
  | 'experimental';

export interface LyricLayerCategoryMeta {
  id: LyricLayerCategory;
  label: string;
  shortLabel: string;
  description: string;
}

export const LYRIC_LAYER_CATEGORIES: readonly LyricLayerCategoryMeta[] = [
  { id: 'classic', label: '经典舞台', shortLabel: '经典', description: 'Aurune 经典 11 套原创与典藏歌词编舞' },
  { id: 'editorial', label: '先锋排版', shortLabel: '排版', description: '活字印局 · 碎镜折光 · 光栅视错 · 经纬蓝图' },
  { id: 'optical', label: '物理光学', shortLabel: '光学', description: '雨漪砚池 · 冰霜刻痕 · 焦散潜影 · 磁流雕塑 · 暗房显影' },
  { id: 'spatial3d', label: '3D 装置', shortLabel: '3D', description: '莫比乌斯星轨 · 浑天星仪 · 折纸建筑 · 机械翻牌 · 逐字追镜' },
  { id: 'diorama', label: '环境叙事', shortLabel: '叙事', description: '夜行电车 · 霓虹音像店 · 浮世折屏' },
  { id: 'experimental', label: '实验波普', shortLabel: '实验', description: '剪报拼贴 · 声纹织锦' },
] as const;

export interface BackgroundLayerMeta {
  id: BackgroundLayerId;
  name: string;
  shortName: string;
  sub: string;
  engine: 'webgl2' | 'canvas2d' | 'classic_media';
  isOriginal?: boolean;
  lightSurface?: boolean;
  supportsTransparentExport: boolean;
}

export interface LyricLayerMeta {
  id: LyricLayerId;
  name: string;
  shortName: string;
  sub: string;
  engine: 'canvas2d' | 'three_diorama' | 'dom_editorial' | 'webgl2' | 'three_kinetic';
  category?: LyricLayerCategory;
  isOriginal?: boolean;
  interactive?: boolean;
  /** True when the lyric layer paints a bright surface (e.g., antique gold Byobu screen) requiring dark dock chrome. */
  lightSurface?: boolean;
  recommendedBgId: BackgroundLayerId;
}

export const BUILTIN_BACKGROUND_LAYERS: readonly BackgroundLayerMeta[] = [
  {
    id: 'bg_halftone_paper',
    name: '网点巡游纸',
    shortName: '网纸',
    sub: '封面动态巡航 · 8×8 Bayer 与 45° 半调漫画网点',
    engine: 'webgl2',
    lightSurface: true,
    supportsTransparentExport: true,
  },
  {
    id: 'bg_ink_smoke',
    name: '松烟墨雾',
    shortName: '松烟',
    sub: 'WebGL2 半调点彩流体水墨烟雾',
    engine: 'webgl2',
    lightSurface: true,
    supportsTransparentExport: true,
  },
  {
    id: 'bg_porcelain_fold',
    name: '流釉丝绸',
    shortName: '流釉',
    sub: '伪 3D 液态丝绸 FBM 折痕高光 · 大理石暗纹 · 曲尾预渐变',
    engine: 'webgl2',
    supportsTransparentExport: true,
  },
  {
    id: 'bg_prism_planes',
    name: '素宣折光',
    shortName: '素宣',
    sub: '莫兰迪倒 V 切窗 · 45° 暖纸面标尺',
    engine: 'canvas2d',
    lightSurface: true,
    supportsTransparentExport: true,
  },
  {
    id: 'bg_starfield_void',
    name: '深穹星图',
    shortName: '深穹',
    sub: '纯黑宇宙锐利微星 · 建筑星图线框',
    engine: 'canvas2d',
    supportsTransparentExport: true,
  },
  {
    id: 'bg_monet_canvas',
    name: '雾灰油画',
    shortName: '雾画',
    sub: '炭灰同心微点阵 · 对角白线水印',
    engine: 'canvas2d',
    supportsTransparentExport: true,
  },
  {
    id: 'bg_midnight_train',
    name: '夜雨车窗',
    shortName: '雨窗',
    sub: '【独创】BPM 流光 · 天气雨雪 · 鼠标擦雾',
    engine: 'canvas2d',
    isOriginal: true,
    supportsTransparentExport: true,
  },
  {
    id: 'bg_classic_media',
    name: '暗室封面底',
    shortName: '封面底',
    sub: '兼容现有柔焦封面、视频与暗室背景',
    engine: 'classic_media',
    supportsTransparentExport: true,
  },
] as const;

export const BUILTIN_LYRIC_LAYERS: readonly LyricLayerMeta[] = [
  {
    id: 'lyric_clockwork_astrolabe',
    name: '齿轮星轨盘',
    shortName: '星轨盘',
    sub: '左缘啮合行星齿轮 · 3点指针径向柔焦词',
    engine: 'canvas2d',
    category: 'classic',
    recommendedBgId: 'bg_halftone_paper',
  },
  {
    id: 'lyric_diorama_ribbon',
    name: '纵深霓虹廊',
    shortName: '霓虹廊',
    sub: 'Three.js 景深点阵走廊 · 珊瑚光晕粗黑弧词',
    engine: 'three_diorama',
    category: 'classic',
    recommendedBgId: 'bg_porcelain_fold',
  },
  {
    id: 'lyric_prism_editorial',
    name: '错落刊印宋',
    shortName: '刊印宋',
    sub: '高对比宋体 · 1.0x~2.4x 词内阶梯反差',
    engine: 'canvas2d',
    category: 'classic',
    recommendedBgId: 'bg_prism_planes',
  },
  {
    id: 'lyric_kinetic_hud',
    name: '脉冲准星 HUD',
    shortName: '脉冲 HUD',
    sub: 'RGB 色散 · ⌜⌝⌞⌟ 取景框 · 彗尾涟漪几何花',
    engine: 'canvas2d',
    category: 'classic',
    recommendedBgId: 'bg_starfield_void',
  },
  {
    id: 'lyric_shadow_condense',
    name: '巨影回声落',
    shortName: '巨影落',
    sub: '10% 倾斜巨幅底影 · 四角回声散落词',
    engine: 'canvas2d',
    category: 'classic',
    recommendedBgId: 'bg_monet_canvas',
  },
  {
    id: 'lyric_poetic_drift',
    name: '冰青晕环词',
    shortName: '晕环词',
    sub: '黄金分割漂浮单字 · 三重冰青残影呼吸环',
    engine: 'canvas2d',
    category: 'classic',
    recommendedBgId: 'bg_ink_smoke',
  },
  {
    id: 'lyric_director_cut',
    name: '分镜运镜幕',
    shortName: '分镜幕',
    sub: '随乐段与副歌自动切幕 · 480ms 倒 V 转场',
    engine: 'canvas2d',
    category: 'classic',
    recommendedBgId: 'bg_porcelain_fold',
  },
  {
    id: 'lyric_stem_terrarium',
    name: '四轨声场生态',
    shortName: '四轨生态',
    sub: '【独创】人声/鼓/贝斯/伴奏 4 维共生视觉',
    engine: 'canvas2d',
    category: 'classic',
    isOriginal: true,
    recommendedBgId: 'bg_ink_smoke',
  },
  {
    id: 'lyric_acoustic_lathe',
    name: '黑胶声纹年轮',
    shortName: '声纹年轮',
    sub: '【独创】阿基米德螺旋实时刻录 · 导出海报',
    engine: 'canvas2d',
    category: 'classic',
    isOriginal: true,
    interactive: true,
    recommendedBgId: 'bg_starfield_void',
  },
  {
    id: 'lyric_physics_sandbox',
    name: '引力词句沙盒',
    shortName: '物理沙盒',
    sub: '【独创】鼓点弹散 · 鼠标拨飞 · 长按 0.6s 钉星',
    engine: 'canvas2d',
    category: 'classic',
    isOriginal: true,
    interactive: true,
    recommendedBgId: 'bg_monet_canvas',
  },
  {
    id: 'lyric_movable_sundial',
    name: '活字印刷日晷',
    shortName: '活字日晷',
    sub: '【独创】盲文压印浮雕 · 侧逆体积光动态长影',
    engine: 'canvas2d',
    category: 'classic',
    isOriginal: true,
    recommendedBgId: 'bg_halftone_paper',
  },
  {
    id: 'lyric_prism_fracture',
    name: '碎镜折光 · Prism Fracture',
    shortName: '碎镜折光',
    sub: 'Voronoi 碎玻璃多面体折射 · 逐字三通道色散 · 棱边镜面扫光',
    engine: 'webgl2',
    category: 'editorial',
    isOriginal: true,
    recommendedBgId: 'bg_porcelain_fold',
  },
  {
    id: 'lyric_mobius_ribbon',
    name: '莫比乌斯星轨 · Möbius',
    shortName: '莫比乌斯',
    sub: 'Three.js 3D 单侧莫比乌斯扭转光带 · 光学读取门高光放大',
    engine: 'three_kinetic',
    category: 'spatial3d',
    isOriginal: true,
    recommendedBgId: 'bg_porcelain_fold',
  },
  {
    id: 'lyric_origami_fold',
    name: '折纸建筑 · Origami Fold',
    shortName: '折纸建筑',
    sub: 'Three.js 低面数立体折纸 180° 翻折 · 双面撞色 · 折痕解析 AO',
    engine: 'three_kinetic',
    category: 'spatial3d',
    isOriginal: true,
    recommendedBgId: 'bg_prism_planes',
  },
  {
    id: 'lyric_split_flap',
    name: '机械翻牌 · Split-Flap',
    shortName: '机械翻牌',
    sub: 'Solari 12×4 车站机械翻页矩阵 · 重力翻折 · 顶灯槽追字',
    engine: 'canvas2d',
    category: 'spatial3d',
    isOriginal: true,
    recommendedBgId: 'bg_monet_canvas',
  },
  {
    id: 'lyric_zine_collage',
    name: '剪报拼贴 · Dadaist Zine',
    shortName: '剪报拼贴',
    sub: '10fps 定格手工剪报 · 撕纸毛边 · 荧光笔划词 · 双色封面',
    engine: 'canvas2d',
    category: 'experimental',
    isOriginal: true,
    recommendedBgId: 'bg_halftone_paper',
  },
  {
    id: 'lyric_letterpress_matrix',
    name: '活字印局 · Letterpress',
    shortName: '活字印局',
    sub: '中式铅版压印回弹 · 宣纸毛细渗墨 · 副歌朱砂套印与飞纸翻页',
    engine: 'webgl2',
    category: 'editorial',
    isOriginal: true,
    recommendedBgId: 'bg_prism_planes',
  },
  {
    id: 'lyric_raindrop_ink_pond',
    name: '雨漪砚池 · Ink Pond',
    shortName: '雨漪砚池',
    sub: 'WebGL2 2D 浅水波 Ping-Pong 涟漪 · 宣墨晕染 · 月光菲涅尔折射',
    engine: 'webgl2',
    category: 'optical',
    isOriginal: true,
    recommendedBgId: 'bg_ink_smoke',
  },
  {
    id: 'lyric_frost_etch',
    name: '冰霜刻痕 · Frost Etch',
    shortName: '冰霜刻痕',
    sub: '分形冬窗冰晶 · 热力融冰双层弯月面光学 · 缓慢复冻与钻石星芒',
    engine: 'webgl2',
    category: 'optical',
    isOriginal: true,
    recommendedBgId: 'bg_midnight_train',
  },
  {
    id: 'lyric_midnight_commuter',
    name: '夜行电车 · Commuter',
    shortName: '夜行电车',
    sub: '深宵电车三栖叙事 · 物理阻尼吊环 · 5层视差 · 隧道出站闪光',
    engine: 'canvas2d',
    category: 'diorama',
    isOriginal: true,
    recommendedBgId: 'bg_midnight_train',
  },
  {
    id: 'lyric_oscilloscope_vector',
    name: '声纹织锦 · Oscilloscope',
    shortName: '声纹织锦',
    sub: '复古 CRT 向量示波器 · 立体声 XY 利萨茹曲线 · 磷光余晖 FBO',
    engine: 'webgl2',
    category: 'experimental',
    isOriginal: true,
    recommendedBgId: 'bg_starfield_void',
  },
  {
    id: 'lyric_moire_kinetic',
    name: '光栅视错 · Moiré Kinetic',
    shortName: '光栅视错',
    sub: 'WebGL2 欧普艺术双层摩尔干涉光栅 · fwidth 解析抗锯齿 · 反相显影',
    engine: 'webgl2',
    category: 'editorial',
    isOriginal: true,
    recommendedBgId: 'bg_halftone_paper',
  },
  {
    id: 'lyric_blueprint_cad',
    name: '经纬蓝图 · Blueprint CAD',
    shortName: '经纬蓝图',
    sub: '24px 工程坐标网 · 实时像素标尺 · 自动尺寸标注 · BPM/调性遥测',
    engine: 'canvas2d',
    category: 'editorial',
    isOriginal: true,
    recommendedBgId: 'bg_starfield_void',
  },
  {
    id: 'lyric_underwater_caustics',
    name: '焦散潜影 · Underwater Caustics',
    shortName: '焦散潜影',
    sub: 'WebGL2 5阶程序化焦散光网 · 深海丁达尔光柱 · 失重浮漂微气泡',
    engine: 'webgl2',
    category: 'optical',
    isOriginal: true,
    recommendedBgId: 'bg_porcelain_fold',
  },
  {
    id: 'lyric_ferrofluid_pulse',
    name: '脉冲音柱 · Voxel Wave',
    shortName: '脉冲音柱',
    sub: 'Three.js 3D 立体声波方柱涟漪阵列 · 中心光波扩散 · 飞升光粒与滚词',
    engine: 'three_kinetic',
    category: 'optical',
    isOriginal: true,
    recommendedBgId: 'bg_starfield_void',
  },
  {
    id: 'lyric_darkroom_silver',
    name: '暗房显影 · Darkroom Silver',
    shortName: '暗房显影',
    sub: '安全红灯显影盘 · FBM 化学波前 · Hurter-Driffield 感光曲线与齿孔边码',
    engine: 'webgl2',
    category: 'optical',
    isOriginal: true,
    recommendedBgId: 'bg_monet_canvas',
  },
  {
    id: 'lyric_celestial_armillary',
    name: '浑天星仪 · Celestial Armillary',
    shortName: '浑天星仪',
    sub: 'Three.js 正交嵌套拉丝黄铜星环 · 四元数陀螺换环 · 副歌行星连珠',
    engine: 'three_kinetic',
    category: 'spatial3d',
    isOriginal: true,
    recommendedBgId: 'bg_starfield_void',
  },
  {
    id: 'lyric_retro_vhs_arcade',
    name: '霓虹音像店 · Retro VHS Arcade',
    shortName: '霓虹音像店',
    sub: 'Three.js 16屏复古 CRT 电视墙 · 跨屏子 UV 拼接 · VHS 追踪撕裂',
    engine: 'three_kinetic',
    category: 'diorama',
    isOriginal: true,
    recommendedBgId: 'bg_starfield_void',
  },
  {
    id: 'lyric_ukiyoe_screen',
    name: '浮世折屏 · Ukiyo-e Screen',
    shortName: '浮世折屏',
    sub: 'Three.js 六扇金箔锯齿折屏 · 右向左竖排书法落墨 · 朱砂篆印与流金',
    engine: 'three_kinetic',
    category: 'diorama',
    isOriginal: true,
    lightSurface: true,
    recommendedBgId: 'bg_ink_smoke',
  },
  {
    id: 'lyric_tracking_type',
    name: '逐字追镜 · Tracking Type',
    shortName: '逐字追镜',
    sub: '逐字随唱入场 · 大字纵排与横句交错 · 透视镜头跟随长音推近、拉远',
    engine: 'canvas2d',
    category: 'spatial3d',
    isOriginal: true,
    recommendedBgId: 'bg_midnight_train',
  },
] as const;

export const STAGE_LAYER_COMBINATION_COUNT =
  BUILTIN_BACKGROUND_LAYERS.length * BUILTIN_LYRIC_LAYERS.length; // 8 * 30 = 240

export function getLyricLayerCategory(meta: LyricLayerMeta): LyricLayerCategory {
  return meta.category ?? 'classic';
}

export function getLyricLayersByCategory(
  category: LyricLayerCategory | 'all'
): readonly LyricLayerMeta[] {
  if (category === 'all') return BUILTIN_LYRIC_LAYERS;
  return BUILTIN_LYRIC_LAYERS.filter((l) => getLyricLayerCategory(l) === category);
}

export function isBackgroundLayerId(value: string): value is BackgroundLayerId {
  return (BUILTIN_BACKGROUND_LAYER_IDS as readonly string[]).includes(value);
}

export function isLyricLayerId(value: string): value is LyricLayerId {
  return (BUILTIN_LYRIC_LAYER_IDS as readonly string[]).includes(value);
}

export function getBackgroundLayerMeta(id?: string | null): BackgroundLayerMeta {
  return (
    BUILTIN_BACKGROUND_LAYERS.find((b) => b.id === id) ?? BUILTIN_BACKGROUND_LAYERS[0]
  );
}

export function getLyricLayerMeta(id?: string | null): LyricLayerMeta {
  return (
    BUILTIN_LYRIC_LAYERS.find((l) => l.id === id) ?? BUILTIN_LYRIC_LAYERS[0]
  );
}

export function cycleBackgroundLayer(
  current: BackgroundLayerId,
  step: 1 | -1
): BackgroundLayerId {
  const idx = BUILTIN_BACKGROUND_LAYER_IDS.indexOf(current);
  const safeIdx = idx >= 0 ? idx : 0;
  const next =
    (safeIdx + step + BUILTIN_BACKGROUND_LAYER_IDS.length) %
    BUILTIN_BACKGROUND_LAYER_IDS.length;
  return BUILTIN_BACKGROUND_LAYER_IDS[next];
}

export function cycleLyricLayer(current: LyricLayerId, step: 1 | -1): LyricLayerId {
  const idx = BUILTIN_LYRIC_LAYER_IDS.indexOf(current);
  const safeIdx = idx >= 0 ? idx : 0;
  const next =
    (safeIdx + step + BUILTIN_LYRIC_LAYER_IDS.length) % BUILTIN_LYRIC_LAYER_IDS.length;
  return BUILTIN_LYRIC_LAYER_IDS[next];
}

// ============================================================================
// Pure-TS Visual Creative Kernels (Deterministic & Directly Unit-Testable)
// ============================================================================

export interface SteppedTokenLayout {
  token: string;
  scale: number; // 1.0 .. 2.4
  fontPx: number;
  weight: number;
  emphasis: boolean;
}

/**
 * Computes stepped editorial serif token scales (1.0x .. 2.4x) for `lyric_prism_editorial`.
 * Highlights semantically salient CJK/Latin focal words for dramatic editorial contrast.
 */
export function computeSteppedEditorialTokens(
  text: string,
  baseFontPx: number
): SteppedTokenLayout[] {
  const clean = (text || '').trim();
  if (!clean) return [];

  const rawTokens: string[] = [];
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter('zh-CN', { granularity: 'word' });
    for (const p of seg.segment(clean)) {
      const s = p.segment.trim();
      if (s) rawTokens.push(s);
    }
  }
  const tokens =
    rawTokens.length >= 2
      ? rawTokens
      : clean.length >= 4
        ? [clean.slice(0, Math.ceil(clean.length * 0.45)), clean.slice(Math.ceil(clean.length * 0.45))]
        : [clean];

  // Pick focal token index (prefer meaningful multi-char token near golden ratio 0.62)
  let focalIdx = 0;
  let bestScore = -1;
  tokens.forEach((tok, idx) => {
    const pos = tokens.length > 1 ? idx / (tokens.length - 1) : 0.5;
    const isPunct = /^[，。！？、；：,.!?;:\s]+$/.test(tok);
    if (isPunct) return;
    const lenBoost = Math.min(3, tok.length) * 0.55;
    const goldenBoost = 1 - Math.abs(pos - 0.62);
    const score = lenBoost + goldenBoost;
    if (score > bestScore) {
      bestScore = score;
      focalIdx = idx;
    }
  });

  return tokens.map((token, idx) => {
    const dist = Math.abs(idx - focalIdx);
    let scale = 1.0;
    if (idx === focalIdx) {
      scale = tokens.length <= 2 ? 2.1 : 2.35;
    } else if (dist === 1) {
      scale = 1.38;
    } else if (idx === 0) {
      scale = 1.15;
    } else {
      scale = 1.0;
    }
    scale = Math.max(1.0, Math.min(2.4, Number(scale.toFixed(2))));
    return {
      token,
      scale,
      fontPx: Math.round(baseFontPx * scale),
      weight: idx === focalIdx ? 700 : 500,
      emphasis: idx === focalIdx,
    };
  });
}

export interface StemEnergySnapshot {
  vocals: number; // 0..1
  drums: number; // 0..1
  bass: number; // 0..1
  other: number; // 0..1
}

export interface StemTerrariumVisualState {
  inkDensity: number; // driven by vocals
  lyricBreathScale: number; // driven by vocals
  rippleIntensity: number; // driven by drums
  sparkBurstCount: number; // driven by drums
  tideWaveAmplitude: number; // driven by bass
  fireflyCount: number; // driven by other
  fireflyGlow: number; // driven by other
}

/**
 * Pure 4-Stem -> 4-Visual-Medium mapping for `lyric_stem_terrarium`.
 * Respects `StemMixer` gains so pulling a fader to 0 cleanly fades & stills its visual medium.
 */
export function computeStemTerrariumVisuals(
  energies: StemEnergySnapshot,
  gains: { vocals: number; drums: number; bass: number; other: number },
  stemMixerEnabled: boolean
): StemTerrariumVisualState {
  const gV = stemMixerEnabled ? Math.max(0, Math.min(1.5, gains.vocals)) : 1;
  const gD = stemMixerEnabled ? Math.max(0, Math.min(1.5, gains.drums)) : 1;
  const gB = stemMixerEnabled ? Math.max(0, Math.min(1.5, gains.bass)) : 1;
  const gO = stemMixerEnabled ? Math.max(0, Math.min(1.5, gains.other)) : 1;

  const v = Math.max(0, Math.min(1, energies.vocals * gV));
  const d = Math.max(0, Math.min(1, energies.drums * gD));
  const b = Math.max(0, Math.min(1, energies.bass * gB));
  const o = Math.max(0, Math.min(1, energies.other * gO));

  return {
    inkDensity: Number((0.18 + v * 0.82).toFixed(3)),
    lyricBreathScale: Number((1 + v * 0.14).toFixed(3)),
    rippleIntensity: Number(d.toFixed(3)),
    sparkBurstCount: d < 0.05 ? 0 : Math.round(4 + d * 24),
    tideWaveAmplitude: Number((b * 78).toFixed(2)),
    fireflyCount: o < 0.04 ? 0 : Math.round(8 + o * 42),
    fireflyGlow: Number(o.toFixed(3)),
  };
}

export interface LatheSpiralPoint {
  x: number;
  y: number;
  radius: number;
  angleRad: number;
  strokeWidth: number;
  isChorusGold: boolean;
}

/**
 * Mechanical Swiss escapement step curve with smooth C1 start, subtle rotational overshoot
 * (~1.163 past target tooth near u ≈ 0.27), elastic recoil (~0.973 near u ≈ 0.54),
 * and calm horological settle at 1.000 — eliminating choppy linear+spike ticks at 60–240 FPS.
 */
export function computeEscapementStepCurve(u: number): number {
  const x = Math.max(0, Math.min(1, u));
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const zeta = 0.5;
  const wn = 13.5;
  const dampFactor = Math.sqrt(1 - zeta * zeta);
  const wd = wn * dampFactor;
  const env = Math.exp(-zeta * wn * x);
  const raw = 1 - env * (Math.cos(wd * x) + (zeta / dampFactor) * Math.sin(wd * x));
  if (x > 0.88) {
    const tail = (x - 0.88) / 0.12;
    const s = tail * tail * (3 - 2 * tail);
    return raw + (1 - raw) * s;
  }
  return raw;
}

/**
 * Computes exact Archimedean spiral engraving coordinates for `lyric_acoustic_lathe`.
 */
export function computeArchimedeanGroovePoint(params: {
  progress01: number;
  minRadius: number;
  maxRadius: number;
  turns: number;
  loudness01: number;
  chorusActive: boolean;
}): LatheSpiralPoint {
  const p = Math.max(0, Math.min(1, params.progress01));
  const angleRad = p * params.turns * Math.PI * 2;
  const baseRadius = params.minRadius + (params.maxRadius - params.minRadius) * p;
  // Smooth low-harmonic micro-undulation (prevents polygonal aliasing / jagged edges)
  const grooveWave = Math.sin(angleRad * 3) * params.loudness01 * 0.55;
  const radius = baseRadius + grooveWave;
  return {
    x: Math.cos(angleRad) * radius,
    y: Math.sin(angleRad) * radius,
    radius,
    angleRad,
    strokeWidth: Number((1.25 + params.loudness01 * 0.65 + (params.chorusActive ? 0.45 : 0)).toFixed(2)),
    isChorusGold: params.chorusActive,
  };
}

export interface PhysicsWordBody {
  id: string;
  text: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  homeX: number;
  homeY: number;
  radius: number;
  mass: number;
  pinned: boolean;
  rotation: number;
  vr: number;
}

/**
 * Deterministic 2D micro-gravity rigid-body integrator with soft circle-circle collision,
 * center beat shockwave burst, pointer sweep impulse, and gravity-well reassembly.
 */
export function stepPhysicsSandboxBodies(
  bodies: PhysicsWordBody[],
  dtSec: number,
  options?: {
    beatImpulse?: number; // 0..1
    centerX?: number;
    centerY?: number;
    pointer?: { x: number; y: number; vx: number; vy: number; active: boolean } | null;
    bounds?: { width: number; height: number };
  }
): PhysicsWordBody[] {
  const dt = Math.max(0.001, Math.min(0.04, dtSec));
  const beatImpulse = options?.beatImpulse ?? 0;
  const cx = options?.centerX ?? 640;
  const cy = options?.centerY ?? 360;
  const ptr = options?.pointer;
  const bw = options?.bounds?.width ?? 1280;
  const bh = options?.bounds?.height ?? 720;

  const next = bodies.map((b) => ({ ...b }));

  for (const b of next) {
    if (b.pinned) {
      b.vx = 0;
      b.vy = 0;
      b.vr = 0;
      continue;
    }

    // Gentle gravity-well pull back toward home lyric formation
    const springK = 3.2;
    b.vx += (b.homeX - b.x) * springK * dt;
    b.vy += (b.homeY - b.y) * springK * dt;

    // Beat radial blast impulse
    if (beatImpulse > 0.05) {
      const dx = b.x - cx;
      const dy = b.y - cy;
      const dist = Math.max(24, Math.hypot(dx, dy));
      const force = (beatImpulse * 420) / Math.max(0.6, b.mass);
      b.vx += (dx / dist) * force * dt;
      b.vy += (dy / dist) * force * dt;
      b.vr += ((dx > 0 ? 1 : -1) * beatImpulse * 1.4) * dt;
    }

    // Pointer sweep push
    if (ptr && ptr.active) {
      const dx = b.x - ptr.x;
      const dy = b.y - ptr.y;
      const dist = Math.hypot(dx, dy);
      const hitR = b.radius + 54;
      if (dist < hitR && dist > 0.01) {
        const push = (1 - dist / hitR) * 680;
        b.vx += ((dx / dist) * push + ptr.vx * 0.45) * dt;
        b.vy += ((dy / dist) * push + ptr.vy * 0.45) * dt;
        b.vr += ((dx > 0 ? 1 : -1) * 1.6) * dt;
      }
    }

    // Damping
    const damp = Math.exp(-2.8 * dt);
    b.vx *= damp;
    b.vy *= damp;
    b.vr *= Math.exp(-3.4 * dt);

    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.rotation = Math.max(-0.48, Math.min(0.48, b.rotation + b.vr * dt));
    // Softly return angle toward 0
    b.rotation *= Math.exp(-1.5 * dt);

    // Keep inside stage margins
    const pad = b.radius + 16;
    if (b.x < pad) {
      b.x = pad;
      b.vx = Math.abs(b.vx) * 0.6;
    } else if (b.x > bw - pad) {
      b.x = bw - pad;
      b.vx = -Math.abs(b.vx) * 0.6;
    }
    if (b.y < pad) {
      b.y = pad;
      b.vy = Math.abs(b.vy) * 0.6;
    } else if (b.y > bh - pad) {
      b.y = bh - pad;
      b.vy = -Math.abs(b.vy) * 0.6;
    }
  }

  // Pairwise soft collision separation
  for (let i = 0; i < next.length; i++) {
    for (let j = i + 1; j < next.length; j++) {
      const a = next[i];
      const b = next[j];
      if (a.pinned && b.pinned) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const minDist = (a.radius + b.radius) * 0.85;
      if (dist > 0.001 && dist < minDist) {
        const overlap = (minDist - dist) * 0.5;
        const nx = dx / dist;
        const ny = dy / dist;
        if (!a.pinned) {
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          a.vx -= nx * 35 * dt;
          a.vy -= ny * 35 * dt;
        }
        if (!b.pinned) {
          b.x += nx * overlap;
          b.y += ny * overlap;
          b.vx += nx * 35 * dt;
          b.vy += ny * 35 * dt;
        }
      }
    }
  }

  return next;
}

export type DirectorActId =
  | 'act_intro_poetic'
  | 'act_verse_prism'
  | 'act_prechorus_clockwork'
  | 'act_chorus_kinetic'
  | 'act_bridge_shadow';

export interface DirectorCutDecision {
  act: DirectorActId;
  subLyricMode: Exclude<LyricLayerId, 'lyric_director_cut'>;
  subBgHint: BackgroundLayerId;
  transitionMask: 'inverted_v' | 'glow_dissolve';
  transitionDurationMs: number;
}

/**
 * Pure state-machine choreography for `lyric_director_cut`.
 * Transitions across poetic intro, stepped editorial verse, clockwork pre-chorus,
 * kinetic RGB chorus, and shadow-condense bridge with 480ms inverted-V mask transitions.
 */
export function evaluateDirectorCutScene(params: {
  progress01: number;
  chorusEnergy: number; // 0..1
  isChorus: boolean;
  lineIndex: number;
  phraseGapSec: number;
}): DirectorCutDecision {
  const { progress01, chorusEnergy, isChorus, lineIndex, phraseGapSec } = params;

  if (isChorus || chorusEnergy >= 0.58) {
    return {
      act: 'act_chorus_kinetic',
      subLyricMode: lineIndex % 8 < 4 ? 'lyric_kinetic_hud' : 'lyric_diorama_ribbon',
      subBgHint: 'bg_porcelain_fold',
      transitionMask: 'inverted_v',
      transitionDurationMs: 480,
    };
  }
  if (progress01 < 0.14 || lineIndex < 2) {
    return {
      act: 'act_intro_poetic',
      subLyricMode: 'lyric_poetic_drift',
      subBgHint: 'bg_ink_smoke',
      transitionMask: 'glow_dissolve',
      transitionDurationMs: 480,
    };
  }
  if (phraseGapSec >= 2.8 || (progress01 > 0.65 && progress01 < 0.82)) {
    return {
      act: 'act_bridge_shadow',
      subLyricMode: 'lyric_shadow_condense',
      subBgHint: 'bg_monet_canvas',
      transitionMask: 'glow_dissolve',
      transitionDurationMs: 480,
    };
  }
  if (lineIndex % 6 >= 4) {
    return {
      act: 'act_prechorus_clockwork',
      subLyricMode: 'lyric_clockwork_astrolabe',
      subBgHint: 'bg_halftone_paper',
      transitionMask: 'inverted_v',
      transitionDurationMs: 480,
    };
  }
  return {
    act: 'act_verse_prism',
    subLyricMode: 'lyric_prism_editorial',
    subBgHint: 'bg_prism_planes',
    transitionMask: 'inverted_v',
    transitionDurationMs: 480,
  };
}

// ============================================================================
// Pure-TS Audio Immersive DSP Math (A1 Binaural, A2 Chambers, A3 Chorus, A4 Camelot)
// ============================================================================

export type BinauralPresetId =
  | 'off'
  | 'livehouse_front'
  | 'orbit_360'
  | 'whisper_close'
  | 'custom';

export type AcousticChamberId =
  | 'off'
  | 'next_room'
  | 'car_cabin'
  | 'warm_tape'
  | 'underwater'
  | 'late_night';

export type RitualStartMode = 'off' | 'vinyl_needle' | 'tape_engage';

export type SpatialStemKey = 'vocals' | 'drums' | 'bass' | 'other';

export interface SpatialVec3 {
  x: number;
  y: number;
  z: number;
}

export const BINAURAL_PRESET_POSITIONS: Record<
  Exclude<BinauralPresetId, 'off' | 'custom'>,
  Record<SpatialStemKey, SpatialVec3>
> = {
  livehouse_front: {
    vocals: { x: 0, y: 0.05, z: -1.35 },
    drums: { x: 0, y: 0.15, z: -3.2 },
    bass: { x: -0.95, y: -0.25, z: -2.2 },
    other: { x: 1.85, y: 0.1, z: -1.8 },
  },
  orbit_360: {
    vocals: { x: 0, y: 0, z: -1.2 }, // Lead vocal strictly locked on center axis!
    drums: { x: 0, y: 0.1, z: -2.4 },
    bass: { x: -1.2, y: -0.2, z: -1.6 },
    other: { x: 2.2, y: 0.25, z: 0 },
  },
  whisper_close: {
    vocals: { x: 0, y: 0, z: -0.55 },
    drums: { x: 0, y: -0.1, z: -3.8 },
    bass: { x: -0.6, y: -0.2, z: -2.8 },
    other: { x: 1.4, y: 0.3, z: -3.4 },
  },
};

/**
 * Computes 3D HRTF coordinates for all 4 stem buses, including 360° accompaniment orbit
 * (lead vocals strictly centered), chorus radius expansion, and 3D stage view coupling ("声随景动").
 */
export function computeBinauralStemPositions(params: {
  preset: BinauralPresetId;
  timeSec: number;
  chorusEnergy: number;
  stageYawRad?: number;
  stagePitchRad?: number;
  stageCoupled?: boolean;
  customPositions?: Partial<Record<SpatialStemKey, { x: number; z: number }>>;
}): Record<SpatialStemKey, SpatialVec3> {
  const { preset, timeSec, chorusEnergy, stageCoupled } = params;
  const base =
    preset === 'off'
      ? {
          vocals: { x: 0, y: 0, z: -1 },
          drums: { x: 0, y: 0, z: -1 },
          bass: { x: 0, y: 0, z: -1 },
          other: { x: 0, y: 0, z: -1 },
        }
      : preset === 'custom'
        ? {
            vocals: {
              x: params.customPositions?.vocals?.x ?? 0,
              y: 0,
              z: params.customPositions?.vocals?.z ?? -1.3,
            },
            drums: {
              x: params.customPositions?.drums?.x ?? 0,
              y: 0.1,
              z: params.customPositions?.drums?.z ?? -2.8,
            },
            bass: {
              x: params.customPositions?.bass?.x ?? -1.2,
              y: -0.15,
              z: params.customPositions?.bass?.z ?? -2.0,
            },
            other: {
              x: params.customPositions?.other?.x ?? 1.6,
              y: 0.15,
              z: params.customPositions?.other?.z ?? -1.7,
            },
          }
        : {
            vocals: { ...BINAURAL_PRESET_POSITIONS[preset].vocals },
            drums: { ...BINAURAL_PRESET_POSITIONS[preset].drums },
            bass: { ...BINAURAL_PRESET_POSITIONS[preset].bass },
            other: { ...BINAURAL_PRESET_POSITIONS[preset].other },
          };

  if (preset === 'orbit_360') {
    const orbitRadius = 2.05 + Math.max(0, Math.min(1, chorusEnergy)) * 0.75;
    const ang = timeSec * 0.42;
    base.other = {
      x: Math.cos(ang) * orbitRadius,
      y: 0.22 * Math.sin(ang * 0.5),
      z: Math.sin(ang) * orbitRadius,
    };
    base.bass = {
      x: Math.cos(ang + Math.PI * 0.85) * (orbitRadius * 0.75),
      y: -0.2,
      z: Math.sin(ang + Math.PI * 0.85) * (orbitRadius * 0.75),
    };
    // Lead vocal stays strictly locked on center axis (x === 0) so listener never gets dizzy!
    base.vocals = { x: 0, y: 0, z: -1.15 };
  }

  // Stage view coupling ("声随景动"): rotate all sound sources opposite to stage camera yaw/pitch
  if (stageCoupled && preset !== 'off') {
    const yaw = -(params.stageYawRad ?? 0);
    const pitch = (params.stagePitchRad ?? 0) * 0.45;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    for (const key of ['vocals', 'drums', 'bass', 'other'] as const) {
      const p = base[key];
      const rx = p.x * cy - p.z * sy;
      const rz = p.x * sy + p.z * cy;
      base[key] = {
        x: Number(rx.toFixed(4)),
        y: Number((p.y + pitch * 0.8).toFixed(4)),
        z: Number(rz.toFixed(4)),
      };
    }
  }

  return base;
}

export interface ChamberDspParams {
  lowpassHz: number;
  highpassHz: number;
  wallPeakHz: number;
  wallPeakGainDb: number;
  warmthShelfDb: number;
  presencePeakDb: number;
  reflectionWet: number; // 0..0.65
  reflectionDelayMs: number;
  tapeDrive: number; // 0..1
  wowFlutterDepthSec: number; // 0..0.0025
  stereoWidth: number; // 0.55..1.15
}

/**
 * Computes physical acoustic chamber filter parameters for A2 (`AcousticChamberDsp`).
 */
export function computeChamberDspParams(params: {
  mode: AcousticChamberId;
  distance01: number;
  volume01?: number;
  underwaterSurfaced?: boolean;
}): ChamberDspParams {
  const d = Math.max(0, Math.min(1, params.distance01));
  const vol = Math.max(0.02, Math.min(1, params.volume01 ?? 0.65));

  if (params.mode === 'off') {
    return {
      lowpassHz: 20000,
      highpassHz: 20,
      wallPeakHz: 110,
      wallPeakGainDb: 0,
      warmthShelfDb: 0,
      presencePeakDb: 0,
      reflectionWet: 0,
      reflectionDelayMs: 28,
      tapeDrive: 0,
      wowFlutterDepthSec: 0,
      stereoWidth: 1.0,
    };
  }

  if (params.mode === 'next_room') {
    return {
      lowpassHz: Math.round(1450 - d * 920), // 1450Hz -> 530Hz drywall roll-off
      highpassHz: Math.round(45 + d * 25),
      wallPeakHz: 110,
      wallPeakGainDb: Number((2.2 + d * 2.8).toFixed(2)),
      warmthShelfDb: 1.5,
      presencePeakDb: -3.5,
      reflectionWet: Number((0.18 + d * 0.34).toFixed(3)),
      reflectionDelayMs: Math.round(42 + d * 68),
      tapeDrive: 0,
      wowFlutterDepthSec: 0,
      stereoWidth: Number((0.78 - d * 0.2).toFixed(2)),
    };
  }

  if (params.mode === 'car_cabin') {
    return {
      lowpassHz: Math.round(13500 - d * 3800),
      highpassHz: 34,
      wallPeakHz: 145,
      wallPeakGainDb: Number((1.8 + d * 1.4).toFixed(2)),
      warmthShelfDb: Number((2.0 + d * 1.2).toFixed(2)),
      presencePeakDb: 1.2,
      reflectionWet: Number((0.12 + d * 0.16).toFixed(3)),
      reflectionDelayMs: Math.round(14 + d * 16),
      tapeDrive: 0.1,
      wowFlutterDepthSec: 0,
      stereoWidth: 0.92,
    };
  }

  if (params.mode === 'warm_tape') {
    return {
      lowpassHz: Math.round(14800 - d * 3200),
      highpassHz: 30,
      wallPeakHz: 120,
      wallPeakGainDb: 1.4,
      warmthShelfDb: Number((2.2 + d * 1.8).toFixed(2)),
      presencePeakDb: -0.6,
      reflectionWet: Number((0.06 + d * 0.1).toFixed(3)),
      reflectionDelayMs: 22,
      tapeDrive: Number((0.28 + d * 0.48).toFixed(3)),
      wowFlutterDepthSec: Number((0.00045 + d * 0.00105).toFixed(6)), // ~0.15% subtle analog flutter
      stereoWidth: 0.96,
    };
  }

  if (params.mode === 'underwater') {
    const surfaced = Boolean(params.underwaterSurfaced);
    return {
      lowpassHz: surfaced ? 16500 : Math.round(620 - d * 340),
      highpassHz: 24,
      wallPeakHz: 180,
      wallPeakGainDb: surfaced ? 0.5 : 3.2,
      warmthShelfDb: surfaced ? 1.0 : 2.6,
      presencePeakDb: surfaced ? 1.4 : -5.5,
      reflectionWet: surfaced ? 0.16 : Number((0.36 + d * 0.26).toFixed(3)),
      reflectionDelayMs: surfaced ? 28 : Math.round(58 + d * 55),
      tapeDrive: 0,
      wowFlutterDepthSec: surfaced ? 0 : 0.0008,
      stereoWidth: surfaced ? 1.12 : 0.72,
    };
  }

  // late_night: Fletcher-Munson equal-loudness low-volume compensation
  const lowVolFactor = Math.max(0, Math.min(1, (0.55 - vol) / 0.45));
  const boost = 0.35 + lowVolFactor * 0.65 * (0.5 + d * 0.5);
  return {
    lowpassHz: 16200,
    highpassHz: 26,
    wallPeakHz: 95,
    wallPeakGainDb: Number((1.6 * boost).toFixed(2)),
    warmthShelfDb: Number((4.8 * boost).toFixed(2)),
    presencePeakDb: Number((2.6 * boost).toFixed(2)),
    reflectionWet: 0.06,
    reflectionDelayMs: 18,
    tapeDrive: 0.08,
    wowFlutterDepthSec: 0,
    stereoWidth: 0.95,
  };
}

export interface ChorusExpansionParams {
  stereoWidth: number; // 0.92 (verse) -> 1.28 (chorus)
  airShelfGainDb: number; // 0 -> +1.5 dB @ 10kHz
  warmBassGainDb: number; // 0 -> +1.5 dB @ 65Hz
}

/**
 * Pure M/S stereo width & harmonic air/bass bloom curve for A3 (`ChorusAcousticExpander`).
 */
export function computeChorusExpansionParams(
  chorusEnergy01: number,
  enabled: boolean,
  intensity = 1.0
): ChorusExpansionParams {
  if (!enabled) {
    return { stereoWidth: 1.0, airShelfGainDb: 0, warmBassGainDb: 0 };
  }
  const c = Math.max(0, Math.min(1, chorusEnergy01));
  const k = Math.max(0, Math.min(1.2, intensity));
  const width = 1.0 + (-0.08 + c * 0.36) * k; // 0.92 -> 1.28 at k=1
  return {
    stereoWidth: Number(width.toFixed(3)),
    airShelfGainDb: Number((c * 1.5 * k).toFixed(3)),
    warmBassGainDb: Number((c * 1.5 * k).toFixed(3)),
  };
}

// Camelot Wheel -> tonic MIDI note (C4 = 60) and mode ('minor' for A, 'major' for B)
const CAMELOT_TO_TONIC_MIDI: Record<string, { midi: number; minor: boolean }> = {
  '1A': { midi: 68, minor: true }, // Abm
  '2A': { midi: 63, minor: true }, // Ebm
  '3A': { midi: 70, minor: true }, // Bbm
  '4A': { midi: 65, minor: true }, // Fm
  '5A': { midi: 60, minor: true }, // Cm
  '6A': { midi: 67, minor: true }, // Gm
  '7A': { midi: 62, minor: true }, // Dm
  '8A': { midi: 69, minor: true }, // Am
  '9A': { midi: 64, minor: true }, // Em
  '10A': { midi: 71, minor: true }, // Bm
  '11A': { midi: 66, minor: true }, // F#m
  '12A': { midi: 61, minor: true }, // C#m
  '1B': { midi: 71, minor: false }, // B
  '2B': { midi: 66, minor: false }, // F#
  '3B': { midi: 61, minor: false }, // Db
  '4B': { midi: 68, minor: false }, // Ab
  '5B': { midi: 63, minor: false }, // Eb
  '6B': { midi: 70, minor: false }, // Bb
  '7B': { midi: 65, minor: false }, // F
  '8B': { midi: 60, minor: false }, // C
  '9B': { midi: 67, minor: false }, // G
  '10B': { midi: 62, minor: false }, // D
  '11B': { midi: 69, minor: false }, // A
  '12B': { midi: 64, minor: false }, // E
};

function midiToHz(midi: number): number {
  return Number((440 * Math.pow(2, (midi - 69) / 12)).toFixed(2));
}

/**
 * Maps a track's Camelot musical key (e.g. '8A', '11B') into a consonant 5-note pentatonic
 * crystal/marimba frequency set in Hz for A4 (`AudioRitualSynth` harmonic micro-foley).
 */
export function getCamelotScaleFrequencies(camelotKey?: string | null): number[] {
  const norm = (camelotKey || '8A').trim().toUpperCase();
  const entry = CAMELOT_TO_TONIC_MIDI[norm] ?? CAMELOT_TO_TONIC_MIDI['8A'];
  // Pentatonic intervals (always harmonious, zero dissonance with melody!)
  const intervals = entry.minor ? [0, 3, 5, 7, 10, 12] : [0, 2, 4, 7, 9, 12];
  return intervals.map((semi) => midiToHz(entry.midi + semi));
}
