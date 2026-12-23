import { Logo } from '@/components/Logo';
import { ThemeToggle } from '@/components/ThemeToggle';

/** Écran aux couleurs du site vitrine : en-tête (logo, thème), titre, une phrase, puis le contenu. */
export function BrandScreen({
  title,
  body,
  children,
}: {
  /** `*mot*` = mot en bleu, `\n` = retour à la ligne — même écriture que le site vitrine. */
  title: string;
  body: string;
  children: React.ReactNode;
}) {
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
        <h1 className="whitespace-pre-line text-center text-[38px] font-bold leading-[1.12] tracking-[-0.03em] sm:text-[52px]">
          {title.split('*').map((part, i) =>
            i % 2 ? (
              <span key={i} className="text-[#2236b6] dark:text-[#8c9bff]">
                {part}
              </span>
            ) : (
              part
            ),
          )}
        </h1>
        <p className="mt-3 text-balance text-center text-[17px] font-medium text-black/65 dark:text-white/65">{body}</p>
        {children}
      </div>
    </main>
  );
}
