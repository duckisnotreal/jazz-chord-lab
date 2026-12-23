// Module worker: arrange + verify off the main thread, so long files keep the
// page responsive. The source PCM is sent once and kept for re-runs.
import { cleanNotes } from '../analysis/clean.js';
import { arrange } from '../arrange/arrange.js';
import { verifyArrangement } from '../arrange/verify.js';

let source = null; // {pcm, sr, tune}
let clean = null; // {id, notes}: cleaning a long song takes seconds and does not depend on split or tempo

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === 'source') {
    source = { pcm: msg.pcm, sr: msg.sr, tune: msg.tune };
    clean = null;
    return;
  }
  if (msg.type === 'run') {
    try {
      if (clean?.id !== msg.notesId) clean = { id: msg.notesId, notes: cleanNotes(msg.notes, source) };
      const { notes } = clean;
      const arr = arrange(notes, { split: msg.split, bpm: msg.bpm, heard: msg.notes });
      self.postMessage({ id: msg.id, stage: 'check' });
      const checked = verifyArrangement(arr, source.pcm, source.sr, notes, source.tune);
      self.postMessage({ id: msg.id, arr: checked });
    } catch (err) {
      self.postMessage({ id: msg.id, error: String(err?.message ?? err) });
    }
  }
};
