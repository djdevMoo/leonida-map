/**
 * The in-chat map card (MCP Apps): the page built by `pnpm card` (web/card/), with this site's origin and the
 * base map archive filled in. The card may only reach this origin, for the public base map parts.
 */
import { CARD_MIME, CARD_URI, type CardConfig } from '../../../shared/card.ts';
import { archiveBase } from '../../../shared/tiles.ts';
import tilesLock from '../../../data/tiles.lock.json';
import cardHtml from '../../../data/worker/card.html';

export function cardResource(origin: string) {
  const night = tilesLock.files['leonida-night.pmtiles'];
  const config: CardConfig = { origin, tiles: { base: archiveBase('night', night.sha256), bytes: night.bytes } };
  // `<` escaped so nothing in the settings can close the script tag.
  const json = JSON.stringify(config).replaceAll('<', '\\u003c');
  return {
    contents: [
      {
        uri: CARD_URI,
        mimeType: CARD_MIME,
        text: cardHtml.replace('/*CONFIG*/null', json),
        _meta: {
          ui: {
            csp: { connectDomains: [origin], resourceDomains: [] },
            prefersBorder: true,
          },
        },
      },
    ],
  };
}
