'use client';

import { useParams, useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import {
  anchorFromEvent,
  FloatingMenu,
  MenuItem,
  openOnRightClick,
  type MenuAnchor,
} from '@/components/FloatingMenu';
import {
  IconArchive,
  IconBack,
  IconChat,
  IconBell,
  IconBellOff,
  IconDocument,
  IconLocation,
  IconMic,
  IconMore,
  IconPhone,
  IconPhoto,
  IconPin,
  IconPlus,
  IconEraser,
  IconOffline,
  IconOnline,
  IconTrash,
  IconStar,
  IconVideo,
} from '@/components/icons';
import { NewChatDialog } from '@/components/NewChatDialog';
import { SearchResults } from '@/components/SearchResults';
import { NavRail, type Vue } from '@/components/NavRail';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { StoriesPage } from '@/components/StoriesPage';
import { AnimatePresence, motion } from 'framer-motion';
import { isMissedCall, type CallInfo } from '@/lib/calls';
import { damped, soft } from '@/lib/motion';
import { notify, notificationState, registerNotificationWorker } from '@/lib/webNotifications';
import { FriendsPanel } from '@/components/FriendsPanel';
import { MessageRequestsPanel } from '@/components/MessageRequestsPanel';
import { fetchFriendRequests } from '@/lib/friends';
import { ProfilePanel } from '@/components/ProfilePanel';
import { UserProfileDialog } from '@/components/UserProfileDialog';
import { setSessionExpiredHandler } from '@/lib/api';
import { hasSession } from '@/lib/auth';
import {
  archiveConversation,
  clearConversation,
  onConversationCleared,
  deleteConversation,
  conversationName,
  conversationPhoto,
  favoriteConversation,
  fetchConversations,
  fetchFriends,
  fetchMessageRequests,
  formatListDate,
  isMuted,
  markUnread,
  messagePreview,
  muteConversation,
  muteOptions,
  pinConversation,
  sortConversations,
  startDirectConversation,
  type Conversation,
  type Friend,
  type LastMessage,
  type MessageAlert,
  type PreviewKind,
} from '@/lib/conversations';
import { fetchMe, searchAllMessages, type Me, type MessageHit } from '@/lib/messages';
import { connectSocket, retrySocket } from '@/lib/socket';
import { subscribeConnection } from '@/lib/connection';
import { playReceived } from '@/lib/sounds';
import { setPanelCollapsed, usePanelCollapsed } from '@/lib/panel';
import { getUserId } from '@/lib/storage';
import { showToast } from '@/lib/toasts';

type Filter = 'all' | 'unread' | 'favorites' | 'groups' | 'archived';

/**
 * Icône d'aperçu selon le type de pièce jointe.
 *
 * ⚠️ Un GIF prend l'icône « photo » : lucide n'a pas de dessin dédié, et le mot « GIF »
 * accolé suffit à lever l'ambiguïté. Mieux vaut ça qu'une icône approchante qui dirait faux.
 */
const PREVIEW_ICON: Record<Exclude<PreviewKind, null>, typeof IconPhoto> = {
  photo: IconPhoto,
  gif: IconPhoto,
  video: IconVideo,
  audio: IconMic,
  document: IconDocument,
  location: IconLocation,
  call: IconPhone,
};



/** ⚠️ Clés i18n et non libellés : traduits à l'affichage. */
/**
 * Durée d'affichage de la confirmation « connexion rétablie ». Même valeur que sur mobile :
 * les deux clients doivent battre la même mesure.
 */
const BACK_ONLINE_MS = 3000;

const FILTERS: { key: Filter; labelKey: string }[] = [
  { key: 'all', labelKey: 'filters.all' },
  { key: 'unread', labelKey: 'filters.unread' },
  { key: 'favorites', labelKey: 'filters.favorites' },
  { key: 'groups', labelKey: 'filters.groups' },
];

/**
 * Colonne de gauche, PERSISTANTE.
 *
 * ⚠️ Montée par `app/chat/layout.tsx` et non par une page : Next.js conserve les layouts
 * entre les navigations, donc changer de conversation ne la démonte pas. Elle garde ainsi
 * son défilement, ses filtres, sa recherche — et surtout son écouteur socket, qui serait
 * sinon détaché et rattaché à chaque clic.
 */
export function ConversationList({ initialCollapsed }: { initialCollapsed: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  // Conversation ouverte, pour la marquer comme active. `useParams` est vide sur /chat.
  const params = useParams<{ id?: string }>();
  const activeId = params?.id;

  const [meId] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : getUserId(),
  );
  const [conversations, setConversations] = useState<Conversation[]>([]);
  /**
   * Bandeau de connexion : `offline` (rouge) → `back` (vert, bref) → rien. Porté au web
   * depuis le mobile le 13/09 — il n'existait RIEN ici : ni bandeau, ni rechargement à la
   * reconnexion. Une coupure de dix secondes suffisait donc à ce que les messages arrivés
   * pendant restent invisibles jusqu'à un rechargement de page, sans que rien ne le signale.
   */
  const [banner, setBanner] = useState<'offline' | 'back' | null>(null);
  /** Dit s'il y a eu coupure, donc s'il y a lieu d'afficher la confirmation verte. */
  // Appels déjà comptés comme manqués : un même appel ne monte la pastille qu'une fois.
  const countedCalls = useRef<Set<string>>(new Set());
  const wasOfflineRef = useRef(false);
  const backTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Miroir de la liste, lu par l'écouteur socket.
   *
   * ⚠️ Indispensable pour décider d'une notification SANS le faire dans la fonction de mise
   * à jour d'état. React 19 en mode strict exécute ces fonctions DEUX FOIS pour débusquer
   * les effets de bord : la notification partait en double, constaté au test. Une fonction
   * de mise à jour doit être pure — c'est le contrat, pas une précaution.
   */
  const convRef = useRef<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  /**
   * Résultats venant du SERVEUR : messages et contacts.
   *
   * ⚠️ Séparés des conversations, filtrées localement : leurs noms sont déjà en mémoire,
   * alors que le CONTENU des messages ne l'est pas — le navigateur n'a que la dernière page
   * de chaque fil, et l'on cherche justement ce qu'on ne voit plus.
   */
  /**
   * ⚠️ Les résultats portent LE TERME qui les a produits. Sans lui, deux défauts : il faudrait
   * les vider dans un effet (`setState` synchrone, interdit par React 19), et en changeant de
   * mot on verrait un instant les résultats du précédent sous le nouveau — un démenti visible
   * à chaque frappe.
   */
  const [results, setResults] = useState<{ term: string; hits: MessageHit[]; contacts: Friend[] }>(
    { term: '', hits: [], contacts: [] },
  );
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  /**
   * Vue affichée dans la colonne.
   *
   * ⚠️ Remplace `friendsOpen` : les amis étaient un panneau qui RECOUVRAIT la liste, avec sa
   * propre croix de fermeture. Devenus une destination de même rang que les conversations, ils
   * n'ont plus à se refermer — on en sort en allant ailleurs.
   */
  const [vue, setVue] = useState<Vue>('chats');
  /**
   * Sens du glissement, déduit de l'ORDRE des destinations dans la barre.
   *
   * ⚠️ Calculé DANS LE GESTIONNAIRE de clic, qui connaît l'ancienne et la nouvelle vue, et
   * non au rendu depuis une ref : lire une ref pendant le rendu est interdit, et la mémoriser
   * dans un état séparé ferait diverger les deux au premier rendu concurrent.
   *
   * ⚠️ Une transition qui va toujours du même côté ne dit rien ; en suivant le sens du
   * déplacement dans la barre, elle confirme le geste qu'on vient de faire.
   */
  const [sens, setSens] = useState(1);
  /**
   * Panneau replié — demande du client : la conversation prend toute la largeur, la barre de
   * navigation reste visible.
   *
   * ⚠️ `initialCollapsed` vient du SERVEUR, qui a lu le cookie : c'est la valeur avec laquelle
   * le HTML a été rendu. La déduire ici la trouverait trop tard, et la page se replierait sous
   * les yeux à l'hydratation.
   */
  const replie = usePanelCollapsed(initialCollapsed);
  /**
   * ⚠️ Replier ne doit jamais rendre une commande inatteignable. Deux chemins déplient donc
   * d'office : choisir une destination dans la barre (sans quoi le clic n'aurait AUCUN effet
   * visible, la colonne étant fermée), et ouvrir son profil — ce panneau se pose en
   * `absolute inset-0` sur la colonne, et serait écrasé dans les 64 px de la barre.
   */
  const deplier = useCallback(() => setPanelCollapsed(false), []);
  const changerVue = useCallback(
    (v: Vue) => {
      const ordre: Vue[] = ['chats', 'friends', 'stories'];
      /**
       * ⚠️ Les deux `setState` sont posés CÔTE À CÔTE. Glisser `setSens` DANS la fonction de
       * mise à jour de `setVue` — pour y lire la vue courante — en ferait un effet de bord
       * dans une fonction censée être pure, que React 19 en mode strict exécute deux fois.
       * C'est exactement ce qui faisait partir les notifications en double.
       */
      setSens(ordre.indexOf(v) >= ordre.indexOf(vue) ? 1 : -1);
      setVue(v);
      deplier();
    },
    [vue, deplier],
  );
  /** Onglet sur lequel ouvrir le dialogue « + » — « Par numéro » quand on vient des Amis. */
  const [newChatMode, setNewChatMode] = useState<'direct' | 'phone'>('direct');
  /**
   * Demandes d'ami reçues, pour la pastille de l'en-tête.
   *
   * ⚠️ Alimentée par le panneau lui-même quand il charge : sans compteur visible, une demande
   * reçue n'aurait aucune chance d'être remarquée — c'était tout le problème que ce panneau
   * vient résoudre.
   */
  const [friendRequests, setFriendRequests] = useState(0);
  const [requestsOpen, setRequestsOpen] = useState(false);
  /**
   * Demandes de messages en attente.
   *
   * ⚠️ Chargées par la LISTE : ces conversations ne déclenchent aucune notification push
   * (choix serveur), la bannière est donc le seul signal qu'un inconnu a écrit.
   */
  const [messageRequests, setMessageRequests] = useState(0);
  /**
   * Profil ouvert en fenêtre.
   *
   * ⚠️ Porté par la LISTE et non par chaque appelant : elle est le seul parent commun à la
   * recherche par numéro, au panneau Amis et au panneau de détails. Le dupliquer ferait
   * cohabiter plusieurs fenêtres, dont une seule serait au premier plan.
   */
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  /**
   * Mon profil, chargé ICI et passé au panneau.
   *
   * ⚠️ Une seule requête pour les deux : la vignette du pied de colonne et l'écran « Vous »
   * montrent la même chose. Laisser chacun la faire en produirait deux, dont une à chaque
   * ouverture du panneau.
   */
  const [me, setMe] = useState<Me | null>(null);
  /** Conversation dont le menu d'actions est ouvert. */
  /** Conversation dont le menu est ouvert, et où le poser (voir `FloatingMenu`). */
  /**
   * ⚠️ `at` peut être `null` alors que la conversation reste désignée : c'est ce qui permet au
   * menu de JOUER SA SORTIE. Le remettre entièrement à `null` démontait le composant, et
   * l'animation de fermeture n'avait pas lieu d'être — elle disparaissait avec lui.
   */
  const [menuFor, setMenuFor] = useState<{ id: string; at: MenuAnchor | null } | null>(null);
  /** Conversation pour laquelle on choisit une durée de sourdine. */
  const [muteFor, setMuteFor] = useState<string | null>(null);
  /** Conversation dont on demande l'effacement ou la suppression (confirmation ouverte). */
  const [clearFor, setClearFor] = useState<string | null>(null);
  const [deleteFor, setDeleteFor] = useState<string | null>(null);

  /** Coupure constatée : bandeau rouge, et la confirmation en attente est annulée. */
  const showOffline = useCallback(() => {
    if (backTimerRef.current) {
      clearTimeout(backTimerRef.current);
      backTimerRef.current = null;
    }
    wasOfflineRef.current = true;
    setBanner('offline');
  }, []);

  /**
   * Coupure constatée par le SOCKET (`lib/connection`), par opposition à un échec de requête.
   *
   * ⚠️ On lit un verdict, on ne l'établit pas : `lib/socket` a déjà écarté les refus de
   * handshake qui ne font qu'annoncer un renouvellement de jeton — le cas ordinaire sur un
   * onglet resté ouvert, et la cause du faux bandeau rouge du 15/09.
   *
   * ⚠️ Le retour à `false` ne fait rien ici : c'est `onConnect` qui recharge, et le succès du
   * chargement qui bascule le bandeau au vert puis l'efface. Effacer le bandeau dès la
   * reconnexion le ferait disparaître avant que la liste soit à jour, donc annoncer une
   * fraîcheur qui n'existe pas encore.
   */
  useEffect(
    () =>
      subscribeConnection((offline) => {
        if (offline) showOffline();
      }),
    [showOffline],
  );

  // ⚠️ Minuteur annulé au démontage : un minuteur qui survit à son écran rappelle du code
  // appartenant à un composant qui n'existe plus (mésaventure du 12/09 côté mobile).
  useEffect(
    () => () => {
      if (backTimerRef.current) clearTimeout(backTimerRef.current);
      backTimerRef.current = null;
    },
    [],
  );

  const load = useCallback(() => {
    void (async () => {
      try {
        setConversations(sortConversations(await fetchConversations()));
        /**
         * ⚠️ La confirmation verte n'est montrée QUE si l'on revenait d'une coupure : sinon
         * elle clignoterait à chaque chargement réussi, pour annoncer une bonne nouvelle que
         * personne n'attendait.
         */
        if (wasOfflineRef.current) {
          wasOfflineRef.current = false;
          setBanner('back');
          if (backTimerRef.current) clearTimeout(backTimerRef.current);
          backTimerRef.current = setTimeout(() => {
            backTimerRef.current = null;
            setBanner(null);
          }, BACK_ONLINE_MS);
        } else {
          setBanner(null);
        }
      } catch {
        // Panne réseau : on laisse la liste telle quelle plutôt que de la vider — hors ligne,
        // une liste d'il y a cinq minutes vaut mieux qu'une colonne vide. Le bandeau dit ce
        // qu'il en est.
        showOffline();
      } finally {
        setLoading(false);
      }
    })();
  }, [showOffline]);

  // Discussion effacée, d'ici ou depuis le fil ouvert : son aperçu ne doit pas rester affiché.
  useEffect(() => onConversationCleared(null, load), [load]);

  useEffect(() => {
    setSessionExpiredHandler(() => router.replace('/login'));
    if (!hasSession()) {
      router.replace('/login');
      return;
    }
    load();
    // Profil affiché en pied de colonne. Un échec n'empêche rien : la vignette reste en
    // squelette et la messagerie fonctionne.
    void fetchMe().then(setMe).catch(() => {});
    /**
     * Pastille des demandes d'ami, chargée ICI et non par le panneau.
     *
     * ⚠️ Sinon elle n'apparaîtrait qu'APRÈS avoir ouvert le panneau — or c'est elle qui doit
     * donner envie de l'ouvrir. Le panneau la met ensuite à jour après chaque accept/refus.
     */
    void fetchFriendRequests()
      .then(([received]) => setFriendRequests(received.length))
      .catch(() => {});
    void fetchMessageRequests()
      .then((list) => setMessageRequests(list.length))
      .catch(() => {});

    const socket = connectSocket();

    const onUpdate = ({
      conversationId,
      message,
      alert,
    }: {
      conversationId: string;
      message: LastMessage;
      alert?: MessageAlert;
    }) => {
      /**
       * ALERTE — décidée AVANT la mise à jour d'état, sur le miroir.
       *
       * ⚠️ C'est le SERVEUR qui dit s'il y a matière à prévenir (champ `alert`) : lui seul
       * connaît la sourdine de chaque membre, l'état d'une demande de message et le premier
       * média d'un album — sans quoi dix photos donneraient dix alertes. Il compose aussi le
       * titre et le corps, pour que le navigateur, le bandeau et le téléphone disent la même
       * chose du même message.
       *
       * ⚠️ Les deux canaux sont EXCLUSIFS, selon que l'onglet est au premier plan ou non :
       * - onglet caché → notification du navigateur. C'est la seule alerte possible : le
       *   socket de cet onglet fait passer la personne « en ligne », et sans elle ouvrir le
       *   client web rendait silencieux ;
       * - onglet visible → bandeau dans la page, sauf si la conversation est déjà ouverte,
       *   où le message arrive sous les yeux.
       * Afficher les deux ferait dire deux fois la même chose au même moment.
       */
      if (alert) {
        /**
         * ⚠️ Le son est joué dans les DEUX cas, et avant le choix du canal : le client
         * signalait qu'aucune notification web ne s'entendait. Onglet caché, la notification
         * du navigateur peut sonner ou non selon le système — la nôtre, elle, est certaine.
         * Conversation déjà ouverte, seul le bandeau n'a pas lieu d'être ; le son, si.
         */
        playReceived();
        const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        if (hidden) {
          void notify({
            title: alert.title,
            body: alert.body,
            icon: alert.photoUrl,
            conversationId,
          });
        } else if (conversationId !== activeId) {
          showToast({
            key: conversationId,
            title: alert.title,
            body: alert.body,
            photoUrl: alert.photoUrl,
            isGroup: alert.isGroup,
            href: `/chat/${conversationId}`,
          });
        }
      }

      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.id === conversationId);
        if (idx === -1) {
          load();
          return prev;
        }
        const fromMe = message.senderId === getUserId();
        // ⚠️ La conversation OUVERTE ne compte pas de non-lus : elle est sous les yeux, et
        // le fil la marque lue à chaque message reçu. Sans cette garde, la pastille
        // clignoterait pendant qu'on lit.
        const isOpen = conversationId === activeId;
        /**
         * Une bulle d'appel ne compte que MANQUÉE (règle du serveur). Elle arrive ici dès la
         * sonnerie, donc jamais manquée à cet instant : `onCallUpdate` la comptera si elle le
         * devient.
         */
        const countable =
          message.type !== 'call' || (!!message.call && isMissedCall(message.call, getUserId()));
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          messages: [message],
          lastMessageAt: message.createdAt,
          unreadCount:
            fromMe || isOpen || !countable ? next[idx].unreadCount : next[idx].unreadCount + 1,
        };
        return sortConversations(next);
      });
    };

    /**
     * ⚠️ La pastille doit bouger EN DIRECT. Sans cet écouteur, une demande reçue pendant que
     * l'onglet est ouvert n'apparaissait qu'au rechargement — et personne ne recharge une
     * messagerie. Le mobile écoute déjà cet événement dans `app/_layout.tsx`.
     *
     * ⚠️ Incrémenté sans aller-retour, comme sur mobile : l'événement dit qu'une demande
     * vient d'arriver, la recompter au serveur n'apprendrait rien de plus.
     */
    const onFriendRequest = () => setFriendRequests((n) => n + 1);

    /**
     * Un appel a changé d'état : l'aperçu suit, et la pastille monte s'il vient de devenir
     * MANQUÉ pour moi — une seule fois par appel (`countedCalls`), l'événement pouvant
     * arriver plusieurs fois (reconnexion, deux appareils qui raccrochent ensemble).
     */
    const onCallUpdate = (d: { conversationId: string; messageId: string; call: CallInfo }) => {
      const newlyMissed =
        isMissedCall(d.call, getUserId()) &&
        d.conversationId !== activeId &&
        !countedCalls.current.has(d.call.id);
      if (newlyMissed) countedCalls.current.add(d.call.id);
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== d.conversationId) return c;
          const last = c.messages[0];
          return {
            ...c,
            messages: last?.id === d.messageId ? [{ ...last, call: d.call }] : c.messages,
            unreadCount: newlyMissed ? c.unreadCount + 1 : c.unreadCount,
          };
        }),
      );
    };

    /**
     * ⚠️ Réenregistré au montage quand la permission est déjà accordée : l'enregistrement
     * d'un service worker ne survit pas forcément d'une session à l'autre, et sans lui
     * `showNotification` n'a personne à qui parler — les notifications seraient silencieuses
     * sans le moindre message d'erreur.
     */
    if (notificationState() === 'granted') void registerNotificationWorker();

    /**
     * ⚠️ PLUS D'ÉCOUTE DIRECTE de `disconnect` / `connect_error` ici.
     *
     * Ce composant en tirait lui-même ses conclusions, et se trompait : un `connect_error` sur
     * jeton expiré — le cas ORDINAIRE, le jeton d'accès ne vivant que quinze minutes et un
     * onglet restant ouvert bien plus longtemps — était compté comme une coupure, alors que
     * `lib/socket` le renouvelle et se reconnecte dans la foulée. D'où le bandeau rouge que le
     * client voyait à l'ouverture, disparaissant seul une dizaine de secondes plus tard (15/09).
     *
     * La distinction demande de savoir si un renouvellement a été tenté et s'il a abouti : seul
     * `lib/socket` le sait. Il publie désormais son verdict dans `lib/connection`, auquel on
     * s'abonne plus bas. Les échecs de requête HTTP, eux, restent traités ici — c'est ce
     * composant qui les provoque, et lui seul sait ce qu'il demandait.
     */

    /**
     * RECONNEXION → on rattrape, en UNE requête.
     *
     * ⚠️ Ce n'est pas du polling : le client socket retente de lui-même (avec un délai qui
     * s'allonge), on se contente d'écouter son succès. Le rattrapage est nécessaire car les
     * `conversation_updated` émis pendant l'absence sont perdus — c'est précisément le
     * « je dois rafraîchir pour voir les nouveaux messages » signalé par le client.
     *
     * ⚠️ Pas de garde « ne pas recharger si on vient de le faire » : un délai arbitraire
     * ferait sauter un rattrapage légitime et laisserait un trou dans la liste, cette fois
     * sans bandeau pour le dire.
     */
    const onConnect = () => load();

    socket.on('friend_request_received', onFriendRequest);
    socket.on('conversation_updated', onUpdate);
    socket.on('call_message_updated', onCallUpdate);
    socket.on('added_to_group', load);
    socket.on('removed_from_group', load);
    socket.on('connect', onConnect);

    return () => {
      socket.off('friend_request_received', onFriendRequest);
      socket.off('conversation_updated', onUpdate);
      socket.off('call_message_updated', onCallUpdate);
      socket.off('added_to_group', load);
      socket.off('removed_from_group', load);
      socket.off('connect', onConnect);
    };
  }, [router, load, activeId, meId]);

  // Même règle que le rendu : la conversation ouverte ne compte pas, sinon l'en-tête
  // annoncerait des non-lus que la liste affiche à zéro.
  /**
   * ⚠️ Les ARCHIVÉES sont exclues du total, comme sur mobile (décision du 5 août) : sans
   * cela le titre d'onglet et la pastille annonceraient un nombre que rien ne fait
   * redescendre dans la liste visible. Leur compte reste visible sur l'entrée « Archivées ».
   *
   * La conversation ouverte l'est aussi : elle est sous les yeux et le fil la marque lue.
   */
  const unreadTotal = conversations.reduce(
    (n, c) => n + (c.id === activeId || c.archivedAt ? 0 : c.unreadCount || 0),
    0,
  );

  /**
   * Titre de l'onglet : « (3) Nexa » quand des messages attendent.
   *
   * ⚠️ Posé ici et non dans le fil : cette liste est montée en permanence (elle vit dans le
   * layout), donc le compte reste juste quel que soit l'écran ouvert. Dans une page, il
   * disparaîtrait à chaque navigation.
   */
  useEffect(() => {
    document.title = unreadTotal > 0 ? `(${unreadTotal}) Nexa` : 'Nexa';
  }, [unreadTotal]);

  /**
   * Applique un changement localement puis appelle le serveur.
   *
   * ⚠️ Optimiste : la liste doit réagir au clic, pas après un aller-retour. En cas d'échec on
   * RECHARGE plutôt que d'annuler à la main — le serveur fait foi, et deviner l'état
   * antérieur d'un tri qui a peut-être bougé serait fragile.
   */
  const apply = useCallback(
    (convId: string, patch: Partial<Conversation>, call: () => Promise<unknown>) => {
      setMenuFor(null);
      setConversations((prev) =>
        sortConversations(prev.map((c) => (c.id === convId ? { ...c, ...patch } : c))),
      );
      void call().catch(() => load());
    },
    [load],
  );

  /**
   * Le compte n'a-t-il vraiment AUCUNE conversation ?
   *
   * ⚠️ À ne pas confondre avec « la liste affichée est vide » : un filtre sans résultat, une
   * recherche infructueuse ou des archives vides laissent une liste vide sur un compte bien
   * fourni.
   */
  const hasNoConversations = conversations.length === 0;

  /**
   * Pourquoi la liste est vide.
   *
   * ⚠️ « Aucune conversation » sur un filtre sans resultat est faux et inquietant : la
   * personne en a, elles sont juste ailleurs. Le message doit nommer la cause pour que le
   * reflexe soit de changer de filtre, pas de croire a une perte de donnees.
   */
  const emptyMessage = query
    ? t('common.no_results')
    : hasNoConversations
      ? t('chat.no_conversations')
      : filter === 'archived'
        ? t('list.empty_archived')
        : filter === 'unread'
          ? t('list.empty_unread')
          : filter === 'favorites'
            ? t('list.empty_favorites')
            : filter === 'groups'
              ? t('list.empty_groups')
              : t('chat.no_conversations');

  /**
   * Seuil de la recherche SERVEUR. En dessous, seul le filtrage local des conversations
   * s'applique — c'est aussi le minimum qu'impose le serveur.
   */
  const searchTerm = query.trim();
  const isSearching = searchTerm.length >= 2;

  /**
   * Interroge le serveur pour les messages et les contacts.
   *
   * ⚠️ Débouncé à 300 ms et protégé contre les réponses hors délai : en tapant vite, une
   * requête lancée plus tôt peut répondre APRÈS une plus récente et réafficher les résultats
   * d'un mot déjà effacé. Même mécanique que `useUserSearch` sur mobile.
   */
  useEffect(() => {
    if (!isSearching) return;
    let annule = false;
    const timer = setTimeout(() => {
      void Promise.allSettled([searchAllMessages(searchTerm), fetchFriends(searchTerm)]).then(
        ([messages, amis]) => {
          if (annule) return;
          /**
           * ⚠️ Un échec ne fait pas échouer l'autre (`allSettled`) : si la recherche de
           * contacts tombe, les messages trouvés doivent quand même s'afficher.
           */
          setResults({
            term: searchTerm,
            hits: messages.status === 'fulfilled' ? messages.value : [],
            contacts: amis.status === 'fulfilled' ? amis.value : [],
          });
        },
      );
    }, 300);
    return () => {
      annule = true;
      clearTimeout(timer);
    };
  }, [searchTerm, isSearching]);

  /**
   * Conversations dont le NOM correspond, quel que soit le filtre actif.
   *
   * ⚠️ Volontairement affranchi des filtres : chercher « Marie » depuis « Non lues » sans
   * rien trouver alors que la conversation existe serait incompréhensible. Pendant une
   * recherche, les pastilles de filtre sont d'ailleurs masquées — la recherche EST le filtre.
   */
  /** Les résultats affichés sont-ils bien ceux du terme courant ? Sinon, on cherche encore. */
  const fresh = results.term === searchTerm;

  const convHits = useMemo(() => {
    if (!isSearching) return [];
    const q = searchTerm.toLowerCase();
    return conversations
      .filter((c) => !c.archivedAt && conversationName(c, meId).toLowerCase().includes(q))
      .slice(0, 8);
  }, [conversations, isSearching, searchTerm, meId]);

  // Écriture de ref dans un effet : autorisée, contrairement à une écriture au rendu.
  useEffect(() => {
    convRef.current = conversations;
  }, [conversations]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations
      // ⚠️ Les archivées sont EXCLUES des autres vues et n'apparaissent que dans la leur :
      // c'est tout l'objet de l'archivage.
      .filter((c) => (filter === 'archived' ? !!c.archivedAt : !c.archivedAt))
      /**
       * ⚠️ La conversation OUVERTE n'affiche jamais de non-lus : elle est sous les yeux et
       * le fil la marque lue à chaque message.
       *
       * Dérivé au RENDU plutôt que corrigé par un effet : React 19 interdit un `setState`
       * synchrone dans un effet (rendu en cascade), et surtout une valeur qu'on peut
       * calculer ne devrait pas être un état à entretenir.
       */
      .map((c) =>
        c.id === activeId && (c.unreadCount > 0 || c.manualUnread)
          ? { ...c, unreadCount: 0, manualUnread: false }
          : c,
      )
      .filter((c) => {
        if (filter === 'archived') return true;
        if (filter === 'unread') return c.unreadCount > 0 || c.manualUnread;
        if (filter === 'favorites') return !!c.favoritedAt;
        if (filter === 'groups') return c.type === 'group';
        return true;
      })
      .filter((c) => !q || conversationName(c, meId).toLowerCase().includes(q));
  }, [conversations, filter, query, meId, activeId]);



  return (
    /*
      ⚠️ `md:w-auto` : la largeur est désormais portée par la COLONNE de contenu, qui seule
      se replie. Un `md:w-[444px]` ici l'aurait figée et le repli n'aurait rien fait -- 444 =
      64 (la barre) + 380 (la colonne), la disposition ouverte est inchangée.

      ⚠️ PAS d'`overflow-hidden` ici : les infobulles de la barre débordent volontairement sur
      la colonne, et panneau replié elles sortent de l'aside. Les couper les rendrait
      illisibles exactement là où elles servent le plus -- une barre d'icônes sans libellé.
    */
    <aside className="relative flex w-full shrink-0 flex-row border-r border-slate-200 bg-white md:w-auto dark:border-zinc-800 dark:bg-zinc-900">
      <NavRail
        vue={vue}
        onChange={changerVue}
        /* Les pastilles vivent sur la barre : c'est le seul endroit visible depuis n'importe
           quelle vue. */
        badges={{ chats: unreadTotal, friends: friendRequests }}
        me={me}
        onOpenProfile={() => {
          deplier();
          setProfileOpen(true);
        }}
        collapsed={replie}
        onToggleCollapsed={() => setPanelCollapsed(!replie)}
      />

      {/* ⚠️ La colonne de contenu est en `min-w-0` : sans elle, un nom de conversation long
          élargirait le conteneur flex au lieu d'être tronqué, et pousserait la barre hors de
          l'écran. */}
      {/*
        LARGEUR PAR VARIABLE CSS, et transition CSS plutôt que framer-motion.

        ⚠️ Une largeur en style inline s'appliquerait à TOUTES les tailles d'écran et écraserait
        le `w-full` de la disposition étroite : sous 768 px la liste occupe seul l'écran, et
        elle s'y serait retrouvée à zéro pixel pour peu qu'on ait replié depuis un ordinateur.
        En passant par une variable, c'est `md:` qui décide si elle s'applique -- Tailwind garde
        la main sur le point de rupture.

        ⚠️ La colonne garde une largeur FIXE (380 px) pendant qu'elle se referme, et c'est
        `overflow-hidden` qui la rogne. Animer sa largeur réelle relaierait le texte et les
        avatars à chaque image, pour une colonne entière -- ici rien ne se recalcule, la boîte
        se ferme sur un contenu immobile.
      */}
      <div
        style={{ ['--panel-w' as string]: replie ? '0px' : '380px' }}
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden transition-[width] duration-300 ease-out md:w-[var(--panel-w)] md:flex-none"
      >
      {/*
        ⚠️ `mode="wait"` : la vue sortante s'en va AVANT que l'entrante n'arrive. En
        simultané, les deux se superposeraient dans une colonne étroite et l'on verrait deux
        listes se traverser — illisible.

        ⚠️ La `key` porte la vue : sans elle, `AnimatePresence` ne verrait qu'un seul enfant
        qui change de contenu, et n'aurait rien à faire entrer ni sortir.
      */}
      <AnimatePresence mode="wait" initial={false} custom={sens}>
      <motion.div
        key={vue}
        custom={sens}
        variants={{
          hidden: (d: number) => ({ opacity: 0, x: d * 28 }),
          show: { opacity: 1, x: 0, transition: damped },
          exit: (d: number) => ({ opacity: 0, x: d * -28, transition: { duration: 0.13 } }),
        }}
        initial="hidden"
        animate="show"
        exit="exit"
        className="flex min-h-0 flex-1 flex-col"
      >
      {vue === 'stories' ? (
        <StoriesPage me={me} />
      ) : vue === 'friends' ? (
        <FriendsPanel
          onOpenProfile={setProfileUserId}
          onOpenConversation={(convId) => {
            load();
            router.push(`/chat/${convId}`);
          }}
          onFindPeople={() => {
            setNewChatMode('phone');
            setNewChatOpen(true);
          }}
          onCountChange={setFriendRequests}
        />
      ) : (
      <>
      <header className="flex items-center justify-between px-4 py-4">
        <h1 className="text-2xl font-bold text-[#1E40AF] dark:text-blue-400">
          {t('list.title')}
          {unreadTotal > 0 && (
            <span className="ml-2 align-middle rounded-full bg-[#1E40AF] px-2 py-0.5 text-xs text-white">
              {unreadTotal}
            </span>
          )}
        </h1>
        <div className="flex items-center gap-1">
          {/* ⚠️ Le bouton « Amis » a quitté l'en-tête : sa destination vit désormais dans la
              barre de navigation, avec sa pastille. Le garder ici aurait laissé deux chemins
              vers le même endroit, dont un seul indiquerait où l'on se trouve. */}
          <button
            onClick={() => {
              setNewChatMode('direct');
              setNewChatOpen(true);
            }}
            title={t('fab.new_chat')}
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#1E40AF] hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <IconPlus size={20} />
          </button>

        </div>
      </header>

      {/* ⚠️ Sous l'en-tête et HORS des bannières conditionnées au filtre « Toutes » : l'état
          de la connexion doit se voir quel que soit l'endroit où l'on se trouve dans la
          liste. */}
      {banner === 'offline' && (
        <button
          onClick={() => {
            load();
            retrySocket();
          }}
          className="mx-4 mb-2 flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700 dark:bg-red-950/60 dark:text-red-300"
        >
          <IconOffline size={16} />
          {t('conversations_stale.message')}
          <span className="ml-auto text-xs font-semibold">{t('conversations_stale.retry')}</span>
        </button>
      )}
      {/* ⚠️ Pas un bouton : le vert annonce un retour à la normale, il n'y a rien à
          réessayer. Il s'efface seul. */}
      {banner === 'back' && (
        <div className="mx-4 mb-2 flex items-center gap-2 rounded-xl bg-green-50 px-3 py-2.5 text-sm text-green-700 dark:bg-green-950/60 dark:text-green-300">
          <IconOnline size={16} />
          {t('conversations_stale.reconnected')}
        </div>
      )}

      <div className="px-4 pb-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('search.placeholder')}
          className="w-full rounded-xl bg-slate-100 px-4 py-2 text-sm outline-none dark:bg-zinc-800 dark:text-zinc-100"
        />
      </div>

      {/* ⚠️ Masqués pendant une recherche : la recherche parcourt TOUTES les conversations,
          afficher en même temps un filtre actif annoncerait un périmètre qui n'est pas
          celui des résultats. */}
      {!isSearching && (
      <div className="flex gap-2 px-4 pb-3">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              filter === f.key
                ? 'bg-[#1E40AF] text-white'
                : 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300'
            }`}
          >
            {t(f.labelKey)}
            {f.key === 'unread' && unreadTotal > 0 ? ` (${unreadTotal})` : ''}
          </button>
        ))}
      </div>
      )}

      {/* ⚠️ Visible uniquement sur « Toutes », comme sur mobile : sur un filtre, elle
          prêterait à confusion avec le résultat filtré. Le compte annonce les non-lus
          rangés, que rien ne fait redescendre dans la liste visible. */}
      {/* ⚠️ Visible seulement sur « Toutes », comme l'entrée Archivées et comme sur mobile :
          sur un filtre, elle prêterait à confusion avec le résultat filtré. */}
      {filter === 'all' && messageRequests > 0 && (
        <button
          onClick={() => setRequestsOpen(true)}
          className="mx-4 mb-2 flex items-center gap-2 rounded-xl bg-blue-50 px-3 py-2.5 text-sm font-medium text-[#1E40AF] dark:bg-blue-950/60 dark:text-blue-300"
        >
          <IconChat size={16} />
          {t(messageRequests === 1 ? 'requests.banner_one' : 'requests.banner_other')}
          <span className="ml-auto rounded-full bg-[#1E40AF] px-2 py-0.5 text-xs font-bold text-white">
            {messageRequests}
          </span>
        </button>
      )}

      {filter === 'all' && conversations.some((c) => c.archivedAt) && (
        <button
          onClick={() => setFilter('archived')}
          className="mx-4 mb-2 flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2 text-sm text-slate-600 dark:bg-zinc-800 dark:text-zinc-300"
        >
          <IconArchive size={16} />
          {t('list.archived')}
          <span className="ml-auto text-xs text-slate-400">
            {conversations.filter((c) => c.archivedAt).length}
          </span>
        </button>
      )}
      {filter === 'archived' && (
        <button
          onClick={() => setFilter('all')}
          className="mx-4 mb-2 flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2 text-left text-sm text-slate-600 dark:bg-zinc-800 dark:text-zinc-300"
        >
          <IconBack size={16} />
          {t('list.back_to_chats')}
        </button>
      )}

      <div className="flex-1 overflow-y-auto">
        {isSearching ? (
          <SearchResults
            term={searchTerm}
            busy={!fresh}
            conversations={convHits}
            hits={fresh ? results.hits : []}
            contacts={fresh ? results.contacts : []}
            meId={meId}
            onOpenConversation={(cid) => router.push(`/chat/${cid}`)}
            onOpenMessage={(cid, mid) => router.push(`/chat/${cid}?m=${mid}`)}
            onOpenContact={(userId) => {
              void startDirectConversation(userId).then((c) => router.push(`/chat/${c.id}`));
            }}
          />
        ) : loading ? (
          <ul className="space-y-1 px-2">
            {Array.from({ length: 7 }).map((_, i) => (
              <li key={i} className="flex animate-pulse items-center gap-3 rounded-xl p-3">
                <div className="h-12 w-12 rounded-full bg-slate-200 dark:bg-zinc-800" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/3 rounded bg-slate-200 dark:bg-zinc-800" />
                  <div className="h-3 w-2/3 rounded bg-slate-100 dark:bg-zinc-800/60" />
                </div>
              </li>
            ))}
          </ul>
        ) : visible.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm text-slate-400">{emptyMessage}</p>
            {/*
              ⚠️ Le bouton n'apparaît QUE si le compte n'a aucune conversation.
              Une liste vide parce qu'un FILTRE ne renvoie rien n'est pas un compte vide :
              proposer « Démarrer une conversation » à quelqu'un qui en a dix, simplement
              parce qu'aucune n'est non lue, laisse croire qu'il les a perdues — et le bouton
              est à portée de doigt là où il n'a rien à faire.
              ⚠️ Il reste indispensable dans le cas vrai : sans lui, un nouvel utilisateur
              n'a aucun moyen de démarrer une conversation depuis le web.
            */}
            {hasNoConversations && !query && (
              <button
                onClick={() => setNewChatOpen(true)}
                className="mt-4 rounded-xl bg-[#1E40AF] px-4 py-2 text-sm font-semibold text-white"
              >
                {t('list.start_chat')}
              </button>
            )}
          </div>
        ) : (
          <ul className="px-2 pb-4">
            {/*
              ⚠️ `layout` sur chaque ligne : quand un message arrive, la conversation REMONTE
              en tête et le mouvement se voit, au lieu de sauter d'un coup. C'est l'animation
              la plus utile de l'écran — c'est elle qui dit « il vient de se passer quelque
              chose ici ».

              ⚠️ `AnimatePresence` avec `initial={false}` : sans lui, les vingt conversations
              joueraient leur entrée au premier chargement, ce qui donne un écran qui gigote
              avant d'être lisible. On n'anime que les changements SUIVANTS.
            */}
            <AnimatePresence initial={false}>
            {visible.map((c) => {
              const last = c.messages[0];
              const preview = messagePreview(last, meId);
              const name = conversationName(c, meId);
              const unread = c.unreadCount > 0;
              const active = c.id === activeId;
              return (
                <motion.li
                  layout="position"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0, transition: { duration: 0.16 } }}
                  transition={soft}
                  key={c.id}
                  onContextMenu={openOnRightClick((at) => setMenuFor({ id: c.id, at }))}
                  className="group relative"
                >
                  <button
                    onClick={() => router.push(`/chat/${c.id}`)}
                    className={`flex w-full items-center gap-3 rounded-xl p-3 text-left transition ${
                      active
                        ? 'bg-[#1E40AF]/10 dark:bg-[#1E40AF]/25'
                        : 'hover:bg-slate-50 dark:hover:bg-zinc-800/60'
                    }`}
                  >
                    <Avatar
                      name={name}
                      photoUrl={conversationPhoto(c, meId)}
                      group={c.type === 'group'}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-semibold text-slate-900 dark:text-zinc-100">
                          {name}
                        </span>
                        <span className="flex shrink-0 items-center gap-1 text-xs text-slate-400">
                          {isMuted(c) && <IconBellOff size={13} aria-label={t('details.muted')} />}
                          {c.favoritedAt && (
                            <IconStar size={13} className="fill-current" aria-label={t('details.favorite')} />
                          )}
                          {/* ⚠️ La date s'efface au survol : le bouton « … » est posé en
                              ABSOLU juste au-dessus d'elle, et les deux se superposaient.
                              On joue sur l'opacité et non sur l'affichage — retirer
                              l'élément décalerait les icônes de sourdine et de favori au
                              moment précis où l'on passe la souris. */}
                          {last && (
                            <span className="transition-opacity group-hover:opacity-0">
                              {formatListDate(last.createdAt)}
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate text-sm ${
                            unread
                              ? 'font-medium text-slate-700 dark:text-zinc-200'
                              : 'text-slate-400'
                          }`}
                        >
                          {c.pinnedAt && (
                            <IconPin size={12} className="mr-1 inline shrink-0 align-[-1px]" />
                          )}
                          {preview.kind &&
                            /* L'icône est `inline` pour rester sur la ligne du texte tronqué. */
                            (() => {
                              const Icon = PREVIEW_ICON[preview.kind];
                              return <Icon size={13} className="mr-1 inline shrink-0 align-[-2px]" />;
                            })()}
                          {preview.text}
                        </span>
                        {unread ? (
                          <span className="shrink-0 rounded-full bg-[#1E40AF] px-2 py-0.5 text-xs font-semibold text-white">
                            {c.unreadCount}
                          </span>
                        ) : c.manualUnread ? (
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#1E40AF]" />
                        ) : null}
                      </div>
                    </div>
                  </button>

                  {/* Actions au survol — la ligne entière reste cliquable pour ouvrir. */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuFor({ id: c.id, at: anchorFromEvent(e) });
                    }}
                    className="absolute right-2 top-2.5 rounded-full p-1 text-slate-500 opacity-0 transition-opacity hover:bg-slate-200 group-hover:opacity-100 dark:text-zinc-300 dark:hover:bg-zinc-700"
                    aria-label={t('list.actions')}
                  >
                    <IconMore size={16} />
                  </button>
                </motion.li>
              );
            })}
            </AnimatePresence>
          </ul>
        )}
      </div>
      {/* ⚠️ UN SEUL menu, monté hors de la liste qui défile — voir `FloatingMenu`.
          La conversation est retrouvée par son identifiant : après une mise à jour
          optimiste, lire l'objet capturé dans la boucle afficherait l'ancien état
          (« Épingler » sur une conversation qu'on vient d'épingler). */}
      {(() => {
        const c = conversations.find((x) => x.id === menuFor?.id);
        if (!c || !menuFor) return null;
        const close = () => {
          // On efface l'ANCRE, pas la sélection : le menu reste monté le temps de se fermer.
          setMenuFor((m) => (m ? { ...m, at: null } : null));
          setMuteFor(null);
        };
        const act = (patch: Partial<Conversation>, call: () => Promise<unknown>) => {
          close();
          apply(c.id, patch, call);
        };
        const unread = c.unreadCount > 0 || c.manualUnread;
        return (
          <FloatingMenu anchor={menuFor.at} onClose={close} width={228}>
            {muteFor === c.id ? (
              /* ⚠️ Ici la liste remplace le menu : c'est un SOUS-MENU, motif attendu dans un
                 menu contextuel. Le défaut corrigé dans le panneau de détails était différent —
                 la liste y remplaçait le réglage lui-même, dans la page. */
              muteOptions().map((o) => (
                <MenuItem
                  key={o.labelKey}
                  label={t(o.labelKey)}
                  onClick={() => act({ mutedUntil: o.value }, () => muteConversation(c.id, o.value))}
                />
              ))
            ) : (
              <>
                <MenuItem
                  icon={IconPin}
                  label={t(c.pinnedAt ? 'conv_actions.unpin' : 'conv_actions.pin')}
                  onClick={() =>
                    act({ pinnedAt: c.pinnedAt ? null : new Date().toISOString() }, () =>
                      pinConversation(c.id, !c.pinnedAt),
                    )
                  }
                />
                <MenuItem
                  icon={IconStar}
                  label={t(c.favoritedAt ? 'conv_actions.unfavorite' : 'conv_actions.favorite')}
                  onClick={() =>
                    act({ favoritedAt: c.favoritedAt ? null : new Date().toISOString() }, () =>
                      favoriteConversation(c.id, !c.favoritedAt),
                    )
                  }
                />
                {isMuted(c) ? (
                  <MenuItem
                    icon={IconBell}
                    label={t('details.reactivate_notifs')}
                    onClick={() => act({ mutedUntil: null }, () => muteConversation(c.id, null))}
                  />
                ) : (
                  <MenuItem
                    icon={IconBellOff}
                    label={t('details.mute_for')}
                    /* ⚠️ Ne ferme pas : on passe à la liste des durées DANS le même menu. */
                    onClick={() => setMuteFor(c.id)}
                  />
                )}
                {!c.archivedAt && !unread && (
                  <MenuItem
                    label={t('conv_actions.mark_unread')}
                    onClick={() => act({ manualUnread: true }, () => markUnread(c.id))}
                  />
                )}
                <MenuItem
                  icon={IconArchive}
                  label={t(c.archivedAt ? 'conv_actions.unarchive' : 'conv_actions.archive')}
                  onClick={() =>
                    act(
                      {
                        archivedAt: c.archivedAt ? null : new Date().toISOString(),
                        // ⚠️ Archiver retire l'épinglage, comme le serveur le fait : sans ça
                        // la liste et la base divergeraient jusqu'au prochain rechargement.
                        ...(c.archivedAt ? {} : { pinnedAt: null }),
                      },
                      () => archiveConversation(c.id, !c.archivedAt),
                    )
                  }
                />
                {/* ⚠️ Les deux seules actions de ce menu qui ne se rebasculent pas : elles
                    passent donc par une confirmation, et sont marquées en rouge. */}
                <MenuItem
                  icon={IconEraser}
                  label={t('conv_actions.clear')}
                  danger
                  onClick={() => {
                    close();
                    setClearFor(c.id);
                  }}
                />
                <MenuItem
                  icon={IconTrash}
                  label={t('conv_actions.delete')}
                  danger
                  onClick={() => {
                    close();
                    setDeleteFor(c.id);
                  }}
                />
              </>
            )}
          </FloatingMenu>
        );
      })()}

      </>
      )}
      </motion.div>
      </AnimatePresence>

      </div>

      {/* ⚠️ Remontés ici avec le retrait du pied de colonne : ces deux panneaux vivaient dans
          le même bloc et avaient été emportés avec lui. Ils recouvrent la colonne ENTIÈRE,
          barre de navigation comprise — d'où leur place hors de la colonne de contenu. */}
      {/*
        ⚠️ Deux boîtes distinctes et deux messages distincts : « effacer » laisse la
        conversation en place et vide, « supprimer » la retire de la liste jusqu'au prochain
        message. Les confondre derrière un même texte, c'est promettre l'un et faire l'autre.
      */}
      <ConfirmDialog
        open={!!clearFor}
        title={t('conv_actions.clear')}
        message={t('conv_actions.clear_confirm')}
        confirmLabel={t('conv_actions.clear')}
        danger
        onConfirm={() => {
          const id = clearFor;
          setClearFor(null);
          if (!id) return;
          // ⚠️ RECHARGÉ et non corrigé sur place : l'aperçu, la date de tri et le compteur de
          // non-lus changent tous les trois. Les recalculer ici dupliquerait la règle du
          // serveur, qui fait foi. (Rechargé par `onConversationCleared`, plus haut.)
          void clearConversation(id).catch(() => load());
        }}
        onClose={() => setClearFor(null)}
      />

      <ConfirmDialog
        open={!!deleteFor}
        title={t('conv_actions.delete')}
        message={t('conv_actions.delete_confirm')}
        confirmLabel={t('conv_actions.delete')}
        danger
        onConfirm={() => {
          const id = deleteFor;
          setDeleteFor(null);
          if (!id) return;
          // Retirée tout de suite : elle quitte la liste, il n'y a rien à attendre du serveur.
          setConversations((prev) => prev.filter((c) => c.id !== id));
          void deleteConversation(id).catch(() => load());
          // ⚠️ Si c'est la conversation OUVERTE, on quitte l'écran : elle n'est plus dans la
          // liste, et son fil ne renverrait plus rien.
          if (activeId === id) router.push('/chat');
        }}
        onClose={() => setDeleteFor(null)}
      />

      {requestsOpen && (
        <MessageRequestsPanel
          meId={meId}
          onClose={() => setRequestsOpen(false)}
          onOpenConversation={(convId) => {
            // Acceptée, elle rejoint la liste normale : il faut la recharger pour l'y voir.
            load();
            router.push(`/chat/${convId}`);
          }}
          onCountChange={setMessageRequests}
        />
      )}

      {profileUserId && (
        <UserProfileDialog
          userId={profileUserId}
          onClose={() => setProfileUserId(null)}
          onOpenConversation={(convId) => {
            load();
            router.push(`/chat/${convId}`);
          }}
        />
      )}

      {profileOpen && <ProfilePanel me={me} onClose={() => setProfileOpen(false)} onUpdated={setMe} />}

      <NewChatDialog
        open={newChatOpen}
        initialMode={newChatMode}
        onOpenProfile={setProfileUserId}
        onClose={() => setNewChatOpen(false)}
        onOpened={(convId) => {
          // La conversation peut être neuve : on recharge la liste pour qu'elle y figure.
          load();
          router.push(`/chat/${convId}`);
        }}
      />
    </aside>
  );
}
