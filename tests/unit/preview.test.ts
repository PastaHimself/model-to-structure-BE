import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { M2SError } from '../../src/core/diagnostics.js';
import { LIMITS } from '../../src/core/limits.js';
import {
  PREVIEW_BLOCK_COLORS,
  assertPreviewSize,
  colorForBlock,
  decodePreview,
  fallbackBlockColor,
  generatePreview,
  getPreviewCell,
  positionForIndex,
  renderPreviewHtml,
  renderPreviewLayerSvg,
  renderPreviewSvg,
  type PreviewData,
  type PreviewView,
} from '../../src/core/preview.js';
import {
  decodeStructure,
  encodeStructure,
  type BlockPermutation,
  type StructureData,
} from '../../src/core/structure/index.js';
import { makePreviewFixture, makePreviewFixtureBytes } from '../helpers/preview-fixtures.js';

const fixtureBytes = makePreviewFixtureBytes();
// Decode binary input independently before making any preview assertions.
const fixture = decodeStructure(fixtureBytes);
const officialBytes = new Uint8Array(readFileSync(new URL('../fixtures/house1.mcstructure', import.meta.url)));

function expectCode(operation: () => unknown, code: string): void {
  try {
    operation();
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(M2SError);
    expect((error as M2SError).code).toBe(code);
  }
}

function attribute(markup: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(markup);
  return match?.[1];
}

function rootTag(svg: string): string {
  const end = svg.indexOf('>');
  if (end < 0) throw new Error('SVG root tag is missing');
  return svg.slice(0, end + 1);
}

function cellTag(svg: string, index: number): string {
  const match = new RegExp(`<(?:rect|g)\\b[^>]*\\bdata-cell-index="${index}"[^>]*>`).exec(svg);
  if (match === null) throw new Error(`Missing SVG cell ${index}`);
  return match[0];
}

function cellIndexes(svg: string): number[] {
  return Array.from(svg.matchAll(/<(?:rect|g)\b[^>]*\bdata-cell-index="(\d+)"[^>]*>/g), (match) => Number(match[1]));
}

function permutationAt(structure: StructureData, index: number | undefined): BlockPermutation {
  if (index === undefined || index < 0) throw new Error('Expected an occupied palette position');
  const permutation = structure.palette[index];
  if (permutation === undefined) throw new Error('Missing decoded palette entry');
  return permutation;
}

function expectedPosition(size: StructureData['size'], index: number): readonly [number, number, number] {
  const [, sizeY, sizeZ] = size;
  return [Math.floor(index / (sizeY * sizeZ)), Math.floor(index / sizeZ) % sizeY, index % sizeZ];
}

function embeddedData(html: string): PreviewData {
  const match = /<script id="preview-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  if (match === null || match[1] === undefined) throw new Error('Embedded preview data is missing');
  const parsed = JSON.parse(match[1]) as unknown;
  return parsed as PreviewData;
}

describe('binary-driven offline previews', () => {
  it('preserves exact ZYX positions, material colors, and transparent -1 cells in top SVG', () => {
    const svg = renderPreviewSvg(fixtureBytes, { view: 'top', cellSize: 10, padding: 4 });
    expect(rootTag(svg)).toContain('data-view="top"');
    expect(rootTag(svg)).toContain('data-index-order="ZYX"');
    expect(rootTag(svg)).toContain('data-cell-count="8"');
    expect(rootTag(svg)).toContain('data-size="2,2,2"');

    for (let index = 0; index < fixture.primary.length; index += 1) {
      const tag = cellTag(svg, index);
      const [x, y, z] = expectedPosition(fixture.size, index);
      expect(attribute(tag, 'data-zyx-index')).toBe(String(index));
      expect(attribute(tag, 'data-position')).toBe(`${x},${y},${z}`);
      expect(attribute(tag, 'data-x')).toBe(String(x));
      expect(attribute(tag, 'data-y')).toBe(String(y));
      expect(attribute(tag, 'data-z')).toBe(String(z));
      const primary = fixture.primary[index];
      const secondary = fixture.secondary[index];
      const visible = (primary ?? -1) >= 0 ? primary : secondary;
      if (visible === undefined || visible < 0) {
        expect(attribute(tag, 'data-palette-index')).toBe('-1');
        expect(attribute(tag, 'data-transparent')).toBe('true');
        expect(attribute(tag, 'fill')).toBe('transparent');
        expect(attribute(tag, 'fill-opacity')).toBe('0');
      } else {
        const permutation = permutationAt(fixture, visible);
        expect(attribute(tag, 'data-block')).toBe(permutation.name);
        expect(attribute(tag, 'data-color')).toBe(colorForBlock(permutation));
        expect(attribute(tag, 'data-transparent')).toBe('false');
      }
    }

    // Top projection uses X across and Z down, with exact user-unit geometry.
    expect(attribute(cellTag(svg, 0), 'x')).toBe('4');
    expect(attribute(cellTag(svg, 0), 'y')).toBe('4');
    expect(attribute(cellTag(svg, 1), 'x')).toBe('4');
    expect(attribute(cellTag(svg, 1), 'y')).toBe('14');
    expect(attribute(cellTag(svg, 4), 'x')).toBe('14');
    expect(attribute(cellTag(svg, 4), 'y')).toBe('4');
    expect(positionForIndex(fixture.size, 7)).toEqual([1, 1, 1]);
  });

  it('renders front, side, isometric, and individual Y-layer view structures', () => {
    const front = renderPreviewSvg(fixtureBytes, 'front', { cellSize: 10, padding: 4 });
    expect(renderPreviewSvg(fixtureBytes, undefined, { view: 'front', cellSize: 10, padding: 4 })).toBe(front);
    expect(rootTag(front)).toContain('data-view="front"');
    expect(attribute(cellTag(front, 0), 'y')).toBe('14');
    expect(attribute(cellTag(front, 2), 'y')).toBe('4');

    const side = renderPreviewSvg(fixtureBytes, { view: 'side', cellSize: 10, padding: 4 });
    expect(rootTag(side)).toContain('data-view="side"');
    expect(attribute(cellTag(side, 1), 'x')).toBe('14');
    expect(attribute(cellTag(side, 1), 'y')).toBe('14');

    const isometric = renderPreviewSvg(fixtureBytes, { view: 'isometric', cellSize: 10, padding: 4 });
    expect(rootTag(isometric)).toContain('data-view="isometric"');
    expect(isometric).toContain('<polygon');
    expect(isometric).toContain('data-face="top"');
    expect(cellTag(isometric, 0)).toContain('data-cell-index="0"');
    expect(cellIndexes(isometric).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);

    const layerZero = renderPreviewLayerSvg(fixtureBytes, 0, { cellSize: 10, padding: 4 });
    const layerOne = renderPreviewLayerSvg(fixtureBytes, 1, { cellSize: 10, padding: 4 });
    expect(rootTag(layerZero)).toContain('data-view="layer"');
    expect(rootTag(layerZero)).toContain('data-layer="0"');
    expect(rootTag(layerOne)).toContain('data-layer="1"');
    expect(cellIndexes(layerZero)).toEqual([0, 1, 4, 5]);
    expect(cellIndexes(layerOne)).toEqual([2, 3, 6, 7]);
    expect(cellTag(layerOne, 6)).toContain('data-block-layer="secondary"');
  });

  it('adds deterministic grid, bounds, ground, anchor, and conflict overlays', () => {
    const svg = renderPreviewSvg(fixtureBytes, {
      view: 'isometric',
      grid: true,
      boundingBox: true,
      ground: 1,
      anchor: [1, 0, 1],
      conflicts: true,
    });
    expect(svg).toContain('id="preview-grid"');
    expect(svg).toContain('id="preview-bounding-box"');
    expect(svg).toContain('data-max="2,2,2"');
    expect(svg).toContain('id="preview-ground"');
    expect(svg).toContain('data-ground-level="1"');
    expect(svg).toContain('id="preview-anchor"');
    expect(svg).toContain('data-anchor="1,0,1"');
    expect(svg).toContain('id="preview-conflicts"');
    expect(svg).toContain('data-conflict-index="7"');
    expect(svg).toContain('data-conflict-count="1"');

    const explicit = renderPreviewSvg(fixtureBytes, { view: 'top', conflicts: [[0, 0, 0]] });
    expect(explicit).toContain('data-conflict-index="0"');
    expect(explicit).not.toContain('data-conflict-index="7"');
    const plain = renderPreviewSvg(fixtureBytes);
    expect(plain).not.toContain('id="preview-grid"');
    expect(plain).not.toContain('id="preview-bounding-box"');
    expect(plain).not.toContain('id="preview-anchor"');
  });

  it('decodes both layers, reports counts, and uses a repeatable documented custom fallback', () => {
    const model = decodePreview(fixtureBytes);
    expect(model.size).toEqual(fixture.size);
    expect(model.worldOrigin).toEqual(fixture.worldOrigin);
    expect([...model.primary]).toEqual([...fixture.primary]);
    expect([...model.secondary]).toEqual([...fixture.secondary]);
    expect(model.counts).toMatchObject({
      cells: 8,
      occupied: 6,
      written: 7,
      empty: 1,
      transparent: 1,
      explicitAir: 1,
      primary: 6,
      secondary: 2,
      primaryOccupied: 5,
      secondaryOccupied: 2,
      conflicts: 1,
    });
    expect(model.cells).toHaveLength(7);
    expect(model.layers).toMatchObject([
      { y: 0, cells: 4, occupied: 2, written: 3, empty: 1, explicitAir: 1 },
      { y: 1, cells: 4, occupied: 4, written: 4, empty: 0, explicitAir: 0 },
    ]);
    expect(getPreviewCell(model, 1)).toMatchObject({ paletteIndex: -1, color: 'transparent', transparent: true });
    expect(getPreviewCell(model, 5)).toMatchObject({ air: true, transparent: false });
    const secondaryOnly = getPreviewCell(model, 6);
    expect(secondaryOnly.primaryIndex).toBe(-1);
    expect(secondaryOnly.secondaryIndex).toBeGreaterThanOrEqual(0);

    const custom = model.palette.find((material) => material.name === 'example:custom');
    expect(custom).toBeDefined();
    if (custom === undefined) throw new Error('Missing custom material');
    expect(custom.fallback).toBe(true);
    expect(custom.color).toBe(fallbackBlockColor(custom.permutation));
    expect(custom.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(decodePreview(fixtureBytes).palette.find((material) => material.name === 'example:custom')?.color).toBe(custom.color);
    expect(PREVIEW_BLOCK_COLORS).not.toHaveProperty('minecraft:snow_block');
    expect(PREVIEW_BLOCK_COLORS['minecraft:snow']).toBe('#f4f8fb');
    expect(colorForBlock('minecraft:snow')).toBe('#f4f8fb');
    expect(colorForBlock('minecraft:purpur_block')).toBe('#a97bc2');
    expect(colorForBlock('minecraft:amethyst_block')).toBe('#9b7bd4');
    expect(colorForBlock('minecraft:mossy_stone_bricks')).toBe('#6f7f5f');
  });

  it('embeds standalone HTML data, legends, counts, layer filtering, and interaction controls', () => {
    const html = renderPreviewHtml(fixtureBytes, {
      view: 'layer',
      layer: 1,
      grid: true,
      boundingBox: true,
      ground: 0,
      anchor: [0, 0, 0],
      conflicts: true,
    });
    expect(html.startsWith('<!doctype html>')).toBe(true);
    for (const id of [
      'preview-view', 'preview-layer', 'preview-layer-filter', 'preview-grid',
      'preview-bounding-box', 'preview-ground', 'preview-anchor', 'preview-conflicts',
      'preview-zoom-in', 'preview-zoom-out', 'preview-reset', 'preview-legend', 'preview-counts',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('data-control="orbit"');
    expect(html).toContain('pointerdown');
    expect(html).toContain('pointermove');
    expect(html).toContain('wheel');
    expect(html).toContain('FNV-1a');
    expect(html).not.toContain('<script src');
    expect(html).not.toContain('<link');
    expect(html).not.toContain('fetch(');
    expect(html).not.toContain('XMLHttpRequest');
    expect(html).not.toContain('https://');
    const clientScript = /<script>([\s\S]*?)<\/script>/.exec(html);
    const clientSource = clientScript?.[1];
    if (clientSource === undefined) throw new Error('Embedded client script is missing');
    expect(() => new Script(clientSource)).not.toThrow();

    const data = embeddedData(html);
    expect(data.format).toBe('m2s-preview-v1');
    expect(data.indexOrder).toBe('ZYX');
    expect(data.size).toEqual(fixture.size);
    expect(data.worldOrigin).toEqual(fixture.worldOrigin);
    expect(data.primary).toEqual([...fixture.primary]);
    expect(data.secondary).toEqual([...fixture.secondary]);
    expect(data.palette).toHaveLength(fixture.palette.length);
    expect(data.counts).toMatchObject({ cells: 8, occupied: 6, empty: 1, conflicts: 1 });
    expect(data.options).toMatchObject({ view: 'layer', layer: 1, boundingBox: true, anchor: true, ground: true });
    expect(data.conflicts).toEqual([{ index: 7, position: [1, 1, 1] }]);
    expect(data.layers).toHaveLength(2);
  });

  it('escapes HTML and JSON trust boundaries and rejects unsafe color overrides', () => {
    const title = '</title><script>globalThis.__previewTitleXss=true</script>';
    const statePayload = '</script><script>globalThis.__previewStateXss=true</script>';
    const base = makePreviewFixture();
    const malicious: StructureData = {
      ...base,
      palette: base.palette.map((permutation) => permutation.name === 'example:custom'
        ? { ...permutation, states: { ...permutation.states, tint: statePayload } }
        : permutation),
    };
    const html = renderPreviewHtml(encodeStructure(malicious), { title });
    expect(html).not.toContain(title);
    expect(html).not.toContain(statePayload);
    expect(html).toContain('&lt;/title&gt;&lt;script&gt;');
    const data = embeddedData(html);
    expect(data.options.title).toBe(title);
    expect(data.palette.some((material) => material.states.tint === statePayload)).toBe(true);
    expectCode(() => renderPreviewHtml(fixtureBytes, {
      colors: { 'minecraft:stone': '" onload="globalThis.__previewColorXss=true' },
    }), 'PREVIEW_COLOR_INVALID');
  });

  it('generates every view and layer deterministically from one binary decode', () => {
    const first = generatePreview(fixtureBytes, { view: 'layer', layer: 1 });
    const second = generatePreview(fixtureBytes, { view: 'layer', layer: 1 });
    expect(Object.keys(first.views).sort()).toEqual(['front', 'isometric', 'layer', 'side', 'top']);
    expect(first.layers).toHaveLength(2);
    expect(first.layerSvgs).toBe(first.layers);
    expect(first.svg).toBe(first.views.layer);
    expect(first.html).toBe(second.html);
    expect(first.views.isometric).toBe(second.views.isometric);
    expect(first.data.primary).toEqual([...fixture.primary]);
  });

  it('includes the official house1.mcstructure fixture without writer-state input', () => {
    const decoded = decodeStructure(officialBytes);
    const artifact = generatePreview(officialBytes, { view: 'top' });
    expect(decoded.size).toEqual([6, 6, 4]);
    expect(artifact.model.size).toEqual(decoded.size);
    expect([...artifact.model.primary]).toEqual([...decoded.primary]);
    expect([...artifact.model.secondary]).toEqual([...decoded.secondary]);
    expect(artifact.model.counts.cells).toBe(144);
    expect(artifact.model.counts.explicitAir).toBeGreaterThan(0);
    expect(artifact.layers).toHaveLength(6);
    expect(rootTag(artifact.views.top)).toContain('data-size="6,6,4"');
    expect(artifact.views.top).toContain('data-block="minecraft:planks"');
    expect(cellIndexes(artifact.views.top)).toHaveLength(144);
    expect(new Set(cellIndexes(artifact.views.top)).size).toBe(144);
    expect(artifact.html).toContain('"format":"m2s-preview-v1"');
  });

  it('enforces preview limits and validates view, layer, and geometry options', () => {
    const dense = encodeStructure({...makePreviewFixture(), size:[64,9,64],
      primary:new Int32Array(64*9*64),secondary:new Int32Array(64*9*64).fill(-1)});
    expectCode(()=>decodePreview(dense),'LIMIT_PREVIEW_WRITTEN');
    expect(assertPreviewSize([64, 256, 64])).toBe(LIMITS.maxPreviewCells);
    expectCode(() => assertPreviewSize([65, 256, 64]), 'LIMIT_PREVIEW_CELLS');
    expectCode(() => renderPreviewLayerSvg(fixtureBytes, 2), 'PREVIEW_LAYER_INVALID');
    expectCode(() => renderPreviewSvg(fixtureBytes, { cellSize: 0 }), 'PREVIEW_OPTION_INVALID');
    expectCode(() => renderPreviewSvg(fixtureBytes, { view: 'invalid' as PreviewView }), 'PREVIEW_VIEW_INVALID');
    expectCode(() => renderPreviewSvg(fixtureBytes, { anchor: [Number.NaN, 0, 0] }), 'PREVIEW_OPTION_INVALID');
  });
});
