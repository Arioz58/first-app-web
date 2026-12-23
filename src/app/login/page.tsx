'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandScreen } from '@/components/BrandScreen';
import { QrLogin } from '@/components/QrLogin';
import { hasSession } from '@/lib/auth';

/**
 * Connexion par QR code UNIQUEMENT (décision du 23/12) : la connexion par numéro, gardée en repli
 * depuis septembre, a été retirée. Un compte se crée et s'ouvre dans l'app mobile.
 */
export default function LoginPage() {
  const { t } = useTranslation();
  const router = useRouter();

  // Déjà connecté : on ne montre pas un écran de connexion à quelqu'un qui a une session.
  useEffect(() => {
    if (hasSession()) router.replace('/');
  }, [router]);

  return (
    <BrandScreen title={t('login.qr_heading')} body={t('login.qr_help')}>
      <div className="mt-10">
        <QrLogin onConnected={() => router.replace('/chat')} />
      </div>
    </BrandScreen>
  );
}
