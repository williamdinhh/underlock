import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Part, Scene } from '../shared/public.ts';

type Placement = { part: Part; x: number; z: number };
export type BenchView = 'tabletop' | 'first-person';
export type BenchActionCue = { partId: string; id: number };
type Draw = (value: number, selected: boolean, press: number, reaction: number) => void;
type Piece = {
  id: string;
  root: T.Group;
  label: T.Vector3;
  center: T.Vector3;
  draw: Draw;
  value: number;
  from: number;
  to: number;
};
type Palette = ReturnType<typeof palette>;
const paletteNames = ['cream', 'oat', 'ink', 'muted', 'blue', 'deep', 'mist', 'gold'] as const;
type Colors = Record<(typeof paletteNames)[number], T.Color>;

function readColors(): Colors {
  const sample = document.createElement('canvas');
  sample.width = paletteNames.length;
  sample.height = 1;
  const ctx = sample.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) throw new Error('Cannot read the workbench palette');
  const styles = getComputedStyle(document.documentElement);
  // Resolve CSS Color 4 in the browser, then tell Three that the sampled channels are sRGB.
  paletteNames.forEach((name, index) => {
    const cssColor = styles.getPropertyValue(`--${name}`).trim();
    if (!CSS.supports('color', cssColor)) throw new Error(`Missing workbench color: ${name}`);
    ctx.fillStyle = cssColor;
    ctx.fillRect(index, 0, 1, 1);
  });
  const pixels = ctx.getImageData(0, 0, sample.width, 1).data;
  const colors = {} as Colors;
  paletteNames.forEach((name, index) => {
    const offset = index * 4;
    colors[name] = new T.Color().setRGB(pixels[offset] / 255, pixels[offset + 1] / 255, pixels[offset + 2] / 255, T.SRGBColorSpace);
  });
  return colors;
}

function paint(color: T.ColorRepresentation, roughness = .52, metalness = .18) {
  return new T.MeshStandardMaterial({ color, roughness, metalness });
}

function palette(colors: Colors) {
  return {
    colors,
    steel: paint(colors.mist, .36, .26),
    case: paint(colors.blue, .53, .10),
    dark: paint(colors.deep, .64, .10),
    inset: paint(colors.ink, .76, .03),
    edge: paint(colors.oat, .46, .10),
    cover: paint(colors.cream, .62, .06),
    mark: paint(colors.cream, .55, .05),
    trace: paint(colors.muted, .60, .07),
  };
}

function insert<G extends T.BufferGeometry, M extends T.Material>(root: T.Object3D, geometry: G, material: M, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  root.add(mesh);
  return mesh;
}

function box(root: T.Object3D, material: T.Material, w: number, h: number, d: number, x = 0, y = 0, z = 0, radius = .045) {
  return insert(root, new RoundedBoxGeometry(w, h, d, 2, radius), material, x, y, z);
}

function disk(root: T.Object3D, material: T.Material, radius: number, depth: number, x = 0, y = 0, z = 0, sides = 32, bottom = radius) {
  return insert(root, new T.CylinderGeometry(radius, bottom, depth, sides), material, x, y, z);
}

function screw(root: T.Object3D, p: Palette, x: number, y: number, z: number, size = .049) {
  disk(root, p.steel, size, .025, x, y, z, 12);
  const groove = box(root, p.dark, size * 1.24, .008, size * .27, x, y + .013, z, .003);
  groove.rotation.y = .7;
}

function stencil(text: string, aspect: number, ink: T.Color) {
  const image = document.createElement('canvas');
  image.width = 256;
  image.height = Math.round(256 / aspect);
  const ctx = image.getContext('2d');
  if (ctx) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ink.getStyle();
    ctx.font = '600 ' + Math.round(image.height * .6) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(text, image.width / 2, image.height / 2, image.width * .96);
  }
  const texture = new T.CanvasTexture(image);
  texture.colorSpace = T.SRGBColorSpace;
  const material = new T.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false });
  return material;
}

// A scene's public content, rather than its session id, keeps its appearance stable on reset.
function sceneStyle(scene: Scene): number {
  if (scene.title === 'The Token Press' || scene.title === 'The Token Bench') return 0;
  const signature = JSON.stringify([scene.title, scene.parts.map(p => [p.kind, p.label, p.position]),
    scene.actions.map(a => [a.partId, a.label])]);
  let hash = 2166136261;
  for (const char of signature) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return 1 + (hash >>> 0) % 3;
}

function fitPositions(parts: Part[], style: number): Placement[] {
  const columns = parts.length > 6 ? Math.min(4, Math.ceil(parts.length / 3)) : Math.min(3, Math.ceil(parts.length / 2));
  const rows = Math.ceil(parts.length / Math.max(1, columns));
  const occupied: Placement[] = [];
  const positions = new Map<string, Placement>();
  const place = (part: Part, x: number, z: number) => {
    const position = { part, x, z };
    occupied.push(position);
    positions.set(part.id, position);
  };
  const fits = (x: number, z: number) => occupied.every(p => Math.abs(p.x - x) >= 1.41 || Math.abs(p.z - z) >= 1.16);
  for (const part of parts) {
    if (part.position && fits(...part.position)) place(part, ...part.position);
  }
  for (const part of parts) {
    if (positions.has(part.id)) continue;
    const strideX = columns > 3 ? 1.72 : 2.22;
    const options: [number, number][] = Array.from({ length: columns * rows }, (_, n) => {
      // Alternate the free grid's reading order and stagger rows without moving supplied coordinates.
      const index = style === 2 ? columns * rows - 1 - n : n;
      const row = Math.floor(index / columns);
      const stagger = style === 3 && columns <= 3 ? (row % 2 ? -.18 : .18) : 0;
      return [((index % columns) - (columns - 1) / 2) * strideX + stagger,
        ((rows - 1) / 2 - row) * 1.54];
    });
    const spare = options.find(([x, z]) => fits(x, z));
    if (spare) place(part, ...spare);
    else {
      // If supplied coordinates prevent a complete non-overlapping layout, use the entire grid.
      return parts.map((field, n) => {
        const [x, z] = options[n];
        return { part: field, x, z };
      });
    }
  }
  return parts.map(part => positions.get(part.id)!);
}

function deck(root: T.Group, p: Palette, style: number) {
  if (style !== 0) {
    // Three different constructions share the same footprint, so camera fitting and
    // projected labels continue to use the actual part coordinates.
    const top = style === 1 ? p.edge : style === 2 ? p.dark : p.case;
    box(root, p.dark, 7.76, .31, 4.85, 0, -.66, 0, .18);
    box(root, style === 2 ? p.case : p.edge, 7.89, .15, 4.96, 0, -.43, 0, .13);
    box(root, top, 7.82, .32, 4.91, 0, -.20, 0, .16);
    box(root, style === 2 ? p.edge : p.cover, 7.40, .025, 4.46, 0, -.025, 0, .10);
    if (style === 1) {
      // A divided drafting table with long inset tracks.
      for (const x of [-3.45, 3.45]) box(root, p.case, .14, .055, 4.12, x, .01, 0, .04);
      for (const z of [-2.05, 2.05]) box(root, p.trace, 6.7, .018, .035, 0, .006, z, .01);
    } else if (style === 2) {
      // A framed instrument tray, with broad dark side cheeks.
      for (const x of [-3.52, 3.52]) box(root, p.dark, .36, .17, 4.45, x, .045, 0, .09);
      for (const z of [-2.12, 2.12]) box(root, p.case, 6.8, .08, .16, 0, .006, z, .04);
    } else {
      // A modular assembly bed, with short cross rails and edge tabs.
      for (const z of [-2.08, 2.08]) {
        box(root, p.dark, 7.0, .07, .21, 0, .012, z, .05);
        for (const x of [-2.6, 0, 2.6]) box(root, p.edge, .32, .08, .24, x, .05, z, .04);
      }
    }
    for (const x of [-3.6, 3.6]) for (const z of [-2.2, 2.2]) {
      screw(root, p, x, .01, z, .065);
      box(root, p.inset, .54, .20, .48, x * .95, -.83, z * .88, .07);
    }
    const badge = box(root, p.inset, 2.06, .22, .029, -1.97, -.20, 2.46, .02);
    badge.castShadow = false;
    insert(root, new T.PlaneGeometry(1.85, .161), stencil(['', 'Drafting table', 'Instrument tray', 'Assembly bed'][style], 10, p.colors.cream), -1.97, -.20, 2.48).castShadow = false;
    return;
  }
  box(root, p.dark, 7.76, .31, 4.85, 0, -.66, 0, .13);
  box(root, p.edge, 7.89, .12, 4.96, 0, -.46, 0, .1);
  box(root, p.case, 7.9, .35, 5.01, 0, -.25, 0, .11);
  box(root, p.dark, 7.67, .12, 4.78, 0, -.073, 0, .095);
  box(root, p.cover, 7.41, .022, 4.51, 0, -.006, 0, .07);
  for (const x of [-3.63, 3.63]) for (const z of [-2.25, 2.25]) {
    screw(root, p, x, -.007, z, .071);
    box(root, p.inset, .54, .20, .48, x * .95, -.83, z * .88, .07);
  }
  const trace = (w: number, d: number, x: number, z: number) => box(root, p.trace, w, .007, d, x, .014, z, .003);
  for (const x of [-3.36, 3.36]) {
    trace(.021, 3.73, x, 0);
    for (const z of [-1.58, 0, 1.58]) disk(root, p.steel, .032, .006, x, .021, z, 12);
  }
  for (const n of [-1, 0, 1]) {
    trace(6.5, .015, 0, n * .077 - .02);
    for (const x of [-2.18, 0, 2.18]) disk(root, p.trace, .034, .008, x + n * .071, .025, n * .077, 12);
  }
  for (let n = 0; n < 11; n++) {
    box(root, p.inset, .075, .067, .016, 1.62 + n * .15, -.255, 2.508, .01);
    box(root, p.inset, .016, .065, .07, 3.954, -.254, 1.24 - n * .17, .01);
  }
  const badge = box(root, p.inset, 2.06, .22, .029, -1.97, -.25, 2.51, .02);
  badge.castShadow = false;
  insert(root, new T.PlaneGeometry(1.85, .161), stencil('Underlock', 10, p.colors.cream), -1.97, -.25, 2.53).castShadow = false;
}

function pedestal(root: T.Group, p: Palette, occurrence: number, w = 1.22, depth = 1.05) {
  box(root, p.case, w + .095, .175, depth + .095, 0, .085, 0, .10);
  box(root, p.edge, w, .070, depth, 0, .181, 0, .07);
  box(root, p.dark, w - .055, .042, depth - .055, 0, .230, 0, .04);
  for (const x of [-w / 2 + .09, w / 2 - .09]) {
    for (const z of [-depth / 2 + .09, depth / 2 - .09]) screw(root, p, x, .251, z, .034);
  }
  // Position and count of the porcelain inlays distinguish repeated kinds without relying on hue.
  for (let n = 0; n < occurrence; n++) {
    box(root, p.mark, .039, .052, .018, (n - (occurrence - 1) / 2) * .069, .085, (depth + .095) / 2 + .005, .007);
  }
}

function buildPiece(part: Part, mesh: T.Group, p: Palette, occurrence: number): { draw: Draw; height: number } {
  // The public puzzle can name any color, but its materials stay in the workshop palette.
  const lightCap = occurrence % 2 === 1;
  const tint = paint(lightCap ? p.colors.oat : p.colors.blue, .39, .09);
  const engraving = lightCap ? p.dark : p.mark;
  const halo = new T.MeshBasicMaterial({ color: p.colors.gold, toneMapped: false, transparent: true, opacity: 0, depthWrite: false });
  const ring = insert(mesh, new T.RingGeometry(.72, .78, 48), halo, 0, .018, 0);
  ring.castShadow = false;
  ring.rotation.x = -Math.PI / 2;
  const feedback = (selected: boolean, reaction: number) => {
    ring.visible = selected || reaction > 0;
    ring.scale.setScalar(1 + reaction * .18);
    halo.color.copy(selected ? p.colors.gold : p.colors.blue);
    halo.opacity = selected ? .94 : reaction;
  };
  switch (part.kind) {
    case 'token': {
      pedestal(mesh, p, occurrence, 1.27, 1.03);
      disk(mesh, p.inset, .451, .112, 0, .278, 0, 44);
      disk(mesh, p.steel, .423, .037, 0, .35, 0, 44);
      const coin = new T.Group();
      mesh.add(coin);
      disk(coin, tint, .346, .170, 0, .106, 0, 56, .37);
      disk(coin, p.inset, .293, .017, 0, .199, 0, 48);
      disk(coin, tint, .257, .020, 0, .211, 0, 48);
      if (lightCap) {
        disk(coin, engraving, .097, .018, 0, .230, 0, 32);
        disk(coin, tint, .047, .020, 0, .241, 0, 24);
      } else {
        box(coin, engraving, .159, .018, .159, 0, .230, 0, .016).rotation.y = Math.PI / 4;
      }
      for (let n = 0; n < 12; n++) {
        const a = n * Math.PI / 6;
        disk(coin, engraving, .011, .008, Math.cos(a) * .315, .192, Math.sin(a) * .315, 8);
      }
      return { height: .58, draw(value, selected, press, reaction) {
        coin.position.y = .355 - Math.min(1.55, value) * .12 - press * .14;
        feedback(selected, reaction);
      } };
    }
    case 'button': {
      pedestal(mesh, p, occurrence);
      disk(mesh, p.steel, .469, .112, 0, .312, 0, 8, .50);
      disk(mesh, p.inset, .375, .074, 0, .389, 0, 32);
      const head = new T.Group();
      mesh.add(head);
      disk(head, tint, .329, .178, 0, .090, 0, 32, .351);
      const cap = disk(head, tint, .288, .036, 0, .186, 0, 32);
      cap.castShadow = false;
      for (let n = -1; n <= 1; n++) box(head, engraving, .055, .01, .19 - Math.abs(n) * .04, n * .092, .21, 0, .004);
      return { height: .58, draw(value, selected, press, reaction) {
        head.position.y = .398 - Math.min(1.7, value) * .08 - press * .15;
        feedback(selected, reaction);
      } };
    }
    case 'lever': {
      pedestal(mesh, p, occurrence);
      box(mesh, p.inset, .82, .115, .35, 0, .301, 0, .05);
      box(mesh, p.steel, .85, .054, .062, 0, .37, -.23, .017);
      box(mesh, p.steel, .85, .054, .062, 0, .37, .23, .017);
      const assembly = new T.Group();
      assembly.position.y = .36;
      mesh.add(assembly);
      const axle = disk(assembly, p.edge, .16, .36, 0, .033, 0, 20);
      axle.rotation.x = Math.PI / 2;
      disk(assembly, p.steel, .065, .52, 0, .328, 0, 14);
      const grip = box(assembly, tint, .24, .24, .50, 0, .62, 0, .075);
      grip.rotation.y = .15;
      box(assembly, engraving, .10, .029, .26, 0, .75, 0, .01);
      return { height: .67, draw(value, selected, press, reaction) {
        assembly.rotation.z = -.52 + Math.min(2, value) * .73 + press * .22;
        feedback(selected, reaction);
      } };
    }
    case 'light': {
      pedestal(mesh, p, occurrence, 1.15, .98);
      disk(mesh, p.steel, .410, .12, 0, .309, 0, 12, .445);
      disk(mesh, p.dark, .355, .215, 0, .426, 0, 32);
      const lens = paint(p.colors.deep, .24, .11);
      lens.emissive.copy(p.colors.mist);
      insert(mesh, new T.SphereGeometry(.30, 28, 12, 0, 2 * Math.PI, 0, Math.PI / 2), lens, 0, .50, 0);
      for (let i = 0; i < 3; i++) {
        box(mesh, p.steel, .302, .02, .037, 0, .54 + i * .099, .296 - i * .041, .01);
      }
      return { height: .66, draw(value, selected, _press, reaction) {
        lens.color.copy(p.colors.deep).lerp(p.colors.mist, value / 3);
        lens.emissiveIntensity = value * .19;
        feedback(selected, reaction);
      } };
    }
    case 'slot': {
      pedestal(mesh, p, occurrence, 1.25, 1.13);
      box(mesh, p.steel, 1.04, .060, .66, 0, .307, 0, .11);
      box(mesh, p.inset, .85, .057, .488, 0, .335, 0, .095);
      const occupancy = Array.from({ length: 3 }, (_, i) => {
        const material = paint(p.colors.mist, .31, .12);
        material.emissive.copy(p.colors.mist);
        material.emissiveIntensity = .16;
        return box(mesh, material, .201, .065, .32, (i - 1) * .23, .369, 0, .04);
      });
      return { height: .38, draw(value, selected, _press, reaction) {
        occupancy.forEach((cell, index) => { cell.visible = value > index + .3; });
        feedback(selected, reaction);
      } };
    }
    case 'gate': {
      pedestal(mesh, p, occurrence, 1.32, 1.05);
      box(mesh, p.cover, 1.07, .091, .58, 0, .301, 0, .049);
      for (const sign of [-1, 1]) {
        box(mesh, p.steel, .191, 1.07, .32, sign * .548, .795, 0, .057);
        box(mesh, p.edge, .059, .83, .076, sign * .548, .789, .184, .028);
        for (const y of [.47, 1.08]) disk(mesh, p.mark, .026, .027, sign * .548, y, .176, 10).rotation.x = Math.PI / 2;
      }
      box(mesh, p.case, 1.33, .30, .48, 0, 1.307, 0, .092);
      const beacon = paint(p.colors.deep, .39, .10);
      beacon.emissive.copy(p.colors.mist);
      box(mesh, beacon, .55, .052, .028, 0, 1.31, .251, .015);
      const slab = new T.Group();
      mesh.add(slab);
      box(slab, p.cover, .899, .80, .165, 0, .72, 0, .041);
      for (let index = 0; index < 5; index++) box(slab, index % 2 ? p.dark : p.edge, .82, .055, .03, 0, .42 + index * .148, .092, .009);
      const tab = box(slab, tint, .224, .176, .04, 0, .73, .109, .026);
      tab.rotation.z = Math.PI / 4;
      box(slab, engraving, .093, .093, .040, 0, .73, .132, .020).rotation.z = Math.PI / 4;
      return { height: .77, draw(value, selected, press, reaction) {
        const open = Math.min(1, value);
        slab.position.y = open * .74;
        slab.scale.y = 1 - open * .24;
        beacon.emissiveIntensity = .06 + open * .65 + press * .4;
        feedback(selected, reaction);
      } };
    }
  }
}

type RendererOptions = {
  scene: Scene;
  container: HTMLDivElement;
  canvas: HTMLCanvasElement;
  labels: Map<string, HTMLDivElement>;
  anchors: Map<string, HTMLDivElement>;
  onPick: (id: string) => void;
};

export function drawMachine({ scene, container, canvas, labels, anchors, onPick }: RendererOptions) {
  const colors = readColors();
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' });
  if (!context) throw new Error('WebGL 2 unavailable');
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setClearColor(colors.mist, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.65));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .94;
  const world = new T.Scene();
  const tabletop = new T.OrthographicCamera(-1, 1, 1, -1, .1, 60);
  const firstPerson = new T.PerspectiveCamera(30, 1, .1, 60);
  let camera: T.OrthographicCamera | T.PerspectiveCamera = tabletop;
  const body = new T.Group();
  world.add(body);
  const paletteSet = palette(colors);
  const style = sceneStyle(scene);
  deck(body, paletteSet, style);
  const resource = new Set<T.Material>();
  const shadowAlpha = document.createElement('canvas');
  shadowAlpha.width = shadowAlpha.height = 128;
  const shadow2d = shadowAlpha.getContext('2d');
  if (shadow2d) {
    const rgb = colors.ink.getStyle().slice(4, -1);
    const pen = shadow2d.createRadialGradient(64, 64, 24, 64, 64, 64);
    pen.addColorStop(0, `rgba(${rgb}, .31)`);
    pen.addColorStop(.60, `rgba(${rgb}, .18)`);
    pen.addColorStop(1, `rgba(${rgb}, 0)`);
    shadow2d.fillStyle = pen;
    shadow2d.fillRect(0, 0, 128, 128);
  }
  const shadowTexture = new T.CanvasTexture(shadowAlpha);
  shadowTexture.colorSpace = T.SRGBColorSpace;
  const ambientShadow = insert(body, new T.PlaneGeometry(10.9, 7.5), new T.MeshBasicMaterial({
    map: shadowTexture, depthWrite: false, transparent: true, toneMapped: false,
  }), .10, -.943, .20);
  ambientShadow.rotation.x = -Math.PI / 2;
  ambientShadow.castShadow = false;
  const key = new T.DirectionalLight(colors.cream, 2.6);
  key.position.set(-4, 8, 6);
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -6.5, right: 6.5, top: 6, bottom: -6, near: .2, far: 24 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -.0001;
  key.shadow.normalBias = .029;
  const rim = new T.DirectionalLight(colors.oat, .90);
  rim.position.set(6, 4, -5.5);
  const fill = new T.DirectionalLight(colors.mist, .72);
  fill.position.set(5, 2, 7);
  world.add(key, rim, fill, new T.HemisphereLight(colors.mist, colors.muted, 1.38));

  const interactive = new Set(scene.actions.map(action => action.partId));
  const targets: T.Mesh[] = [];
  const pickMaterial = new T.MeshBasicMaterial({ visible: false });
  resource.add(pickMaterial);
  const occurrences = new Map<Part['kind'], number>();
  const pieces: Piece[] = fitPositions(scene.parts, style).map(({ part, x, z }) => {
    const root = new T.Group();
    body.add(root);
    root.position.set(x, 0, z);
    const occurrence = occurrences.get(part.kind) ?? 0;
    occurrences.set(part.kind, occurrence + 1);
    const { draw, height } = buildPiece(part, root, paletteSet, occurrence);
    const target = insert(root, new T.BoxGeometry(1.12, part.kind === 'gate' ? 1.32 : part.kind === 'lever' ? 1.02 : .78, .85), pickMaterial, 0, height * .67, 0);
    target.castShadow = target.receiveShadow = false;
    target.userData.partId = part.id;
    if (interactive.has(part.id)) targets.push(target);
    const label = z < -.35 ? new T.Vector3(x, height + .34, z - .43) : new T.Vector3(x, .16, z + .63);
    return { id: part.id, root, draw, label, center: new T.Vector3(x, height * .70, z), value: 0, from: 0, to: 0 };
  });

  const ray = new T.Raycaster(), pointer = new T.Vector2(), temp = new T.Vector3();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let allowActions = true, clicked = '', hovered = '', width = 1, height = 1, activeFrame = 0, started = 0;
  let actionCue: BenchActionCue | undefined;
  let pressedAt = -Infinity;
  let pointerDown: { x: number; y: number; id: number } | null = null;
  let disposed = false;
  let expanded = false, spread = 0, spreadFrom = 0, spreadAt = -Infinity, fittedZoom = 1;
  const lean = new T.Vector2(), targetLean = new T.Vector2();

  function updateAnchor(node: HTMLDivElement | undefined, location: T.Vector3, piece: Piece) {
    if (!node) return;
    temp.set(location.x + piece.root.position.x - piece.center.x, location.y + piece.root.position.y,
      location.z + piece.root.position.z - piece.center.z);
    temp.applyMatrix4(body.matrixWorld).project(camera);
    node.style.left = (1 + temp.x) * width / 2 + 'px';
    node.style.top = (1 - temp.y) * height / 2 + 'px';
  }

  function render(now: number) {
    activeFrame = 0;
    if (disposed) return;
    const elapsed = Math.max(0, now - started);
    const progress = reduced.matches ? 1 : 1 - Math.pow(1 - Math.min(1, elapsed / 250), 3);
    const reaction = reduced.matches ? 0 : Math.max(0, 1 - elapsed / 440);
    const tapPhase = reduced.matches ? 1 : Math.min(1, Math.max(0, now - pressedAt) / 220);
    const press = tapPhase < 1 ? Math.sin(tapPhase * Math.PI) : 0;
    const spreadPhase = reduced.matches ? 1 : Math.min(1, Math.max(0, now - spreadAt) / 260);
    spread = T.MathUtils.lerp(spreadFrom, Number(expanded), spreadPhase * spreadPhase * (3 - 2 * spreadPhase));
    if (reduced.matches) lean.set(0, 0);
    else if (lean.distanceTo(targetLean) < .001) lean.copy(targetLean);
    else lean.lerp(targetLean, .23);
    body.rotation.set(lean.y, lean.x, 0);
    const zoom = fittedZoom * (1 - spread * .11);
    if (camera.zoom !== zoom) {camera.zoom = zoom; camera.updateProjectionMatrix();}
    for (const piece of pieces) {
      piece.root.position.set(piece.center.x * (1 + spread * .16), spread * (.38 + Math.abs(piece.center.z) * .15),
        piece.center.z * (1 + spread * .17));
      const active = piece.id === clicked;
      const pressed = piece.id === actionCue?.partId ? press : 0;
      piece.value = piece.from + (piece.to - piece.from) * progress;
      piece.draw(piece.value, active, pressed, Math.max(pressed, piece.to === piece.from ? 0 : reaction));
      labels.get(piece.id)?.classList.toggle('active', active);
      labels.get(piece.id)?.classList.toggle('hovered', !active && piece.id === hovered);
    }
    body.updateMatrixWorld(true);
    for (const piece of pieces) {
      updateAnchor(labels.get(piece.id), piece.label, piece);
      updateAnchor(anchors.get(piece.id), piece.center, piece);
    }
    renderer.render(world, camera);
    if (tapPhase < 1 || spreadPhase < 1 || (!reduced.matches && !lean.equals(targetLean)) ||
      (reaction > 0 && pieces.some(piece => piece.to !== piece.from))) schedule();
  }

  function schedule() {
    if (!activeFrame && !disposed) activeFrame = requestAnimationFrame(render);
  }

  function resize() {
    const size = container.getBoundingClientRect();
    if (!size.width || !size.height) return;
    width = size.width; height = size.height;
    const aspect = width / height;
    if (camera === firstPerson) {
      firstPerson.aspect = aspect;
      firstPerson.position.set(2.65, 3.7, 9.8);
    } else {
      tabletop.left = -aspect; tabletop.right = aspect;
      tabletop.position.set(width > 560 ? 5.1 : 4.1, 7.0, 11);
    }
    camera.lookAt(0, width > 560 ? -.08 : .20, 0);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    let scale = 1;
    // Fit the deck and the tops of actual parts, not a phantom tall gate at every corner.
    const extents = pieces.map(p => p.label);
    for (const x of [-4, 4]) for (const y of [-.83, .03]) for (const z of [-2.55, 2.55]) {
      extents.push(new T.Vector3(x, y, z));
    }
    for (const location of extents) {
      temp.copy(location).project(camera);
      scale = Math.max(scale, Math.abs(temp.x) / .93, Math.abs(temp.y) / (width <= 560 ? .82 : .77));
    }
    fittedZoom = 1 / scale;
    camera.zoom = fittedZoom;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    schedule();
  }

  function pick(event: PointerEvent): string {
    if (!allowActions) return '';
    const bounds = canvas.getBoundingClientRect();
    pointer.set((event.clientX - bounds.left) * 2 / bounds.width - 1, 1 - (event.clientY - bounds.top) * 2 / bounds.height);
    ray.setFromCamera(pointer, camera);
    const intersection = ray.intersectObjects(targets, false)[0];
    return intersection?.object.userData.partId || '';
  }

  function move(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    const next = pick(event);
    if (allowActions && event.pointerType === 'mouse' && !reduced.matches) {
      targetLean.set(pointer.x * .022, pointer.y * -.014);
      schedule();
    }
    if (next !== hovered) {
      hovered = next;
      canvas.style.cursor = hovered ? 'pointer' : '';
      schedule();
    }
  }
  function leave() { hovered = ''; pointerDown = null; targetLean.set(0, 0); canvas.style.cursor = ''; schedule(); }
  function down(event: PointerEvent) {
    if (event.isPrimary && event.button === 0) pointerDown = { x: event.clientX, y: event.clientY, id: event.pointerId };
  }
  function up(event: PointerEvent) {
    const start = pointerDown;
    pointerDown = null;
    if (!start || start.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) return;
    const target = pick(event);
    if (target) onPick(target);
  }

  const observer = new ResizeObserver(resize);
  observer.observe(container);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('pointercancel', leave);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointerup', up);
  reduced.addEventListener('change', leave);
  resize();
  return {
    setExpanded(next: boolean) {
      if (next === expanded) return;
      spreadFrom = spread;
      spreadAt = performance.now();
      expanded = next;
      schedule();
    },
    setView(view: BenchView) {
      const next = view === 'first-person' ? firstPerson : tabletop;
      if (camera === next) return;
      camera = next;
      leave();
      resize();
    },
    update(signals: Record<string, number>, activePart: string | null, enabled: boolean, cue?: BenchActionCue) {
      clicked = activePart ?? '';
      allowActions = enabled;
      if (cue && cue.id !== actionCue?.id) pressedAt = performance.now();
      if (!cue) pressedAt = -Infinity;
      actionCue = cue;
      if (!enabled) {
        hovered = '';
        canvas.style.cursor = '';
      }
      if (pieces.some(piece => piece.to !== (signals[piece.id] ?? 0))) {
        started = performance.now();
        for (const piece of pieces) {
          piece.from = piece.value;
          piece.to = signals[piece.id] ?? 0;
        }
      }
      schedule();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(activeFrame);
      observer.disconnect();
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('pointercancel', leave);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointerup', up);
      reduced.removeEventListener('change', leave);
      world.traverse(object => {
        if (object instanceof T.Mesh) {
          object.geometry.dispose();
          if (object.material instanceof T.Material) resource.add(object.material);
        }
      });
      for (const material of resource) {
        if ('map' in material && material.map instanceof T.Texture) material.map.dispose();
        material.dispose();
      }
      key.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
