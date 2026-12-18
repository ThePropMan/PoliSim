import * as THREE from 'three';

/**
 * High-DPI Procedural Architectural Facade Atlas (512x512):
 * Clean, bright neutral base tones so vertex-color tinting stays crisp and luminous,
 * with window sills, mullions, spandrel bands, and warm night-lit interior scatter.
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
  sill?: boolean;
  curtainWall?: boolean;
  seed: number;
}): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const S = 512;
  const cDiff = document.createElement('canvas');
  const cEm = document.createElement('canvas');
  cDiff.width = cDiff.height = S;
  cEm.width = cEm.height = S;
  const gd = cDiff.getContext('2d')!;
  const ge = cEm.getContext('2d')!;

  gd.fillStyle = opts.bg;
  gd.fillRect(0, 0, S, S);
  ge.fillStyle = '#000000';
  ge.fillRect(0, 0, S, S);

  // Subtle vertical & horizontal stone/panel texture
  gd.fillStyle = 'rgba(0,0,0,0.03)';
  for (let y = 0; y < S; y += 16) gd.fillRect(0, y, S, 1);

  const cw = S / opts.cols;
  const ch = S / opts.rows;
  for (let r = 0; r < opts.rows; r++) {
    const y = r * ch;
    gd.fillStyle = opts.trim;
    gd.fillRect(0, y, S, opts.curtainWall ? 10 : 5);
    for (let c = 0; c < opts.cols; c++) {
      const x = c * cw;
      const wx = x + opts.padX;
      const wy = y + opts.padY;
      const ww = cw - opts.padX * 2;
      const wh = ch - opts.padY * 2;
      const h = Math.sin((r * 37 + c * 91 + opts.seed * 13) * 12.9898) * 43758.5453;
      const rnd = h - Math.floor(h);

      // Recessed window reveal
      gd.fillStyle = 'rgba(18, 24, 38, 0.28)';
      gd.fillRect(wx - 2, wy - 2, ww + 4, wh + 3);
      // Window glass
      gd.fillStyle = opts.winOff;
      gd.fillRect(wx, wy, ww, wh);
      // Diagonal sky reflection sheen
      gd.fillStyle = opts.curtainWall ? 'rgba(235, 246, 255, 0.36)' : 'rgba(255, 255, 255, 0.22)';
      gd.fillRect(wx, wy, ww, Math.max(4, wh * 0.32));
      // Center mullion
      gd.fillStyle = 'rgba(255, 255, 255, 0.28)';
      gd.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
      // Stone window sill
      if (opts.sill) {
        gd.fillStyle = '#f5f2ea';
        gd.fillRect(wx - 3, wy + wh, ww + 6, 4);
      }

      if (rnd < 0.6) {
        ge.fillStyle = rnd < 0.16 ? '#ffd18a' : rnd < 0.44 ? opts.winOn : '#d8ebff';
        ge.fillRect(wx + 2, wy + 2, Math.max(4, ww - 4), Math.max(4, wh - 4));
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
      bg: '#f7f4ed', trim: '#e6dfd1', winOff: '#4f657a', winOn: '#ffdd94',
      cols: 4, rows: 4, padX: 24, padY: 20, sill: true, seed: 1,
    }),
    brutalist: makeFacadePair({
      bg: '#e5e7eb', trim: '#c7ccd4', winOff: '#44505e', winOn: '#ffe099',
      cols: 5, rows: 5, padX: 14, padY: 18, seed: 2,
    }),
    glass: makeFacadePair({
      bg: '#dceaf5', trim: '#9dbbd4', winOff: '#6893b8', winOn: '#e8f4ff',
      cols: 6, rows: 6, padX: 5, padY: 8, curtainWall: true, seed: 3,
    }),
    gilded: makeFacadePair({
      bg: '#faf4e6', trim: '#e0cfa3', winOff: '#52657a', winOn: '#ffe29c',
      cols: 4, rows: 4, padX: 25, padY: 20, sill: true, seed: 4,
    }),
  };
}
