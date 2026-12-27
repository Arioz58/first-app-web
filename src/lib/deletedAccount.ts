import i18n from './i18n';

/**
 * Nom que le serveur donne au compte ANONYME qui porte les messages d'un compte supprimé — même
 * principe que `lib/deletedAccount.ts` du mobile. ⚠️ Le caractère invisible final (U+2060) le
 * distingue de quelqu'un qui se nommerait vraiment ainsi.
 */
const DELETED_NAME = 'Compte supprimé\u2060';

/** ⚠️ Appliqué à du JSON brut : la traduction ne doit contenir ni guillemet ni barre oblique inverse. */
export const localizeDeletedName = (raw: string): string =>
  raw.includes(DELETED_NAME) ? raw.split(DELETED_NAME).join(i18n.t('deleted_account.name')) : raw;
