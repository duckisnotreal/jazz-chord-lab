// The trained beat network (beat-model.json and .bin).
import { createBeatNet } from './beat-net.js';
import { modelLoader } from './recurrent-model.js';

export const loadBeatNet = modelLoader(new URL('./beat-model', import.meta.url), createBeatNet);
