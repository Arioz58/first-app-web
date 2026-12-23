'use client';

import { motion } from 'framer-motion';
import QRCode from 'qrcode';
import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createWebSession, waitForApproval } from '@/lib/webSession';
import { Logo } from '@/components/Logo';
import type { AuthUser } from '@/lib/auth';

/**
 * Marge avant expiration à laquelle on renouvelle le QR.
 *
 * ⚠️ On renouvelle AVANT l'échéance, pas après : un QR périmé scanné entre-temps afficherait
 * une erreur au téléphone alors que l'écran semblait valide.
 */
const RENEW_MARGIN_MS = 5000;

/** Connexion par QR : le mobile scanne, le navigateur reçoit ses jetons par socket. */
export function QrLogin({ onConnected }: { onConnected: (user: AuthUser) => void }) {
  const { t } = useTranslation();
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [error, setError] = useState('');

  const stopRef = useRef<(() => void) | null>(null);
  const renewRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * ⚠️ Le rappel est gardé dans une ref, écrite depuis un EFFET et non pendant le rendu
   * (React 19 l'interdit) : `start` est mémoïsé sans dépendance — il ne doit pas se recréer,
   * sinon chaque rendu relancerait une demande de QR — et lirait donc un rappel figé.
   */
  const onConnectedRef = useRef(onConnected);
  useEffect(() => {
    onConnectedRef.current = onConnected;
    // ⚠️ `t` inclus : le message d'erreur doit suivre un changement de langue.
  }, [onConnected, t]);

  /**
   * ⚠️ La fonction se rappelle elle-même pour le renouvellement : elle passe donc par une
   * ref, un `useCallback` ne pouvant pas se référencer avant d'être déclaré.
   */
  const startRef = useRef<() => void>(() => {});

  const start = useCallback(() => {
    void (async () => {
      try {
        // ⚠️ On coupe l'attente PRÉCÉDENTE avant d'en ouvrir une autre : sans cela, chaque
        // renouvellement laisserait un socket écouter un jeton mort.
        stopRef.current?.();
        setError('');

        const session = await createWebSession();
        // Le QR ne contient que le jeton : rien d'autre n'a besoin d'y être, et un contenu
        // plus riche donnerait de l'information à qui photographie l'écran.
        setDataUrl(
          await QRCode.toDataURL(session.token, {
            width: 720,
            margin: 0,
            // ⚠️ Correction MAXIMALE : le logo posé au centre cache une partie du code.
            errorCorrectionLevel: 'H',
            color: { dark: '#2236b6', light: '#ffffff' },
          }),
        );

        const remaining = new Date(session.expiresAt).getTime() - Date.now();

        stopRef.current = waitForApproval(session.token, (user) =>
          onConnectedRef.current(user),
        );

        if (renewRef.current) clearTimeout(renewRef.current);
        renewRef.current = setTimeout(
          () => startRef.current(),
          Math.max(5000, remaining - RENEW_MARGIN_MS),
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : t('login.qr_failed'));
      }
    })();
    // ⚠️ `t` inclus : le message d'erreur doit suivre un changement de langue.
  }, [t]);

  useEffect(() => {
    startRef.current = start;
    start();
    return () => {
      stopRef.current?.();
      if (renewRef.current) clearTimeout(renewRef.current);
    };
  }, [start]);

  // Carte toujours BLANCHE, même en thème sombre : un code clair sur fond sombre se scanne mal.
  return (
    <div className="flex flex-col items-center">
      <div className="relative rounded-[40px] bg-white p-7 shadow-[0_4px_14px_rgba(0,0,0,0.18)] sm:p-8">
        <div className="relative size-[232px] sm:size-[260px]">
          {dataUrl && (
            // Clé = le code : chaque renouvellement arrive en fondu au lieu de clignoter.
            <motion.div key={dataUrl} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- image générée en data URL */}
              <img src={dataUrl} alt={t('login.qr_title')} className="size-full" />
              <span className="absolute left-1/2 top-1/2 flex size-[58px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-2xl bg-white text-[#2236b6]">
                <Logo className="h-[42px]" />
              </span>
            </motion.div>
          )}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- petit SVG décoratif */}
        <img src="/login/sticker-bubbles.svg" alt="" className="pointer-events-none absolute -right-9 -top-11 w-[84px] rotate-6" />
      </div>

      {error && (
        <div role="alert" className="mt-6 text-center text-[15px]">
          <p className="text-red-600 dark:text-red-400">{error}</p>
          <button type="button" onClick={start} className="mt-1 font-semibold underline underline-offset-4">
            {t('login.qr_refresh')}
          </button>
        </div>
      )}
    </div>
  );
}
