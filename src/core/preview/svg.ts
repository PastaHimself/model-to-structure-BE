import { M2SError } from '../diagnostics.js';
import type { Vec3 } from '../types.js';
import { shadeColor } from './colors.js';
import {
  getPreviewCell,
  previewIndexForPosition,
  selectedPreviewConflicts,
} from './model.js';
import type {
  CanonicalPreviewView,
  PreviewCell,
  PreviewModel,
} from './types.js';

const COS_30 = Math.sqrt(3) / 2;
const SIN_30 = 0.5;
const SVG_STYLE = [
  '.preview-cell{stroke:none}',
  '.preview-grid-line{stroke:#64748b;stroke-width:.55;opacity:.38;fill:none}',
  '.preview-bounding-box{stroke:#0f172a;stroke-width:1.25;fill:none;stroke-dasharray:5 3}',
  '.preview-ground{stroke:#16803c;stroke-width:1.5;fill:none;stroke-dasharray:7 3}',
  '.preview-anchor{stroke:#dc2626;stroke-width:1.5;fill:#fff7ed;fill-opacity:.9}',
  '.preview-anchor-line{stroke:#dc2626;stroke-width:1;fill:none}',
  '.preview-conflict{stroke:#c026d3;stroke-width:2;fill:#fae8ff;fill-opacity:.35}',
].join('');

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Projection {
  readonly view: CanonicalPreviewView;
  readonly width: number;
  readonly height: number;
  readonly cellSize: number;
  readonly padding: number;
  point(x: number, y: number, z: number): Point;
  center(cell: PreviewCell): Point;
  depth(cell: PreviewCell): number;
  cell(cell: PreviewCell): string;
}

export interface PreviewViewSettings {
  readonly view?: CanonicalPreviewView;
  readonly layer?: number;
}

function dimensions(model: PreviewModel): readonly [number, number, number] {
  return model.size;
}

function number(value: number): string {
  if (!Number.isFinite(value)) throw new M2SError('PREVIEW_GEOMETRY_INVALID', 'Preview geometry is not finite');
  return String(Number(value.toFixed(4)));
}

function pointString(point: Point): string {
  return `${number(point.x)},${number(point.y)}`;
}

function pointsString(points: readonly Point[]): string {
  return points.map(pointString).join(' ');
}

export function escapePreviewXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cellAttributes(cell: PreviewCell): string {
  return [
    `data-cell-index="${cell.index}"`,
    `data-index="${cell.index}"`,
    `data-zyx-index="${cell.index}"`,
    `data-position="${cell.x},${cell.y},${cell.z}"`,
    `data-x="${cell.x}"`,
    `data-y="${cell.y}"`,
    `data-z="${cell.z}"`,
    `data-primary-index="${cell.primaryIndex}"`,
    `data-secondary-index="${cell.secondaryIndex}"`,
    `data-palette-index="${cell.paletteIndex}"`,
    `data-block="${escapePreviewXml(cell.blockName ?? '')}"`,
    `data-color="${escapePreviewXml(cell.color)}"`,
    `data-transparent="${cell.transparent}"`,
    `data-air="${cell.air}"`,
    `data-conflict="${cell.conflict}"`,
    `data-block-layer="${cell.primaryIndex < 0 && cell.secondaryIndex < 0 ? 'none' : cell.primaryIndex >= 0 ? cell.secondaryIndex >= 0 ? 'primary+secondary' : 'primary' : 'secondary'}"`,
  ].join(' ');
}

function cellClass(cell: PreviewCell): string {
  return `preview-cell${cell.transparent ? ' preview-cell--transparent' : cell.air ? ' preview-cell--air' : ' preview-cell--occupied'}`;
}

function fillAttributes(cell: PreviewCell, color: string = cell.color): string {
  const opacity = cell.transparent ? '0' : cell.air ? '0.24' : '1';
  return `fill="${escapePreviewXml(color)}" fill-opacity="${opacity}"`;
}

function line(
  from: Point,
  to: Point,
  className: string,
  attributes = '',
): string {
  return `<line class="${className}" x1="${number(from.x)}" y1="${number(from.y)}" x2="${number(to.x)}" y2="${number(to.y)}"${attributes}/>`;
}

function makeProjection(model: PreviewModel, view: CanonicalPreviewView): Projection {
  const [sizeX, sizeY, sizeZ] = dimensions(model);
  const { cellSize, padding } = model.options;
  const rawIsometric = (x: number, y: number, z: number): Point => ({
    x: (x - z) * COS_30 * cellSize,
    y: (x + z) * SIN_30 * cellSize - y * cellSize,
  });
  let offsetX = padding;
  let offsetY = padding;
  let width: number;
  let height: number;
  if (view === 'isometric') {
    const corners: Point[] = [];
    for (const x of [0, sizeX]) {
      for (const y of [0, sizeY]) {
        for (const z of [0, sizeZ]) corners.push(rawIsometric(x, y, z));
      }
    }
    const xs = corners.map((point) => point.x);
    const ys = corners.map((point) => point.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    offsetX = padding - minX;
    offsetY = padding - minY;
    width = maxX - minX + padding * 2;
    height = maxY - minY + padding * 2;
  } else if (view === 'top' || view === 'layer') {
    width = sizeX * cellSize + padding * 2;
    height = sizeZ * cellSize + padding * 2;
  } else if (view === 'front') {
    width = sizeX * cellSize + padding * 2;
    height = sizeY * cellSize + padding * 2;
  } else {
    width = sizeZ * cellSize + padding * 2;
    height = sizeY * cellSize + padding * 2;
  }

  const point = (x: number, y: number, z: number): Point => {
    if (view === 'isometric') {
      const raw = rawIsometric(x, y, z);
      return { x: raw.x + offsetX, y: raw.y + offsetY };
    }
    if (view === 'top' || view === 'layer') {
      return { x: padding + x * cellSize, y: padding + z * cellSize };
    }
    if (view === 'front') {
      return { x: padding + x * cellSize, y: padding + (sizeY - y) * cellSize };
    }
    return { x: padding + z * cellSize, y: padding + (sizeY - y) * cellSize };
  };
  const center = (cell: PreviewCell): Point => {
    if (view === 'top' || view === 'layer') return point(cell.x + 0.5, cell.y, cell.z + 0.5);
    if (view === 'front') return point(cell.x + 0.5, cell.y + 0.5, cell.z);
    if (view === 'side') return point(cell.x, cell.y + 0.5, cell.z + 0.5);
    return point(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5);
  };
  const depth = (cell: PreviewCell): number => {
    switch (view) {
      case 'top': return cell.y;
      case 'front': return cell.z;
      case 'side': return cell.x;
      case 'layer': return 0;
      case 'isometric': return cell.x + cell.y + cell.z;
    }
  };
  const cell = (item: PreviewCell): string => {
    const attributes = cellAttributes(item);
    const className = cellClass(item);
    if (view === 'isometric') {
      const top = [
        point(item.x, item.y + 1, item.z),
        point(item.x + 1, item.y + 1, item.z),
        point(item.x + 1, item.y + 1, item.z + 1),
        point(item.x, item.y + 1, item.z + 1),
      ];
      const left = [
        point(item.x, item.y + 1, item.z + 1),
        point(item.x + 1, item.y + 1, item.z + 1),
        point(item.x + 1, item.y, item.z + 1),
        point(item.x, item.y, item.z + 1),
      ];
      const right = [
        point(item.x + 1, item.y + 1, item.z),
        point(item.x + 1, item.y + 1, item.z + 1),
        point(item.x + 1, item.y, item.z + 1),
        point(item.x + 1, item.y, item.z),
      ];
      const face = (name: string, vertices: readonly Point[], color: string): string => (
        `<polygon class="preview-face preview-face--${name}" data-face="${name}" points="${pointsString(vertices)}" ${fillAttributes(item, color)}/>`
      );
      // Untouched cells remain addressable without emitting three invisible faces.
      const faces = item.transparent
        ? face('top', top, 'transparent')
        : face('left', left, shadeColor(item.color, 0.68))
          + face('right', right, shadeColor(item.color, 0.82))
          + face('top', top, item.color);
      const screen = center(item);
      return `<g class="${className}" ${attributes} data-screen-x="${number(screen.x)}" data-screen-y="${number(screen.y)}">${faces}</g>`;
    }
    const upperLeft = view === 'front' || view === 'side'
      ? point(item.x, item.y + 1, item.z)
      : point(item.x, item.y, item.z);
    return `<rect class="${className}" ${attributes} x="${number(upperLeft.x)}" y="${number(upperLeft.y)}" width="${number(cellSize)}" height="${number(cellSize)}" data-screen-x="${number(upperLeft.x)}" data-screen-y="${number(upperLeft.y)}" ${fillAttributes(item)}/>`;
  };
  return { view, width, height, cellSize, padding, point, center, depth, cell };
}

function orderedCells(model: PreviewModel, projection: Projection, layer: number): PreviewCell[] {
  const volume = model.primary.length;
  const selected: { readonly cell: PreviewCell; readonly depth: number }[] = [];
  for (let index = 0; index < volume; index += 1) {
    const cell = getPreviewCell(model, index);
    if (projection.view === 'layer' && cell.y !== layer) continue;
    if (model.options.layerFilter && cell.y !== layer) continue;
    selected.push({ cell, depth: projection.depth(cell) });
  }
  selected.sort((left, right) => left.depth - right.depth || left.cell.index - right.cell.index);
  return selected.map((entry) => entry.cell);
}

function gridSvg(model: PreviewModel, projection: Projection, layer: number): string {
  if (!model.options.grid) return '';
  const [sizeX, sizeY, sizeZ] = dimensions(model);
  const lines: string[] = [];
  const add = (from: Point, to: Point, axis: string, value: number): void => {
    lines.push(line(from, to, 'preview-grid-line', ` data-grid-axis="${axis}" data-grid-value="${value}"`));
  };
  if (projection.view === 'top' || projection.view === 'layer') {
    for (let x = 0; x <= sizeX; x += 1) add(projection.point(x, layer, 0), projection.point(x, layer, sizeZ), 'x', x);
    for (let z = 0; z <= sizeZ; z += 1) add(projection.point(0, layer, z), projection.point(sizeX, layer, z), 'z', z);
  } else if (projection.view === 'front') {
    for (let x = 0; x <= sizeX; x += 1) add(projection.point(x, 0, 0), projection.point(x, sizeY, 0), 'x', x);
    for (let y = 0; y <= sizeY; y += 1) add(projection.point(0, y, 0), projection.point(sizeX, y, 0), 'y', y);
  } else if (projection.view === 'side') {
    for (let z = 0; z <= sizeZ; z += 1) add(projection.point(0, 0, z), projection.point(0, sizeY, z), 'z', z);
    for (let y = 0; y <= sizeY; y += 1) add(projection.point(0, y, 0), projection.point(0, y, sizeZ), 'y', y);
  } else {
    for (let x = 0; x <= sizeX; x += 1) add(projection.point(x, 0, 0), projection.point(x, 0, sizeZ), 'x', x);
    for (let z = 0; z <= sizeZ; z += 1) add(projection.point(0, 0, z), projection.point(sizeX, 0, z), 'z', z);
  }
  return `<g id="preview-grid" data-overlay="grid">${lines.join('')}</g>`;
}

function boundingBoxSvg(model: PreviewModel, projection: Projection, layer: number): string {
  if (!model.options.boundingBox) return '';
  const [sizeX, sizeY, sizeZ] = dimensions(model);
  const attributes = `data-min="0,0,0" data-max="${sizeX},${sizeY},${sizeZ}"`;
  if (projection.view !== 'isometric') {
    const upperLeft = projection.view === 'front' || projection.view === 'side'
      ? projection.point(0, sizeY, 0)
      : projection.point(0, layer, 0);
    const width = (projection.view === 'side' ? sizeZ : sizeX) * projection.cellSize;
    const height = (projection.view === 'top' || projection.view === 'layer' ? sizeZ : sizeY) * projection.cellSize;
    return `<g id="preview-bounding-box" data-overlay="bounding-box" ${attributes}><rect class="preview-bounding-box" data-bounding-box="true" x="${number(upperLeft.x)}" y="${number(upperLeft.y)}" width="${number(width)}" height="${number(height)}"/></g>`;
  }
  const edges: readonly (readonly [Vec3, Vec3])[] = [
    [[0, 0, 0], [sizeX, 0, 0]], [[0, 0, 0], [0, sizeY, 0]], [[0, 0, 0], [0, 0, sizeZ]],
    [[sizeX, sizeY, 0], [sizeX, 0, 0]], [[sizeX, sizeY, 0], [0, sizeY, 0]], [[sizeX, sizeY, 0], [sizeX, sizeY, sizeZ]],
    [[0, sizeY, sizeZ], [0, 0, sizeZ]], [[0, sizeY, sizeZ], [0, sizeY, 0]], [[0, sizeY, sizeZ], [sizeX, sizeY, sizeZ]],
    [[sizeX, 0, sizeZ], [0, 0, sizeZ]], [[sizeX, 0, sizeZ], [sizeX, sizeY, sizeZ]], [[sizeX, 0, sizeZ], [sizeX, 0, 0]],
  ];
  const lines = edges.map(([from, to], index) => line(
    projection.point(...from),
    projection.point(...to),
    'preview-bounding-box',
    ` data-bounding-box-edge="${index}"`,
  ));
  return `<g id="preview-bounding-box" data-overlay="bounding-box" ${attributes}>${lines.join('')}</g>`;
}

function groundSvg(model: PreviewModel, projection: Projection, layer: number): string {
  if (!model.options.ground) return '';
  const [sizeX, , sizeZ] = dimensions(model);
  const level = model.options.groundLevel;
  const attributes = `data-ground-level="${level}"`;
  if (projection.view === 'isometric') {
    const points = [
      projection.point(0, level, 0),
      projection.point(sizeX, level, 0),
      projection.point(sizeX, level, sizeZ),
      projection.point(0, level, sizeZ),
    ];
    return `<g id="preview-ground" data-overlay="ground" ${attributes}><polygon class="preview-ground" data-ground="${level}" points="${pointsString(points)}"/></g>`;
  }
  if (projection.view === 'top' || projection.view === 'layer') {
    const upperLeft = projection.point(0, layer, 0);
    return `<g id="preview-ground" data-overlay="ground" ${attributes}><rect class="preview-ground" data-ground="${level}" x="${number(upperLeft.x)}" y="${number(upperLeft.y)}" width="${number(sizeX * projection.cellSize)}" height="${number(sizeZ * projection.cellSize)}"/></g>`;
  }
  const to = projection.view === 'front'
    ? projection.point(sizeX, level, 0)
    : projection.point(0, level, sizeZ);
  return `<g id="preview-ground" data-overlay="ground" ${attributes}>${line(projection.point(0, level, 0), to, 'preview-ground', ` data-ground="${level}"`)}</g>`;
}

function anchorSvg(model: PreviewModel, projection: Projection): string {
  if (!model.options.anchor) return '';
  const [x, y, z] = model.options.anchorPosition;
  const center = projection.point(x, y, z);
  const radius = Math.max(3, projection.cellSize * 0.18);
  const attributes = `data-anchor="${number(x)},${number(y)},${number(z)}"`;
  return `<g id="preview-anchor" data-overlay="anchor" ${attributes}><circle class="preview-anchor" cx="${number(center.x)}" cy="${number(center.y)}" r="${number(radius)}" ${attributes}/>${line({ x: center.x - radius * 1.5, y: center.y }, { x: center.x + radius * 1.5, y: center.y }, 'preview-anchor-line')}${line({ x: center.x, y: center.y - radius * 1.5 }, { x: center.x, y: center.y + radius * 1.5 }, 'preview-anchor-line')}</g>`;
}

function conflictSvg(model: PreviewModel, projection: Projection): string {
  const conflicts = selectedPreviewConflicts(model);
  if (conflicts.length === 0) return '';
  const markers = conflicts.map((conflict) => {
    const cell = getPreviewCell(model, conflict.index);
    const center = projection.center(cell);
    const radius = Math.max(4, projection.cellSize * 0.22);
    return `<circle class="preview-conflict" data-conflict-index="${conflict.index}" data-position="${cell.x},${cell.y},${cell.z}" cx="${number(center.x)}" cy="${number(center.y)}" r="${number(radius)}"><title>Conflict at ${cell.x},${cell.y},${cell.z}</title></circle>`;
  });
  return `<g id="preview-conflicts" data-overlay="conflicts" data-conflict-count="${conflicts.length}">${markers.join('')}</g>`;
}

/** Render an already decoded model. The public facade supplies binary input. */
export function renderModelSvg(model: PreviewModel, settings: PreviewViewSettings = {}): string {
  const view = settings.view ?? model.options.view;
  const layer = settings.layer ?? model.options.layer;
  const [sizeX, sizeY, sizeZ] = dimensions(model);
  if (!Number.isInteger(layer) || layer < 0 || layer >= sizeY) {
    throw new M2SError('PREVIEW_LAYER_INVALID', 'Preview layer is outside the structure Y dimension');
  }
  const projection = makeProjection(model, view);
  const cells = orderedCells(model, projection, layer);
  const cellMarkup = cells.map((cell) => projection.cell(cell)).join('');
  const title = `${model.options.title} - ${view}`;
  const overlays = [
    boundingBoxSvg(model, projection, layer),
    groundSvg(model, projection, layer),
    anchorSvg(model, projection),
    conflictSvg(model, projection),
  ].join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${number(projection.width)}" height="${number(projection.height)}" viewBox="0 0 ${number(projection.width)} ${number(projection.height)}" role="img" aria-label="${escapePreviewXml(title)}" data-preview-view="${view}" data-view="${view}" data-layer="${layer}" data-size="${sizeX},${sizeY},${sizeZ}" data-index-order="ZYX" data-index-formula="(x*sizeY+y)*sizeZ+z" data-cell-count="${cells.length}" data-structure-cells="${model.primary.length}">`
    + `<title>${escapePreviewXml(title)}</title><desc>Z fastest, then Y, then X. Transparent -1 positions are retained. Local Y layer ${layer}.</desc><style>${SVG_STYLE}</style>`
    + gridSvg(model, projection, layer)
    + `<g id="preview-cells" data-view="${view}" data-cell-count="${cells.length}">${cellMarkup}</g>`
    + overlays
    + '</svg>';
}

/** Utility for consumers that need to annotate an SVG with a codec index. */
export function previewSvgIndex(model: PreviewModel, position: Vec3): number {
  const [x, y, z] = position;
  return previewIndexForPosition(model.size, x, y, z);
}
