'use client';

import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { hasSession, sendCode, verifyCode } from '@/lib/auth';
import { Logo } from '@/components/Logo';
import { QrLogin } from '@/components/QrLogin';
import { ThemeToggle } from '@/components/ThemeToggle';

/** Longueur du code OTP — alignée sur le mobile (6 champs individuels). */
const CODE_LENGTH = 6;
/** Attente avant de pouvoir redemander un code, comme sur mobile. */
const RESEND_COOLDOWN = 45;

const FIELD =
  'w-full rounded-2xl border-2 border-black/10 bg-white px-5 py-3.5 text-[17px] outline-none transition-colors placeholder:text-black/35 focus:border-[#2236b6] dark:border-white/15 dark:bg-white/5 dark:placeholder:text-white/35 dark:focus:border-[#8c9bff]';
/** Bouton principal du site vitrine : sticker bleu à bord blanc découpé. */
const PRIMARY =
  'w-full rounded-full border-4 border-white bg-[#2236b6] py-2.5 text-[18px] font-bold tracking-[-0.03em] text-white shadow-[0_4px_4px_rgba(0,0,0,0.25)] transition-colors hover:bg-[#1a2a94] disabled:opacity-50';
const LINK = 'underline-offset-4 hover:underline disabled:no-underline disabled:opacity-50';

/** `*mot*` = mot en bleu, `\n` = retour à la ligne — même écriture que le site vitrine. */
function Heading({ text }: { text: string }) {
  return (
    <h1 className="whitespace-pre-line text-center text-[38px] font-bold leading-[1.12] tracking-[-0.03em] sm:text-[52px]">
      {text.split('*').map((part, i) =>
        i % 2 ? (
          <span key={i} className="text-[#2236b6] dark:text-[#8c9bff]">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </h1>
  );
}

export default function LoginPage() {
  const { t } = useTranslation();
  const router = useRouter();
  /**
   * QR en principal, numéro en REPLI — décision du 2 sept.
   *
   * ⚠️ Le repli n'est pas décoratif : sans téléphone sous la main (déchargé, appareil photo
   * cassé), le QR seul enfermerait dehors quelqu'un qui a pourtant un compte valide.
   */
  const [mode, setMode] = useState<'qr' | 'phone'>('qr');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  // Déjà connecté : on ne montre pas un écran de connexion à quelqu'un qui a une session.
  useEffect(() => {
    if (hasSession()) router.replace('/');
  }, [router]);

  // Compte à rebours du renvoi.
  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setInterval(() => setCooldown((c) => c - 1), 1000);
    return () => clearInterval(id);
  }, [cooldown]);

  const submitPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await sendCode(phone.trim());
      setStep('code');
      setCooldown(RESEND_COOLDOWN);
      // Le champ suivant prend le focus : sur un écran de saisie en deux temps, obliger à
      // cliquer pour continuer casse le rythme.
      setTimeout(() => codeRef.current?.focus(), 50);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('error'));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await verifyCode(phone.trim(), code.trim(), name.trim() || undefined);
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('login.invalid_code'));
      setBusy(false);
    }
  };

  const heading = mode === 'qr' ? 'qr_heading' : step === 'phone' ? 'phone_heading' : 'code_heading';

  return (
    <main className="flex flex-1 flex-col bg-[#f8f8f8] px-5 text-black dark:bg-zinc-950 dark:text-white">
      <header className="flex items-center justify-between pt-8 sm:px-8">
        <div className="flex items-center gap-0.5 text-[28px] font-bold tracking-[-0.03em] text-[#2236b6] dark:text-white">
          <Logo className="h-[42px]" />
          Nexa
        </div>
        <ThemeToggle />
      </header>

      <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col items-center justify-center py-10">
        <Heading text={t(`login.${heading}`)} />
        <p className="mt-3 text-center text-[17px] font-medium text-black/65 dark:text-white/65">
          {mode === 'qr'
            ? t('login.qr_help')
            : step === 'phone'
              ? t('login.phone_hint')
              : t('login.code_sent', { phone })}
        </p>

        <div className={mode === 'qr' ? 'mt-10' : 'mt-8 w-full max-w-[360px]'}>
          {mode === 'qr' ? (
            <QrLogin onConnected={() => router.replace('/chat')} />
          ) : step === 'phone' ? (
            <form onSubmit={submitPhone} className="space-y-3">
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                autoFocus
                required
                aria-label={t('login.phone_label')}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={t('login.phone_example')}
                className={FIELD}
              />
              <input
                type="text"
                autoComplete="given-name"
                aria-label={t('login.first_name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('login.first_name')}
                className={FIELD}
              />
              <button type="submit" disabled={busy || !phone.trim()} className={PRIMARY}>
                {busy ? t('login.sending') : t('login.get_code')}
              </button>
            </form>
          ) : (
            <form onSubmit={submitCode} className="space-y-3">
              <input
                ref={codeRef}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={CODE_LENGTH}
                required
                aria-label={t('login.code_label')}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                className={`${FIELD} text-center !text-[26px] font-semibold tracking-[0.35em]`}
              />
              <button type="submit" disabled={busy || code.length < CODE_LENGTH} className={PRIMARY}>
                {busy ? t('login.verifying') : t('login.sign_in')}
              </button>
              <div className="flex items-center justify-between pt-1 text-[15px] text-black/65 dark:text-white/65">
                <button
                  type="button"
                  onClick={() => {
                    setStep('phone');
                    setCode('');
                    setError('');
                  }}
                  className={LINK}
                >
                  {t('login.change_number')}
                </button>
                <button
                  type="button"
                  disabled={cooldown > 0}
                  onClick={() => {
                    sendCode(phone.trim()).catch(() => {});
                    setCooldown(RESEND_COOLDOWN);
                  }}
                  className={LINK}
                >
                  {cooldown > 0 ? t('login.resend_in', { seconds: cooldown }) : t('login.resend')}
                </button>
              </div>
            </form>
          )}

          {error && (
            <p role="alert" className="mt-4 text-center text-[15px] text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setMode(mode === 'qr' ? 'phone' : 'qr');
            setStep('phone');
            setError('');
          }}
          className={`mt-9 text-[17px] font-bold tracking-[-0.02em] text-[#2236b6] dark:text-[#8c9bff] ${LINK}`}
        >
          {t(mode === 'qr' ? 'login.use_number' : 'login.back_to_qr')}
        </button>
      </div>
    </main>
  );
}
