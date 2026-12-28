import { JOBS, buffers } from './jobs.js';
self.onmessage = async ({ data: [id, name, arg] }) => { try { const r = await JOBS[name](arg); self.postMessage([id, r], [...buffers(r)]); } catch (e) { self.postMessage([id, null, String(e && e.message || e)]); } };
