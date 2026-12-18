import * as THREE from 'three';

/**
 * Procedural texture generator for PoliSim 2.0's Sunlit Miniature aesthetic.
 * Synthesizes crisp facade window grids (diffuse + emissive night maps) for each architectural style
 * so buildings look rich, detailed, and glow warmly at night with zero network fetches.
 */

export interface FacadeTextures {
  classic: { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture };
  brutalist: { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture };
  glass: { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture };
  gilded: { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture };
}

function makeFacadePair(opts: {
  bg: string;
  trim: string;
  winOff: string;
  winOn: string;
  cols: number;
  rows: number;
  padX: number;
  padY: number;
  band?: boolean;
  seed: number;
}): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const S = 256;
  const cDiff = document.createElement('canvas');
  const cEm = document.createElement('canvas');
  cDiff.width = cDiff.height = S;
  cEm.width = cEm.height = S;
  const gd = cDiff.getContext('2d')!;
  const ge = cEm.getContext('2d')!;

  // Base facade wall
  gd.fillStyle = opts.bg;
  gd.fillRect(0, 0, S, S);
  ge.fillStyle = '#000000';
  ge.fillRect(0, 0, S, S);

  // Subtle horizontal floor bands / plaster texture
  const cw = S / opts.cols;
  const ch = S / opts.rows;
  for (let r = 0; r < opts.rows; r++) {
    const y = r * ch;
    gd.fillStyle = opts.trim;
    gd.fillRect(0, y, S, opts.band ? 5 : 2.5);
    for (let c = 0; c < opts.cols; c++) {
      const x = c * cw;
      const wx = x + opts.padX;
      const wy = y + opts.padY;
      const ww = cw - opts.padX * 2;
      const wh = ch - opts.padY * 2;
      // Deterministic lit-window scatter so buildings sparkle naturally at dusk
      const h = Math.sin((r * 37 + c * 91 + opts.seed * 13) * 12.9898) * 43758.5453;
      const rnd = h - Math.floor(h);

      // Window frame shadow
      gd.fillStyle = 'rgba(20, 28, 42, 0.22)';
      gd.fillRect(wx - 1, wy - 1, ww + 2, wh + 2);
      // Glass pane
      gd.fillStyle = opts.winOff;
      gd.fillRect(wx, wy, ww, wh);
      // Sky highlight reflection on glass
      gd.fillStyle = 'rgba(255, 255, 255, 0.25)';
      gd.fillRect(wx, wy, ww, Math.max(2, wh * 0.28));

      // Emissive warm interior light (~58% windows lit at night)
      if (rnd < 0.62) {
        ge.fillStyle = rnd < 0.14 ? '#ffd08a' : rnd < 0.45 ? opts.winOn : '#d8ebff';
        ge.fillRect(wx + 1, wy + 1, Math.max(2, ww - 2), Math.max(2, wh - 2));
      }
    }
  }

  const map = new THREE.CanvasTexture(cDiff);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const emissive = new THREE.CanvasTexture(cEm);
  emissive.wrapS = emissive.wrapT = THREE.RepeatWrapping;
  emissive.colorSpace = THREE.SRGBColorSpace;
  emissive.anisotropy = 4;

  return { map, emissive };
}

export function createFacadeTextures(): FacadeTextures {
  return {
    classic: makeFacadePair({
      bg: '#f2ece1', trim: '#dfd5c3', winOff: '#4f6478', winOn: '#ffdd94',
      cols: 4, rows: 4, padX: 12, padY: 10, seed: 1,
    }),
    brutalist: makeFacadePair({
      bg: '#cfd2d6', trim: '#aeb3ba', winOff: '#3d4652', winOn: '#ffe099',
      cols: 5, rows: 5, padX: 7, padY: 9, band: true, seed: 2,
    }),
    glass: makeFacadePair({
      bg: '#b9d1e4', trim: '#89a7bf', winOff: '#446b8c', winOn: '#e8f4ff',
      cols: 6, rows: 6, padX: 3, padY: 5, band: true, seed: 3,
    }),
    gilded: makeFacadePair({
      bg: '#f6edd9', trim: '#d9bc7a', winOff: '#556578', winOn: '#ffe29c',
      cols: 4, rows: 4, padX: 13, padY: 10, band: true, seed: 4,
    }),
  };
}
