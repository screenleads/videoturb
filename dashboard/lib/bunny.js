import crypto from 'node:crypto';

// Solo servidor: la API key de Bunny nunca llega al navegador.
const BASE = 'https://video.bunnycdn.com';

export const BUNNY_LIB = process.env.BUNNY_LIBRARY_ID;
export const BUNNY_CDN = process.env.BUNNY_CDN_HOSTNAME;
const KEY = process.env.BUNNY_API_KEY;

export async function bunnyFetch(path, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      AccessKey: KEY,
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers || {})
    },
    cache: 'no-store'
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Bunny ${res.status}: ${text.slice(0, 300)}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

// Firma para subida TUS directa navegador -> Bunny (la key no se expone:
// solo viaja el hash sha256(libraryId + apiKey + expiración + videoId)).
export function tusAuth(videoGuid) {
  const expire = Math.floor(Date.now() / 1000) + 6 * 3600; // 6 h para archivos grandes
  const signature = crypto
    .createHash('sha256')
    .update(`${BUNNY_LIB}${KEY}${expire}${videoGuid}`)
    .digest('hex');
  return {
    endpoint: 'https://video.bunnycdn.com/tusupload',
    headers: {
      AuthorizationSignature: signature,
      AuthorizationExpire: String(expire),
      VideoId: videoGuid,
      LibraryId: String(BUNNY_LIB)
    }
  };
}

// Mapea el estado numérico de Bunny al nuestro.
// 0 Created, 1 Uploaded, 2 Processing, 3 Transcoding, 4 Finished, 5 Error, 6 UploadFailed
export function mapBunnyStatus(b) {
  if (b.status === 5 || b.status === 6) return 'error';
  if (b.status === 4) return 'ready';
  if (b.status >= 1) return 'processing';
  return 'uploading';
}

export function bunnyUrls(guid, b) {
  const cdn = `https://${BUNNY_CDN}`;
  return {
    hls_url: `${cdn}/${guid}/playlist.m3u8`,
    thumb_url: b.thumbnailFileName ? `${cdn}/${guid}/${b.thumbnailFileName}` : null,
    mp4_url: b.hasMP4Fallback ? `${cdn}/${guid}/play_720p.mp4` : null
  };
}
