'use client';

import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandScreen } from '@/components/BrandScreen';
import { brandFont } from '@/lib/brandFont';
import { isDisguisedTablet } from '@/lib/desktopOnly';

const noop = () => () => {};

/**
 * Laisse passer les ordinateurs, renvoie téléphones et tablettes vers l'app — sur TOUTES les
 * pages, session déjà ouverte comprise. `mobile` est la réponse du serveur ; les tablettes
 * déguisées en ordinateur ne se voient qu'ici, d'où un bref passage par l'écran normal.
 */
export function DesktopOnly({ mobile, children }: { mobile: boolean; children: React.ReactNode }) {
  const { t, i18n } = useTranslation();
  const tablet = useSyncExternalStore(noop, isDisguisedTablet, () => false);
  if (!mobile && !tablet) return children;
  return (
    <div className={`${brandFont.className} flex min-h-dvh flex-col`}>
      <BrandScreen title={t('desktop_only.title')} body={t('desktop_only.body')}>
        <a
          href={`https://nexatalk.io/${i18n.language}/get`}
          className="mt-8 rounded-full border-4 border-white bg-[#2236b6] px-7 py-2.5 text-[18px] font-bold tracking-[-0.03em] text-white shadow-[0_4px_4px_rgba(0,0,0,0.25)] transition-colors hover:bg-[#1a2a94]"
        >
          {t('desktop_only.get_app')}
        </a>
      </BrandScreen>
    </div>
  );
}
