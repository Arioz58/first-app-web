'use client';

import { Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getThemePref, resolveTheme, setThemePref } from '@/lib/theme';

/**
 * Bascule clair ⇄ sombre. Le même réglage que celui du profil : le choix y reste modifiable,
 * « Système » compris.
 *
 * ⚠️ L'icône est choisie par le CSS (`dark:`) et non par l'état : le serveur ignore le réglage
 * de l'appareil, et la décider en JavaScript créerait un écart à l'hydratation.
 */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-label={t('login.toggle_theme')}
      title={t('login.toggle_theme')}
      onClick={() => setThemePref(resolveTheme(getThemePref()) === 'dark' ? 'light' : 'dark')}
      className={`flex size-11 items-center justify-center rounded-full bg-white text-[#2236b6] shadow-[0_2px_6px_rgba(0,0,0,0.12)] transition-colors hover:bg-[#eef0ff] dark:bg-white/10 dark:text-white dark:shadow-none dark:hover:bg-white/20 ${className}`}
    >
      <Moon size={20} strokeWidth={2.25} className="dark:hidden" />
      <Sun size={20} strokeWidth={2.25} className="hidden dark:block" />
    </button>
  );
}
