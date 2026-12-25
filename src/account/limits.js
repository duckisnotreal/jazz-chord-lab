// The free songs. The server checks the same numbers (firebase/firestore.rules): change both.
export const FREE_SONGS = 4; // for each account, and for each device
export const NETWORK_SONGS = 12; // for each network, in this many days:
export const NETWORK_DAYS = 30;
const DAY = 24 * 3600 * 1000; // ms

/** Songs that were paid for and not used yet. @param {{songs?:number, used?:number}|undefined} bought */
export const paidLeft = (bought) => Math.max(0, (bought?.songs ?? 0) - (bought?.used ?? 0));

/** Whether a network starts to count again. @param {{since:number}|null} network since = when it began, ms */
export const newMonth = (network, now) => !network || now > network.since + NETWORK_DAYS * DAY;

/**
 * How many free songs are left, and which limit it is when there are none.
 * @param {{person:number, device:number, network:{used:number, since:number}|null}} used
 * @param {number} now ms
 * @returns {{left:number, limit:''|'person'|'device'|'network'}}
 */
export function songsLeft({ person, device, network }, now) {
  const each = [
    ['person', FREE_SONGS - person],
    ['device', FREE_SONGS - device],
    ['network', NETWORK_SONGS - (newMonth(network, now) ? 0 : network.used)],
  ];
  const [limit, left] = each.reduce((least, x) => (x[1] < least[1] ? x : least));
  return left > 0 ? { left, limit: '' } : { left: 0, limit };
}
