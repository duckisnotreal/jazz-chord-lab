// The concert grand beside the page: see concert-desk.js.
import { createDesk } from './concert-desk.js';

const desk = createDesk((message, give) => self.postMessage(message, give));
self.onmessage = (e) => desk(e.data);
self.postMessage({ ready: true });
