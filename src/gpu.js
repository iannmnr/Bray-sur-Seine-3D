// Devine la puissance de la machine pour partir du bon réglage : 0 minimale … 4 forte.
export function guess(name, { mem = 8, cores = 4, touch = false } = {}) {
  const n = String(name || ''); let v = 2;
  if (/swiftshader|llvmpipe|software|basic render|softpipe/i.test(n)) v = 0;
  else if (/apple/i.test(n)) v = /M\d+ (pro|max|ultra)/i.test(n) ? 4 : 3;
  else if (/nvidia|geforce|quadro|\bRTX|\bGTX/i.test(n)) { const m = n.match(/\b(?:RTX|GTX)[^\d]{0,3}(\d{3,4})/i), k = m ? +m[1] : 0; v = /RTX/i.test(n) ? 4 : k >= 1060 || (k >= 970 && k < 1000) ? 4 : k >= 950 ? 3 : /\b(GT|MX|[1-9]\d{2}M|NVS)/i.test(n) ? 2 : 3; }
  else if (/\barc\b/i.test(n)) v = 3;
  else if (/intel/i.test(n)) v = /iris.{0,8}xe|graphics xe/i.test(n) ? 2 : /HD Graphics [2-5]\d{3}/i.test(n) ? 0 : 1;
  else if (/radeon|amd|\bati\b/i.test(n)) v = /RX\s?[5-9]\d{2,3}|RX\s?Vega|Pro (5[3-9]|[W6-9])\d{2}|VII/i.test(n) ? 4 : /[678][0-9]0M/.test(n) ? 3 : 2;
  else if (/mali|adreno|powervr/i.test(n)) v = 1;
  if (touch) v = Math.min(v, 1); if (mem <= 4 || cores <= 2) v = Math.min(v, 1); return v;
}
export function gpuName(gl) { const e = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); }
