/**
 * Nexa Web est réservé aux ORDINATEURS (décision du 23/12) : téléphones et tablettes passent par
 * l'app. Deux contrôles, car aucun ne suffit seul.
 *
 * ⚠️ C'est une règle de produit, pas une protection : ces informations viennent de l'appareil et
 * se falsifient. N'en faire dépendre aucune autorisation.
 */

/** Ce que l'appareil annonce — lu par le SERVEUR, donc rien de la messagerie n'est envoyé. */
export const isMobileUserAgent = (ua: string | null): boolean =>
  !!ua &&
  /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle|PlayBook|Windows Phone/i.test(ua) &&
  // « Tablet PC » figure dans l'annonce de vieux PC sous Windows.
  !/Windows NT/i.test(ua);

/**
 * Ce que le serveur ne peut pas voir : un iPad se présente comme un Mac, et Android en « version
 * pour ordinateur » comme un PC sous Linux.
 *
 * ⚠️ Un Mac n'a jamais d'écran tactile, d'où la première règle. Sous Linux, un écran tactile
 * existe sur de vrais portables : on n'écarte que ce qui n'a AUCUN pointeur précis (ni souris,
 * ni pavé tactile). Windows n'est jamais écarté, une Surface restant un ordinateur.
 */
export const isDisguisedTablet = (): boolean => {
  const ua = navigator.userAgent;
  if (navigator.maxTouchPoints < 2) return false;
  if (/Macintosh/.test(ua)) return true;
  return /X11; Linux/.test(ua) && !window.matchMedia('(any-pointer: fine)').matches;
};
