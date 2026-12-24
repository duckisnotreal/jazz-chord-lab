/** Seconds as minutes and seconds, e.g. 3:07. */
export const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
