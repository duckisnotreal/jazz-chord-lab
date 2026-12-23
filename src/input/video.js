// Video links: finding one in pasted or shared text, and playing it inside the page.

const ID = /^[\w-]{11}$/;

/** Seconds in a link's start time: "90", "90s" or "1m30s". */
function startSeconds(text) {
  if (!text) return 0;
  if (/^\d+s?$/.test(text)) return parseInt(text, 10);
  const [, h, m, s] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text) ?? [];
  return 3600 * (h ?? 0) + 60 * (m ?? 0) + Number(s ?? 0);
}

/**
 * The address that plays a YouTube link inside our page; null for other links.
 * @param {string} link a full link
 * @returns {string|null}
 */
export function youtubePlayer(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const path = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') [id] = path;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = ['shorts', 'live', 'embed', 'v'].includes(path[0]) ? path[1] : url.searchParams.get('v');
  }
  if (!id || !ID.test(id)) return null;
  const start = startSeconds(url.searchParams.get('t') ?? url.searchParams.get('start'));
  return `https://www.youtube-nocookie.com/embed/${id}?playsinline=1&rel=0${start ? `&start=${start}` : ''}`;
}

/** The first web link in a text such as "Autumn Leaves https://youtu.be/...", else the text itself. */
export function linkIn(text) {
  const trimmed = (text ?? '').trim();
  return /https?:\/\/\S+/i.exec(trimmed)?.[0] ?? trimmed;
}

/**
 * A link sent to us by a phone's Share menu (see share_target in manifest.webmanifest).
 * @param {string} search location.search
 */
export function sharedLink(search) {
  const q = new URLSearchParams(search);
  for (const name of ['url', 'text', 'title']) {
    const link = linkIn(q.get(name));
    if (/^https?:/i.test(link)) return link;
  }
  return '';
}
