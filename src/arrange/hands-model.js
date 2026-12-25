// The trained network for the hands (hands-model.json and .bin).
import { modelLoader } from '../analysis/recurrent-model.js';
import { createHandsNet } from './hands-net.js';

export const loadHandsNet = modelLoader(new URL('./hands-model', import.meta.url), createHandsNet);
