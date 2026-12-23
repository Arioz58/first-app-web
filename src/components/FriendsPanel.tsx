'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { IconBack } from '@/components/icons';
import { fetchFriends, startDirectConversation, type Friend } from '@/lib/conversations';
import {
  acceptFriendRequest,
  cancelFriendRequest,
  fetchFriendRequests,
  fetchSuggestions,
  refuseFriendRequest,
  removeFriend,
  type FriendRequest,
  type Suggestion,
} from '@/lib/friends';
// ⚠️ `sendFriendRequest` vit dans `contacts` et non dans `friends` : c'est la recherche par
// numéro qui l'a introduite en premier. Importée là où elle est, plutôt que dupliquée.
import { sendFriendRequest } from '@/lib/contacts';

type Tab = 'friends' | 'received' | 'sent' | 'suggestions';

/** ⚠️ Clés i18n et non libellés : traduits à l'affichage. */
const TAB_KEY: Record<Tab, string> = {
  friends: 'friends.my_friends',
  received: 'friends.received',
  sent: 'friends.sent',
  suggestions: 'friends.suggestions',
};

/**
 * « Amis » — pendant web de `components/FriendsPanel.tsx` du mobile.
 *
 * ⚠️ Sa raison d'être : le web savait ENVOYER une demande d'ami (recherche par numéro) mais
 * pas en accepter une. Une demande reçue restait donc en suspens jusqu'à ce que la personne
 * ouvre son téléphone — la moitié d'un échange ne pouvait pas se conclure.
 *
 * ⚠️ Recouvre la colonne de la liste, comme « Vous » : la conversation ouverte reste visible
 * à droite et revenir ne la ferme pas.
 */
export function FriendsPanel({
  onClose,
  onOpenConversation,
  onOpenProfile,
  onFindPeople,
  onCountChange,
}: {
  /**
   * ⚠️ OPTIONNEL depuis que les amis sont une DESTINATION de la barre de navigation et non
   * plus un panneau posé par-dessus la liste. Une destination ne se referme pas : on en sort
   * en allant ailleurs. La flèche de retour n'apparaît donc que si un appelant en fournit une.
   */
  onClose?: () => void;
  onOpenConversation: (conversationId: string) => void;
  /** Ouvre le profil de quelqu'un — la fenêtre est portée par la liste. */
  onOpenProfile: (userId: string) => void;
  /**
   * Mène à la recherche par numéro.
   *
   * ⚠️ C'est le SEUL moyen, sur le web, de trouver quelqu'un qu'on n'a pas déjà : pas de
   * carnet d'adresses dans un navigateur. Sans ce relais, l'onglet « Envoyées » vide est un
   * cul-de-sac — il constate qu'on n'a envoyé aucune demande sans dire par où en envoyer une.
   */
  onFindPeople: () => void;
  /** Remonte le nombre de demandes reçues, pour la pastille de l'en-tête. */
  onCountChange: (n: number) => void;
}) {
  /**
   * ⚠️ Renommée `tr` : ce composant utilise déjà `t` comme variable de boucle sur les onglets
   * (`(['friends', ...] as Tab[]).map((t) => …)`). Garder le nom habituel masquerait l'un par
   * l'autre à l'intérieur de la boucle, là où les deux servent.
   */
  const { t: tr, i18n } = useTranslation();
  const [tab, setTab] = useState<Tab>('friends');
  const [friends, setFriends] = useState<Friend[]>([]);
  const [received, setReceived] = useState<FriendRequest[]>([]);
  const [sent, setSent] = useState<FriendRequest[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  /** Ligne en cours de traitement : évite le double clic sur « Accepter ». */
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  /**
   * ⚠️ Chaîne de promesses et non `async/await` : les `setState` vivent alors dans un
   * callback `.then`, donc APRÈS le rendu. Écrits dans le corps d'une fonction `async`
   * appelée depuis un effet, React 19 les signale comme des rendus en cascade.
   */
  const load = useCallback(
    () =>
      /**
       * ⚠️ Les suggestions sont chargées AVEC le reste et leur échec est absorbé
       * séparément : c'est la seule des trois listes dont l'absence n'empêche rien. Les
       * mettre dans le même `Promise.all` ferait échouer l'écran entier pour un confort.
       */
      Promise.all([
        fetchFriends(),
        fetchFriendRequests(),
        fetchSuggestions().catch(() => [] as Suggestion[]),
      ])
        .then(([f, [r, s], sug]) => {
          setFriends(f);
          setReceived(r);
          setSent(s);
          setSuggestions(sug);
          onCountChange(r.length);
        })
        // Réseau : on laisse les listes en l'état plutôt que de les vider.
        .catch(() => {})
        .finally(() => setLoading(false)),
    [onCountChange],
  );

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * ⚠️ On RECHARGE après chaque action au lieu de retirer la ligne à la main : accepter une
   * demande la fait disparaître des reçues ET apparaître dans les amis. Deux listes à tenir
   * d'un côté, une requête de l'autre — et le serveur fait foi.
   */
  const run = (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setError('');
    void action()
      .then(load)
      .catch((e) => setError(e.message))
      .finally(() => setBusy(null));
  };

  const openChat = (userId: string) =>
    run(`chat:${userId}`, () =>
      startDirectConversation(userId).then((c) => {
        onOpenConversation(c.id);
        onClose?.();
      }),
    );

  const visibleFriends = friends.filter((f) =>
    query.trim() ? f.name.toLowerCase().includes(query.trim().toLowerCase()) : true,
  );

  const row = (
    user: Friend,
    actions: { label: string; onClick: () => void; kind?: 'primary' | 'danger' }[],
    subtitle?: string,
  ) => (
    <li key={user.id} className="flex items-center gap-3 px-4 py-2.5">
      {/* ⚠️ Seuls l'avatar et le nom ouvrent le profil, pas la ligne entière : les boutons
          d'action vivent à droite, et un parent cliquable capterait leurs clics. */}
      <button
        onClick={() => onOpenProfile(user.id)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
      <Avatar name={user.name} photoUrl={user.photoUrl} size={40} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-slate-900 dark:text-zinc-100">{user.name}</p>
        {subtitle && <p className="truncate text-xs text-slate-400">{subtitle}</p>}
      </div>
      </button>
      <div className="flex shrink-0 gap-1.5">
        {actions.map((a) => (
          <button
            key={a.label}
            disabled={!!busy}
            onClick={a.onClick}
            className={`rounded-lg px-2.5 py-1.5 text-sm font-medium disabled:opacity-40 ${
              a.kind === 'primary'
                ? 'bg-[#1E40AF] text-white'
                : a.kind === 'danger'
                  ? 'text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            {a.label}
          </button>
        ))}
      </div>
    </li>
  );

  const empty = (text: string) => (
    <p className="px-6 py-10 text-center text-sm text-slate-400">{text}</p>
  );

  /** Bouton d'appel vers la recherche par numéro. */
  const findPeopleButton = (variant: 'primary' | 'discret') => (
    <button
      onClick={onFindPeople}
      className={
        variant === 'primary'
          ? 'mt-4 rounded-xl bg-[#1E40AF] px-4 py-2 text-sm font-semibold text-white'
          : 'mx-auto mt-2 mb-4 block rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
      }
    >
      {tr('friends.find_by_phone')}
    </button>
  );

  return (
    /*
      ⚠️ `absolute inset-0` seulement quand il RECOUVRE la liste (appelé avec `onClose`). En
      destination il occupe simplement la colonne : superposé, il masquerait le pied de colonne
      et la barre de navigation.
    */
    <div
      className={
        onClose
          ? 'absolute inset-0 z-30 flex flex-col bg-white dark:bg-zinc-900'
          : 'flex flex-1 flex-col overflow-hidden bg-white dark:bg-zinc-900'
      }
    >
      {/*
        ⚠️ MÊME EN-TÊTE que les deux autres destinations de la colonne (Discussions, Actus) :
        même taille, même graisse, même bleu, même hauteur. Ce panneau avait gardé le titre
        discret d'un sous-écran (`text-lg`, gris, `py-3`) alors qu'il est devenu une
        destination de plein droit en rejoignant la barre de navigation — la barre les annonce
        comme trois vues de même rang, l'en-tête les contredisait.

        ⚠️ Le filet du bas ne subsiste que pour le mode RECOUVREMENT (`onClose`), où l'en-tête
        flotte au-dessus de la liste et a besoin d'être détaché d'elle. Dans la colonne, aucune
        des deux autres vues n'en a.
      */}
      <header
        className={`flex items-center gap-3 px-4 py-4 ${
          onClose ? 'border-b border-slate-200 dark:border-zinc-800' : ''
        }`}
      >
        {onClose && (
          <button
            onClick={onClose}
            aria-label={tr('list.back_to_chats')}
            className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <IconBack size={20} />
          </button>
        )}
        <h1 className="text-2xl font-bold text-[#1E40AF] dark:text-blue-400">{tr('friends.title')}</h1>
      </header>

      {/*
        ⚠️ `overflow-x-auto` + `shrink-0` sur les pilules : à quatre onglets, la rangée ne tient
        plus dans la colonne. Sans cela, le texte se coupe DANS la pilule (« Mes / amis » sur
        deux lignes) — un bouton de cette forme ne doit jamais être coupé. Il défile plutôt que
        de se déformer, et la largeur du panneau ou la langue n'y changent rien.
        ⚠️ `scrollbar-none` : une barre de défilement sous quatre boutons serait plus visible
        que le débordement qu'elle signale.
      */}
      <div className="flex gap-2 overflow-x-auto px-4 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {(['friends', 'received', 'sent', 'suggestions'] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
              tab === t
                ? 'bg-[#1E40AF] text-white'
                : 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300'
            }`}
          >
            {tr(TAB_KEY[t])}
            {/* Pastille sur « Reçues » : c'est le seul onglet qui appelle une action. */}
            {t === 'received' && received.length > 0 && (
              <span
                className={`rounded-full px-1.5 text-[10px] font-bold ${
                  tab === t ? 'bg-white/25 text-white' : 'bg-red-500 text-white'
                }`}
              >
                {received.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === 'friends' && (
        <div className="px-4 pb-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr('search.placeholder')}
            className="w-full rounded-xl bg-slate-100 px-4 py-2 text-sm outline-none dark:bg-zinc-800 dark:text-zinc-100"
          />
        </div>
      )}

      {error && <p className="px-4 pb-1 text-sm text-red-500">{error}</p>}

      <div className="flex-1 overflow-y-auto">
        {loading ? (
          empty(tr('common.loading'))
        ) : tab === 'friends' ? (
          visibleFriends.length === 0 ? (
            empty(query ? tr('common.no_results') : tr('friends.none'))
          ) : (
            <ul>
              {visibleFriends.map((f) =>
                row(f, [
                  { label: tr('friends.message'), onClick: () => openChat(f.id), kind: 'primary' },
                  {
                    label: tr('friends.remove'),
                    kind: 'danger',
                    onClick: () => {
                      if (!window.confirm(tr('friends.remove_confirm', { name: f.name }))) return;
                      run(`remove:${f.id}`, () => removeFriend(f.id));
                    },
                  },
                ]),
              )}
            </ul>
          )
        ) : tab === 'received' ? (
          received.length === 0 ? (
            empty(tr('friends.none_received'))
          ) : (
            <ul>
              {received.map((r) =>
                row(
                  r.user,
                  [
                    {
                      label: tr('friends.accept'),
                      kind: 'primary',
                      onClick: () =>
                        run(`accept:${r.requestId}`, () => acceptFriendRequest(r.requestId)),
                    },
                    {
                      label: tr('friends.refuse'),
                      kind: 'danger',
                      onClick: () =>
                        run(`refuse:${r.requestId}`, () => refuseFriendRequest(r.requestId)),
                    },
                  ],
                  new Date(r.createdAt).toLocaleDateString(i18n.language),
                ),
              )}
            </ul>
          )
        ) : tab === 'suggestions' ? (
          suggestions.length === 0 ? (
            empty(tr('friends.no_suggestions'))
          ) : (
            <ul>
              {suggestions.map((sug) =>
                row(
                  sug,
                  [
                    {
                      label: tr('friends.add'),
                      kind: 'primary',
                      // ⚠️ `run` RECHARGE tout après l'action : la personne quitte les
                      // suggestions et rejoint les demandes envoyées. Retirer la ligne à la
                      // main laisserait les deux listes à tenir d'un côté et le serveur de
                      // l'autre.
                      onClick: () => run(`add:${sug.id}`, () => sendFriendRequest(sug.id)),
                    },
                  ],
                  // Le nombre d'amis en commun est la raison d'être de la suggestion : sans
                  // lui, la liste ressemble à des inconnus tirés au hasard.
                  sug.mutualFriendsCount > 0
                    ? tr('friends.mutual_n', { count: sug.mutualFriendsCount })
                    : undefined,
                ),
              )}
            </ul>
          )
        ) : sent.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm text-slate-400">{tr('friends.none_sent')}</p>
            <p className="mt-1 text-sm text-slate-400">
              {tr('friends.none_sent_hint')}
            </p>
            {findPeopleButton('primary')}
          </div>
        ) : (
          <ul>
            {sent.map((r) =>
              row(
                r.user,
                [
                  {
                    label: tr('friends.cancel_request'),
                    onClick: () =>
                      run(`cancel:${r.requestId}`, () => cancelFriendRequest(r.requestId)),
                  },
                ],
                tr('friends.sent_on', { date: new Date(r.createdAt).toLocaleDateString(i18n.language) }),
              ),
            )}
            {/* ⚠️ Toujours proposé, pas seulement sur liste vide : sinon envoyer une première
                demande ferait disparaître le seul chemin pour en envoyer une seconde. */}
            {findPeopleButton('discret')}
          </ul>
        )}
      </div>
    </div>
  );
}
