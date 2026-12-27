import { NextResponse, type NextRequest } from 'next/server';
import { BASE_URL } from '@/lib/config';

/**
 * POLITIQUE DE SÉCURITÉ DU CONTENU (CSP, 27/12) — ce que la page a le droit d'exécuter et de
 * contacter, imposé par le navigateur.
 *
 * ⚠️ POURQUOI ELLE COMPTE ICI. Les jetons de session vivent dans `localStorage` : tout script de la
 * page peut les lire. Un script injecté ne doit donc ni s'EXÉCUTER (`script-src`), ni pouvoir les
 * ENVOYER ailleurs (`connect-src`, `img-src`…).
 *
 * ⚠️ TOUT NOUVEAU SERVICE appelé depuis le navigateur (carte, stockage, statistiques…) doit être
 * ajouté ici, sinon il est bloqué, avec pour seul signe une erreur dans la console.
 * Test : `~/tools/nexa-tests/web-csp.mjs`.
 */

/**
 * Où vivent photos, vidéos, vocaux et documents. ⚠️ Mêmes origines que `mediaOrigins()` du backend.
 * `MEDIA_ORIGINS` (Vercel, séparées par des virgules) REMPLACE cette liste, à poser si CloudFront
 * entre en service. Jamais de joker : n'importe qui peut ouvrir un compte chez Amazon.
 */
const MEDIA = (
  process.env.MEDIA_ORIGINS ??
  'https://nexa-media-dev-957667616720-eu-north-1-an.s3.eu-north-1.amazonaws.com'
)
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)
  .join(' ');

const GIPHY = 'https://*.giphy.com';
const MAP_TILES = 'https://tile.openstreetmap.org';

const dev = process.env.NODE_ENV === 'development';

function policy(nonce: string) {
  return [
    `default-src 'self'`,
    // Aucun script en ligne sans le nonce, tiré à chaque page et posé par Next sur les siens.
    // `unsafe-eval` : exigé par React en DÉVELOPPEMENT seulement.
    `script-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-eval'" : ''}`,
    // Styles en ligne permis : tailles d'avatar, animations et cartes en posent partout. Sans
    // danger comparable à un script, et les images qu'un style pourrait appeler sont limitées.
    `style-src 'self' 'unsafe-inline'`,
    // `data:` : QR codes. `blob:` : aperçus de fichiers et photo prise à la caméra.
    // Pravatar : portraits des comptes d'exemple de la base LOCALE.
    `img-src 'self' data: blob: ${MEDIA} ${GIPHY} ${MAP_TILES}${dev ? ' https://i.pravatar.cc' : ''}`,
    `media-src 'self' blob: ${MEDIA}`,
    `font-src 'self'`,
    // Serveur (requêtes et temps réel), stockage (envoi et téléchargement), GIF téléchargés.
    `connect-src 'self' ${BASE_URL} ${BASE_URL.replace(/^http/, 'ws')} ${MEDIA} ${GIPHY}${dev ? ' ws:' : ''}`,
    `worker-src 'self'`,
    `object-src 'none'`,
    `frame-src 'none'`,
    // Personne ne peut afficher Nexa Web dans une page à lui pour y détourner des clics.
    `frame-ancestors 'none'`,
    `base-uri 'none'`,
    `form-action 'self'`,
  ].join('; ');
}

export function proxy(request: NextRequest) {
  const csp = policy(btoa(crypto.randomUUID()));
  // Dans la REQUÊTE : c'est là que Next lit le nonce à poser sur ses propres scripts.
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  // Les pages seulement : ni les fichiers internes de Next, ni les fichiers statiques.
  matcher: ['/((?!_next/|.*\\..*).*)'],
};
