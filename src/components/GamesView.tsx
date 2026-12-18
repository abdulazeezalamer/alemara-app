import React, { useEffect, useState } from 'react';
import { ChampionsBoard } from '../games/ChampionsBoard';
import { Plot4 } from '../games/plot4/Plot4Game';
import { Colorize } from '../games/colorize/ColorizeGame';
import { ArcaneDecks } from '../games/arcane/ArcaneGame';
import { Se2d } from '../games/se2d/Se2dGame';
import { HandGame } from '../games/hand/HandGame';
import { TrixGame } from '../games/trix/TrixGame';
import type { Member } from '../types/diwaniya';

import { RetroLauncherLazy as RetroLauncher } from '../lazyParts';
import { UpdateBar } from './UpdateBar';
import { ChunkBoundary } from '../utils/lazyChunk';
import { GameController } from '@phosphor-icons/react';

type ActiveGame = 'hub' | 'retro' | 'plot4' | 'colorize' | 'arcane' | 'se2d' | 'hand' | 'trix';

/** One group on the games tab (الورق / التحديات / الألعاب الفردية). */
const GamesSection: React.FC<{ emoji: string; title: string; hint?: string; children?: React.ReactNode }> = ({
  emoji,
  title,
  hint,
  children,
}) => (
  <section className="space-y-2.5">
    <h2 className="font-display text-base font-extrabold text-[#F3D98B]">
      <span aria-hidden>{emoji}</span> {title}
    </h2>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {children}
      {hint && (
        <div className="rounded-3xl border border-dashed border-[#D4AF37]/25 bg-[#140C07]/60 p-5 text-center text-xs font-bold text-[#8E7963]">
          {hint}
        </div>
      )}
    </div>
  </section>
);

export const GamesView: React.FC<{
  currentUid?: string;
  isAdmin?: boolean;
  /** Approved member (reads/writes «لوحة الأبطال» and the shared shelf). */
  canPlay?: boolean;
  members?: Member[];
  /** A match to open (from a notification or the challenge banner), with a nonce so the same one reopens. */
  openGame?: { game: 'plot4' | 'arcane' | 'se2d' | 'colorize' | 'hand' | 'trix'; id: string; nonce: number } | null;
}> = ({ currentUid, isAdmin = false, canPlay = false, members = [], openGame = null }) => {
  const [activeGame, setActiveGame] = useState<ActiveGame>(openGame ? openGame.game : 'hub');
  useEffect(() => {
    if (openGame) setActiveGame(openGame.game);
  }, [openGame]);
  const openPlot4 = openGame?.game === 'plot4' ? openGame : null;
  const openArcane = openGame?.game === 'arcane' ? openGame : null;
  const openSe2d = openGame?.game === 'se2d' ? openGame : null;
  const openColorize = openGame?.game === 'colorize' ? openGame : null;

  if (activeGame === 'plot4' && currentUid) {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <Plot4
          key={openPlot4?.nonce ?? 0}
          uid={currentUid}
          members={members}
          openGameId={openPlot4?.id ?? null}
          onBack={() => setActiveGame('hub')}
        />
      </div>
    );
  }

  if (activeGame === 'colorize' && currentUid) {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <Colorize
          key={openColorize?.nonce ?? 0}
          uid={currentUid}
          members={members}
          openGameId={openColorize?.id ?? null}
          onBack={() => setActiveGame('hub')}
        />
      </div>
    );
  }

  if (activeGame === 'arcane' && currentUid) {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <ArcaneDecks
          key={openArcane?.nonce ?? 0}
          uid={currentUid}
          members={members}
          openGameId={openArcane?.id ?? null}
          onBack={() => setActiveGame('hub')}
        />
      </div>
    );
  }

  if (activeGame === 'se2d' && currentUid) {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <Se2d
          key={openSe2d?.nonce ?? 0}
          uid={currentUid}
          members={members}
          openGameId={openSe2d?.id ?? null}
          onBack={() => setActiveGame('hub')}
        />
      </div>
    );
  }

  // الهاند: مفتوحة للكل (١٧ ديسمبر)، واللي انعزم يدخل من الدعوة
  if (activeGame === 'hand' && currentUid && (isAdmin || canPlay || openGame?.game === 'hand')) {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <HandGame
          key={openGame?.game === 'hand' ? openGame.nonce : 0}
          uid={currentUid}
          members={members}
          isAdmin={isAdmin}
          openTableId={openGame?.game === 'hand' ? openGame.id : null}
          onBack={() => setActiveGame('hub')}
        />
      </div>
    );
  }

  // التركس: مفتوحة للكل (١٨ ديسمبر)، واللي انعزم يدخل من الدعوة
  if (activeGame === 'trix' && currentUid && (isAdmin || canPlay || openGame?.game === 'trix')) {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <TrixGame
          key={openGame?.game === 'trix' ? openGame.nonce : 0}
          uid={currentUid}
          members={members}
          openTableId={openGame?.game === 'trix' ? openGame.id : null}
          onBack={() => setActiveGame('hub')}
        />
      </div>
    );
  }

  if (activeGame === 'retro') {
    return (
      <>
      <div className="mx-auto mb-3 max-w-3xl">
        <UpdateBar />
      </div>
      <ChunkBoundary>
      <React.Suspense
        fallback={<div className="py-16 text-center text-sm text-[#B9A590]">يجهّز الألعاب...</div>}
      >
        <RetroLauncher
          currentUid={currentUid}
          isAdmin={isAdmin}
          canPlay={canPlay}
          onBack={() => setActiveGame('hub')}
        />
      </React.Suspense>
      </ChunkBoundary>
      </>
    );
  }


  return (
    <div className="space-y-4 pb-6 max-w-3xl mx-auto">
      <UpdateBar />
      <div className="flex items-center gap-2.5">
        <GameController weight="duotone" className="h-7 w-7 text-[#D4AF37] shrink-0" />
        <div>
          <h1 className="font-display text-xl font-extrabold text-[#F3D98B]">
            ألعاب الديوانية
          </h1>
          <p className="text-xs text-[#B9A590]">
            تحديات خفيفة ومسلية للربع بالمجلس
          </p>
        </div>
      </div>

      <ChampionsBoard enabled={canPlay} />

      <GamesSection emoji="🃏" title="الورق">
        {/* الهاند: مفتوحة للكل من ١٧ ديسمبر. */}
        {(isAdmin || canPlay) && currentUid ? (
          <button
            type="button"
            onClick={() => setActiveGame('hand')}
            className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#140A06] text-right shadow-lg hover:border-[#D4AF37] transition-colors"
          >
            <img src="/hand/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" decoding="async" />
            <div className="flex items-center justify-between gap-2 p-4">
              <h2 className="sr-only">هاند 75</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">الهاند على قوانينا: النزول بـ٧٥، اثنين أو أربعة، ضد الربع أو الكمبيوتر.</p>
              <span className="shrink-0 rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-3 py-1 text-xs font-extrabold text-[#D4AF37]">العب</span>
            </div>
          </button>
        ) : (
          <div className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#140A06] text-right shadow-lg" aria-label="هاند ٧٥">
            <img src="/hand/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" decoding="async" />
            <div className="flex items-center justify-between gap-2 p-4">
              <h2 className="sr-only">هاند 75</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">الهاند على قوانينا: النزول بـ٧٥، اثنين أو أربعة، ضد الربع أو الكمبيوتر.</p>
              <span className="shrink-0 rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-3 py-1 text-xs font-extrabold text-[#D4AF37]">للأعضاء</span>
            </div>
          </div>
        )}
        {/* التركس: مفتوحة للكل (١٨ ديسمبر) */}
        {(isAdmin || canPlay) && currentUid ? (
          <button
            type="button"
            onClick={() => setActiveGame('trix')}
            className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#140A06] text-right shadow-lg hover:border-[#D4AF37] transition-colors"
          >
            <img src="/trix/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" decoding="async" />
            <div className="flex items-center justify-between gap-2 p-4">
              <h2 className="sr-only">تركس</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">التركس: أربع ممالك وخمس أكلات، فردي أو اثنين ضد اثنين، مع الدبل. ضد الربع أو الكمبيوتر.</p>
              <span className="shrink-0 rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-3 py-1 text-xs font-extrabold text-[#D4AF37]">العب</span>
            </div>
          </button>
        ) : (
          <div className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#140A06] text-right shadow-lg" aria-label="تركس">
            <img src="/trix/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" decoding="async" />
            <div className="flex items-center justify-between gap-2 p-4">
              <h2 className="sr-only">تركس</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">التركس: أربع ممالك وخمس أكلات، فردي أو اثنين ضد اثنين، مع الدبل.</p>
              <span className="shrink-0 rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-3 py-1 text-xs font-extrabold text-[#D4AF37]">للأعضاء</span>
            </div>
          </div>
        )}
      </GamesSection>

      <GamesSection emoji="⚔️" title="التحديات">
        {canPlay && (
          <button
            type="button"
            onClick={() => setActiveGame('plot4')}
            className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#0E0B09] text-right shadow-lg hover:border-[#D4AF37] transition-colors"
          >
            <img src="/plot4/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" decoding="async" />
            <div className="space-y-1.5 p-4">
              <h2 className="sr-only">Plot4</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">
                أربعة على خط بصناديق حمرا وصفرا، فيها قفل وسهم ودوائر. تحدّى الربع أو الكمبيوتر.
              </p>
              <span className="inline-block text-xs font-extrabold text-[#D4AF37]">العب الحين</span>
            </div>
          </button>
        )}
        {canPlay && (
          <button
            type="button"
            onClick={() => setActiveGame('colorize')}
            className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#070B16] text-right shadow-lg hover:border-[#D4AF37] transition-colors"
          >
            <img src="/colorize/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" decoding="async" />
            <div className="space-y-1.5 p-4">
              <h2 className="sr-only">Colorize</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">
                لوّن الكرات، امسح صفوفك العشرين، وحاوط وجوه الشباب قبل ما يطيحون. ضد الكمبيوتر.
              </p>
              <span className="inline-block text-xs font-extrabold text-[#D4AF37]">العب الحين</span>
            </div>
          </button>
        )}
        {canPlay && (
          <button
            type="button"
            onClick={() => setActiveGame('arcane')}
            className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#140A06] text-right shadow-lg hover:border-[#D4AF37] transition-colors"
          >
            <img src="/arcane/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" decoding="async" />
            <div className="space-y-1.5 p-4">
              <h2 className="sr-only">Arcane Decks</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">
                سباق ذاكرة بوجوه الشباب وأغراض الديوانية. طابق الـ١٥ زوج قبل خصمك، وخربط أوراقه بالهجمة.
              </p>
              <span className="inline-block text-xs font-extrabold text-[#D4AF37]">العب الحين</span>
            </div>
          </button>
        )}
        {canPlay && (
          <button
            type="button"
            onClick={() => setActiveGame('se2d')}
            className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#15171A] text-right shadow-lg hover:border-[#D4AF37] transition-colors"
          >
            <img src="/se2d/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" decoding="async" />
            <div className="space-y-1.5 p-4">
              <h2 className="sr-only">SE2D</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">
                ٣ عملات لك و٣ لخصمك، والمنهولة بالنص. صوّب بالمقبض ودخّل عملاتك وطيّر عملاته. تحدّى الربع أو الكمبيوتر.
              </p>
              <span className="inline-block text-xs font-extrabold text-[#D4AF37]">العب الحين</span>
            </div>
          </button>
        )}
      </GamesSection>

      <GamesSection emoji="🎮" title="الألعاب الفردية">
        <button
          type="button"
          onClick={() => setActiveGame('retro')}
          className="relative min-h-[190px] overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#0B1430] text-right shadow-lg hover:border-[#D4AF37] transition-colors md:col-span-2 md:min-h-[260px]"
        >
          {/* Art: a 90s console in the majlis (Azeez's picture); the right side is dark for the text. */}
          <img
            src="/retro/card.webp"
            alt=""
            className="absolute inset-0 h-full w-full object-cover object-left"
          />
          <div aria-hidden className="absolute inset-0 bg-[linear-gradient(to_left,rgba(11,20,48,0.96)_0%,rgba(11,20,48,0.88)_50%,rgba(11,20,48,0.35)_72%,rgba(11,20,48,0)_88%)] md:bg-[linear-gradient(to_left,rgba(11,20,48,0.95)_0%,rgba(11,20,48,0.7)_40%,rgba(11,20,48,0)_65%)]" />
          <div className="relative ml-auto flex w-[62%] flex-col items-start gap-2 p-5 md:w-[50%]" dir="rtl">
            <GameController weight="duotone" className="h-8 w-8 text-[#D4AF37]" />
            <h2 className="font-display text-base font-extrabold text-[#F7EFE4] [text-shadow:0_1px_6px_rgba(0,0,0,0.8)]">
              ألعاب سيجا ونينتندو
            </h2>
            <p className="text-xs leading-relaxed text-[#E8DAC6] [text-shadow:0_1px_4px_rgba(0,0,0,0.9)]">
              ميغا درايف، ماستر سيستم، قيم قير، NES، سوبر نينتندو، قيم بوي و GBA — ضيف ألعابك والعبها هنا مع أزرار وحفظ.
            </p>
            <span className="inline-block text-xs font-extrabold text-[#D4AF37]">افتح الألعاب</span>
          </div>
        </button>
      </GamesSection>
    </div>
  );
};
