// ═══════════════════════════════════════════════════════════════════════════════
// APEX DH-29 // RendererFactory — WebGPU + TSL with 3-Tier Fallback Chain
// auto -> WebGPURenderer (WebGPU) -> WebGPURenderer (forceWebGL / WebGL2 Node)
//      -> legacy THREE.WebGLRenderer
// URL override: ?renderer=auto|webgpu|webgl2|legacy
// ═══════════════════════════════════════════════════════════════════════════════

import * as THREE from 'three';

export const VALID_RENDERER_MODES = ['auto', 'webgpu', 'webgl2', 'legacy'];

let _activeRendererCtx = null;

export function setActiveRendererContext(ctx) {
  _activeRendererCtx = ctx || null;
  if (typeof window !== 'undefined') {
    window.__APEX_RENDERER_CTX__ = _activeRendererCtx;
  }
}

export function getActiveRendererContext() {
  if (_activeRendererCtx) return _activeRendererCtx;
  if (typeof window !== 'undefined' && window.__APEX_RENDERER_CTX__) {
    return window.__APEX_RENDERER_CTX__;
  }
  return null;
}

export function isNodeRendererActive() {
  return Boolean(getActiveRendererContext()?.isNodeRenderer);
}

export function parseRendererMode(searchStr = (typeof window !== 'undefined' ? window.location.search : '')) {
  try {
    const params = new URLSearchParams(searchStr || '');
    const raw = (params.get('renderer') || 'auto').trim().toLowerCase();
    return VALID_RENDERER_MODES.includes(raw) ? raw : 'auto';
  } catch (_) {
    return 'auto';
  }
}

function createLegacyWebGLRenderer(antialias = true) {
  const attempts = [
    { antialias, powerPreference: 'high-performance' },
    { antialias: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false },
    { antialias: false }
  ];
  let lastErr = null;
  for (const opts of attempts) {
    try {
      const r = new THREE.WebGLRenderer(opts);
      if (r && r.getContext()) return r;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('WebGL не поддерживается текущим браузером.');
}

async function detectGpuName(renderer, isWebGPU) {
  try {
    if (isWebGPU) {
      const adapter = renderer?.backend?.adapter || (await navigator.gpu?.requestAdapter?.());
      const info = adapter?.info || (adapter?.requestAdapterInfo ? await adapter.requestAdapterInfo() : null);
      if (info) {
        const parts = [info.description, info.device, info.architecture, info.vendor].filter(Boolean);
        if (parts.length > 0) return parts[0];
      }
      return 'WebGPU Adapter';
    }
    const gl = renderer?.getContext?.() || renderer?.backend?.gl;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        const name = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
        if (name) return String(name);
      }
      const fallback = gl.getParameter(gl.RENDERER);
      if (fallback) return String(fallback);
    }
  } catch (_) {}
  return 'Unknown GPU';
}

function getCapabilitiesInfo(renderer, isNodeRenderer) {
  let maxAnisotropy = 4;
  let maxTextureSize = 2048;
  try {
    if (isNodeRenderer) {
      maxAnisotropy = renderer?.backend?.getMaxAnisotropy?.() || 8;
      const limits = renderer?.backend?.device?.limits;
      if (limits?.maxTextureDimension2D) {
        maxTextureSize = Math.min(4096, limits.maxTextureDimension2D);
      } else {
        const gl = renderer?.backend?.gl;
        if (gl) maxTextureSize = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048);
      }
    } else {
      maxAnisotropy = renderer?.capabilities?.getMaxAnisotropy?.() || 4;
      maxTextureSize = renderer?.capabilities?.maxTextureSize || 2048;
    }
  } catch (_) {}
  return { maxAnisotropy, maxTextureSize };
}

async function tryInitWebGPURenderer(forceWebGL, antialias = true) {
  const webgpuMod = await import('three/webgpu');
  const WebGPURendererCtor = webgpuMod.WebGPURenderer;
  if (!WebGPURendererCtor) {
    throw new Error('WebGPURenderer не найден в модуле three/webgpu');
  }

  if (!forceWebGL) {
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      throw new Error('navigator.gpu недоступен (нужен браузер с поддержкой WebGPU)');
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
      throw new Error('WebGPU GPUAdapter не получен');
    }
  }

  const renderer = new WebGPURendererCtor({
    antialias,
    powerPreference: 'high-performance',
    forceWebGL: Boolean(forceWebGL)
  });
  await renderer.init();

  const actuallyWebGPU = !forceWebGL && Boolean(renderer.backend?.isWebGPUBackend);
  return { renderer, webgpuMod, actuallyWebGPU };
}

/**
 * Создаёт и инициализирует рендерер с цепочкой fallback:
 * auto -> WebGPU -> WebGL2 (Node/TSL) -> Legacy WebGL.
 */
export async function createRendererContext({
  mode = parseRendererMode(),
  antialias = true,
  onDeviceLost = null,
  onDeviceRestored = null
} = {}) {
  const requestedMode = VALID_RENDERER_MODES.includes(mode) ? mode : 'auto';
  const attempts = [];
  const errors = [];

  if (requestedMode === 'legacy') {
    attempts.push('legacy');
  } else if (requestedMode === 'webgl2') {
    attempts.push('webgl2', 'legacy');
  } else {
    attempts.push('webgpu', 'webgl2', 'legacy');
  }

  let renderer = null;
  let webgpuMod = null;
  let tslMod = null;
  let backendId = 'legacy';

  for (const step of attempts) {
    try {
      if (step === 'webgpu') {
        const res = await tryInitWebGPURenderer(false, antialias);
        renderer = res.renderer;
        webgpuMod = res.webgpuMod;
        backendId = res.actuallyWebGPU ? 'webgpu' : 'webgl2';
        break;
      } else if (step === 'webgl2') {
        const res = await tryInitWebGPURenderer(true, antialias);
        renderer = res.renderer;
        webgpuMod = res.webgpuMod;
        backendId = 'webgl2';
        break;
      } else {
        renderer = createLegacyWebGLRenderer(antialias);
        backendId = 'legacy';
        break;
      }
    } catch (err) {
      errors.push({ step, message: err?.message || String(err) });
      console.warn(`[RendererFactory] Путь "${step}" не удался:`, err?.message || err);
    }
  }

  if (!renderer) {
    const details = errors.map((e) => `${e.step}: ${e.message}`).join('; ');
    throw new Error(`Не удалось инициализировать 3D-рендерер (${details})`);
  }

  const isNodeRenderer = backendId === 'webgpu' || backendId === 'webgl2';
  const isWebGPU = backendId === 'webgpu';

  if (isNodeRenderer) {
    try {
      tslMod = await import('three/tsl');
    } catch (err) {
      console.warn('[RendererFactory] Не удалось загрузить three/tsl:', err);
    }
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const gpuName = await detectGpuName(renderer, isWebGPU);
  const caps = getCapabilitiesInfo(renderer, isNodeRenderer);

  const backendLabels = {
    webgpu: 'WebGPU (TSL)',
    webgl2: 'WebGL2 (Node/TSL)',
    legacy: 'Legacy WebGL'
  };

  // Context/Device loss listeners (only WebGL events on WebGL backends, device.lost on WebGPU)
  const canvas = renderer?.domElement;
  if (!isWebGPU && canvas) {
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      onDeviceLost?.({ reason: 'webglcontextlost', message: 'Потерян контекст WebGL' });
    });
    canvas.addEventListener('webglcontextrestored', () => {
      onDeviceRestored?.({ reason: 'webglcontextrestored' });
    });
  }
  if (isWebGPU && renderer?.backend?.device?.lost) {
    renderer.backend.device.lost.then((info) => {
      if (info?.reason === 'destroyed') return;
      console.error('[RendererFactory] WebGPU device lost:', info);
      onDeviceLost?.({
        reason: info?.reason || 'device-lost',
        message: info?.message || 'GPU-устройство WebGPU было сброшено'
      });
    }).catch(() => {});
  }

  const ctx = {
    renderer,
    webgpuMod,
    tslMod,
    requestedMode,
    backendId,
    backendLabel: backendLabels[backendId] || backendId,
    gpuName,
    isNodeRenderer,
    isWebGPU,
    maxAnisotropy: caps.maxAnisotropy,
    maxTextureSize: caps.maxTextureSize,
    fallbackErrors: errors,

    createPMREMGenerator() {
      const NodePMREM = this.tslMod?.PMREMGenerator || this.webgpuMod?.PMREMGenerator;
      if (this.isNodeRenderer && NodePMREM) {
        return new NodePMREM(this.renderer);
      }
      if (!this.isNodeRenderer) {
        return new THREE.PMREMGenerator(this.renderer);
      }
      return null;
    },

    getRenderInfo() {
      const info = this.renderer?.info || {};
      const render = info.render || {};
      const memory = info.memory || {};
      return {
        calls: render.calls ?? render.drawCalls ?? 0,
        triangles: render.triangles ?? 0,
        geometries: memory.geometries ?? 0,
        textures: memory.textures ?? 0,
        backend: this.backendId,
        backendLabel: this.backendLabel,
        gpuName: this.gpuName
      };
    }
  };

  setActiveRendererContext(ctx);
  return ctx;
}
