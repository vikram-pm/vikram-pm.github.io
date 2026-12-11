// Runs the virtual cohort off the main thread so the 3D view stays smooth.
import { runCohort } from './trials.js';
self.onmessage = (e) => { self.postMessage({ id: e.data.id, res: runCohort(e.data.trial, e.data.cfg) }); };
