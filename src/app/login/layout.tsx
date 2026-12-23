import { Inter } from 'next/font/google';

/**
 * L'écran de connexion reprend l'habillage du site vitrine (dépôt `nexa-site`), police comprise :
 * on y arrive souvent depuis nexatalk.io. La messagerie, elle, garde sa propre police.
 */
const inter = Inter({ subsets: ['latin', 'latin-ext'] });

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${inter.className} flex min-h-dvh flex-col`}>{children}</div>;
}
