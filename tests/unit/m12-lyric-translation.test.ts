import { describe, expect, it } from 'vitest';
import {
  alignBilingualTranslations,
  applyTranslationMap,
  autoParseLyrics,
  computeLyricsFingerprint,
  detectGtxSourceLang,
  isForeignLyricLine,
  needsChineseTranslation,
  translateLyricsToChinese,
} from '@meloharbor/library';

describe('M12 Bilingual Lyric Translation Engine', () => {
  it('detects English, Japanese, and Korean lyrics as needing Chinese translation while skipping native Chinese', () => {
    const english = autoParseLyrics(
      [
        '[00:10.00]Gotta be a way',
        '[00:13.00]To get you close to me',
        '[00:16.00]You gotta',
        '[00:19.00]Speak up if you want somebody',
        "[00:23.00]Can't let them get away oh no",
      ].join('\n')
    );
    expect(needsChineseTranslation(english.lines)).toBe(true);
    expect(isForeignLyricLine('Speak up if you want somebody')).toBe(true);

    const japanese = autoParseLyrics(
      [
        '[00:05.00]夢ならばどれほどよかったでしょう',
        '[00:10.00]未だにあなたのことを夢にみる',
      ].join('\n')
    );
    expect(needsChineseTranslation(japanese.lines)).toBe(true);

    const korean = autoParseLyrics(
      ['[00:05.00]오늘 밤 그대에게 달려갈게', '[00:10.00]별빛이 쏟아지는 밤'].join('\n')
    );
    expect(needsChineseTranslation(korean.lines)).toBe(true);

    const chinese = autoParseLyrics(
      ['[00:05.00]该如何形容你最贴切', '[00:10.00]拿什么跟你作比较才算特别'].join('\n')
    );
    expect(needsChineseTranslation(chinese.lines)).toBe(false);
    expect(isForeignLyricLine('该如何形容你最贴切')).toBe(false);

    const alreadyBilingual = autoParseLyrics(
      [
        '[00:10.00]Speak up if you want somebody',
        '[00:10.00]如果你想要一个人就大声说出来',
        "[00:15.00]Can't let them get away oh no",
        '[00:15.00]绝不能轻易放手哦不',
      ].join('\n')
    );
    expect(needsChineseTranslation(alreadyBilingual.lines)).toBe(false);
  });

  it('aligns external bilingual tlyric tracks cleanly even when timestamps are shifted by 2.4 seconds', () => {
    const target = autoParseLyrics(
      [
        '[00:10.00]Gotta be a way',
        '[00:13.00]To get you close to me',
        '[00:19.00]Speak up if you want somebody',
        "[00:23.00]Can't let them get away oh no",
      ].join('\n')
    );
    const sourceOrig = autoParseLyrics(
      [
        '[00:12.40]Gotta be a way',
        '[00:15.40]To get you close to me',
        '[00:21.40]Speak up if you want somebody',
        "[00:25.40]Can't let them get away oh no",
      ].join('\n')
    );
    const sourceTrans = autoParseLyrics(
      [
        '[00:12.40]一定有办法',
        '[00:15.40]让你靠近我',
        '[00:21.40]如果你想要一个人就大声说出来',
        '[00:25.40]绝不能让她溜走 哦不',
      ].join('\n')
    );

    const aligned = alignBilingualTranslations(target.lines, sourceOrig.lines, sourceTrans.lines);
    expect(aligned.get(0)).toBe('一定有办法');
    expect(aligned.get(1)).toBe('让你靠近我');
    expect(aligned.get(2)).toBe('如果你想要一个人就大声说出来');
    expect(aligned.get(3)).toBe('绝不能让她溜走 哦不');

    const mapObj = Object.fromEntries(Array.from(aligned.entries()).map(([k, v]) => [String(k), v]));
    const merged = applyTranslationMap(target, mapObj);
    expect(merged.lines[2].translation).toBe('如果你想要一个人就大声说出来');
    expect(target.lines[2].translation).toBeUndefined(); // Non-mutating
    expect(computeLyricsFingerprint(target.lines)).toHaveLength(16);

    // Semantic guard: never attach a wrong translation when timestamps collide on completely different text
    const unrelatedTarget = autoParseLyrics('[00:12.40]Completely different chorus lyrics');
    const guarded = alignBilingualTranslations(unrelatedTarget.lines, sourceOrig.lines, sourceTrans.lines);
    expect(guarded.has(0)).toBe(false);
  });

  it('translates foreign lyrics via Tier 1 NetEase official tlyric and falls back to Tier 2 batched MT', async () => {
    const parsed = autoParseLyrics(
      [
        '[00:10.00]Speak up if you want somebody',
        "[00:15.00]Can't let them get away oh no",
        "[00:20.00]You don't wanna end up sorry",
      ].join('\n')
    );

    // Tier 1 mock (NetEase returns official tlyric)
    const tier1Fetch: typeof fetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('/api/search/get/web')) {
        return new Response(
          JSON.stringify({
            code: 200,
            result: {
              songs: [{ id: 440208476, name: 'That Girl', duration: 176000, artists: [{ name: 'Olly Murs' }] }],
            },
          }),
          { status: 200 }
        );
      }
      if (s.includes('/api/song/lyric')) {
        return new Response(
          JSON.stringify({
            lrc: {
              lyric:
                "[00:10.00]Speak up if you want somebody\n[00:15.00]Can't let them get away oh no\n[00:20.00]You don't wanna end up sorry",
            },
            tlyric: {
              lyric:
                '[00:10.00]如果你爱她就大声说出来\n[00:15.00]不要让她轻易溜走 哦不\n[00:20.00]你不想最后追悔莫及',
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const r1 = await translateLyricsToChinese(
      parsed,
      { title: 'That Girl', artist: 'Olly Murs', durationSec: 176 },
      { fetchImpl: tier1Fetch }
    );
    expect(r1.source).toBe('netease_tlyric');
    expect(r1.translatedCount).toBe(3);
    expect(r1.lyrics.lines[0].translation).toBe('如果你爱她就大声说出来');

    // Tier 2 mock (NetEase has no tlyric -> Google GTX batched MT fills all 3 lines)
    const tier2Fetch: typeof fetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('translate.googleapis.com')) {
        return new Response(
          JSON.stringify([[['如果你想找人就说出来\n不能让他们逃走哦不\n你不想最后感到抱歉', 'src']]]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ code: 200, result: { songs: [] } }), { status: 200 });
    }) as typeof fetch;

    const r2 = await translateLyricsToChinese(
      parsed,
      { title: 'Rare Indie Track', artist: 'Unknown', durationSec: 180 },
      { fetchImpl: tier2Fetch }
    );
    expect(r2.source).toBe('auto_mt');
    expect(r2.translatedCount).toBe(3);
    expect(r2.lyrics.lines[0].translation).toBe('如果你想找人就说出来');
    expect(r2.lyrics.lines[2].translation).toBe('你不想最后感到抱歉');
  });

  it('detects and translates mixed Chinese+English, Chinese+Japanese, and Chinese+Korean tracks while keeping pure Chinese lines clean', async () => {
    const mixedTrack = autoParseLyrics(
      [
        '[00:05.00]夜风吹过窗台',
        '[00:09.00]我把心事写成歌',
        '[00:13.00]Baby 你就是我的唯一',
        '[00:17.00]I just wanna say 我爱你',
        '[00:21.00]Never gonna let you go',
        '[00:25.00]사랑해 我会一直陪着你',
        '[00:29.00]今夜星光灿烂 愛してるよ',
        '[00:33.00]Oh yeah la la la',
        '[00:37.00]直到世界的尽头',
      ].join('\n')
    );

    expect(needsChineseTranslation(mixedTrack.lines)).toBe(true);
    expect(isForeignLyricLine('夜风吹过窗台')).toBe(false);
    expect(isForeignLyricLine('Oh yeah la la la')).toBe(false);
    expect(isForeignLyricLine('Baby 你就是我的唯一')).toBe(true);
    expect(isForeignLyricLine('I just wanna say 我爱你')).toBe(true);
    expect(isForeignLyricLine('Never gonna let you go')).toBe(true);
    expect(isForeignLyricLine('사랑해 我会一直陪着你')).toBe(true);
    expect(isForeignLyricLine('今夜星光灿烂 愛してるよ')).toBe(true);

    // Language bucketing must NEVER send mixed CN+EN into sl=auto (GTX poisons sl=auto batches as zh-CN!)
    expect(detectGtxSourceLang('Baby 你就是我的唯一')).toBe('en');
    expect(detectGtxSourceLang('Never gonna let you go')).toBe('auto');
    expect(detectGtxSourceLang('사랑해 我会一直陪着你')).toBe('ko');
    expect(detectGtxSourceLang('今夜星光灿烂 愛してるよ')).toBe('ja');

    const capturedUrls: string[] = [];
    const mixedFetch: typeof fetch = (async (url: string | URL | Request) => {
      const s = String(url);
      capturedUrls.push(s);
      if (s.includes('translate.googleapis.com')) {
        const u = new URL(s);
        const sl = u.searchParams.get('sl');
        const q = u.searchParams.get('q') || '';
        if (sl === 'en') {
          return new Response(
            JSON.stringify([[['宝贝你是我的唯一\n我只想说我爱你', q]]]),
            { status: 200 }
          );
        }
        if (sl === 'auto') {
          return new Response(JSON.stringify([[['永远不会让你走', q]]]), { status: 200 });
        }
        if (sl === 'ko') {
          return new Response(JSON.stringify([[['我爱你', q]]]), { status: 200 });
        }
        if (sl === 'ja') {
          return new Response(JSON.stringify([[['我爱你', q]]]), { status: 200 });
        }
      }
      return new Response(JSON.stringify({ code: 200, result: { songs: [] } }), { status: 200 });
    }) as typeof fetch;

    const res = await translateLyricsToChinese(
      mixedTrack,
      { title: 'Mixed Pop', artist: 'Test Artist', durationSec: 210 },
      { fetchImpl: mixedFetch }
    );

    expect(res.source).toBe('auto_mt');
    expect(res.translatedCount).toBe(5);
    // Pure Chinese & vocal filler lines stay clean without redundant subtitles
    expect(res.lyrics.lines[0].translation).toBeUndefined();
    expect(res.lyrics.lines[1].translation).toBeUndefined();
    expect(res.lyrics.lines[7].translation).toBeUndefined();
    expect(res.lyrics.lines[8].translation).toBeUndefined();
    // Mixed CN+EN, pure EN, mixed CN+KR, and mixed CN+JP lines ALL translated cleanly!
    expect(res.lyrics.lines[2].translation).toBe('宝贝你是我的唯一');
    expect(res.lyrics.lines[3].translation).toBe('我只想说我爱你');
    expect(res.lyrics.lines[4].translation).toBe('永远不会让你走');
    expect(res.lyrics.lines[5].translation).toBe('我爱你 我会一直陪着你');
    expect(res.lyrics.lines[6].translation).toBe('今夜星光灿烂 我爱你');
    // Confirm sl=en and sl=auto were called in separate language-isolated batches
    expect(capturedUrls.some((u) => u.includes('sl=en'))).toBe(true);
    expect(capturedUrls.some((u) => u.includes('sl=auto'))).toBe(true);
  });
});
