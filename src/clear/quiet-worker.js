// The heavy part of quiet.js, next to the page.
import { withoutRoom } from './parts.js';

onmessage = ({ data: { pcm, rate } }) => {
  const clean = withoutRoom(pcm, rate, (progress) => postMessage({ progress }));
  postMessage({ done: true, clean }, clean ? [clean.buffer] : []);
};
