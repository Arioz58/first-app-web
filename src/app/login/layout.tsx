import { brandFont } from '@/lib/brandFont';

/** L'écran de connexion reprend l'habillage du site vitrine ; la messagerie garde sa police. */
export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${brandFont.className} flex min-h-dvh flex-col`}>{children}</div>;
}
