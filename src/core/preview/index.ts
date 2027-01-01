import { createPreviewData, renderModelHtml } from './html.js';
import { decodePreview } from './model.js';
import { renderModelSvg } from './svg.js';
import type {
  PreviewArtifact,
  PreviewHtmlOptions,
  PreviewOptions,
  PreviewSvgOptions,
  PreviewView,
} from './types.js';

export * from './types.js';
export * from './colors.js';
export {
  assertPreviewSize,
  decodePreview,
  getPreviewCell,
  normalizePreviewOptions,
  positionForIndex,
  previewIndexForPosition,
  selectedPreviewConflicts,
} from './model.js';
export { createPreviewData } from './html.js';

/** Render one SVG directly from binary `.mcstructure` input. */
export function renderPreviewSvg(bytes: Uint8Array, options?: PreviewSvgOptions): string;
export function renderPreviewSvg(bytes: Uint8Array, view?: PreviewView, options?: PreviewSvgOptions): string;
export function renderPreviewSvg(
  bytes: Uint8Array,
  viewOrOptions: PreviewView | PreviewSvgOptions = {},
  additionalOptions: PreviewSvgOptions = {},
): string {
  const options = typeof viewOrOptions === 'string'
    ? { ...additionalOptions, view: viewOrOptions }
    : { ...additionalOptions, ...viewOrOptions };
  return renderModelSvg(decodePreview(bytes, options));
}

/** Render one zero-based local Y layer directly from binary input. */
export function renderPreviewLayerSvg(
  bytes: Uint8Array,
  layer: number,
  options: PreviewSvgOptions = {},
): string {
  return renderModelSvg(decodePreview(bytes, { ...options, view: 'layer', layer }));
}

/** Render a standalone offline HTML document directly from binary input. */
export function renderPreviewHtml(bytes: Uint8Array, options: PreviewHtmlOptions = {}): string {
  return renderModelHtml(decodePreview(bytes, options));
}

/** Capitalization alias for callers that use HTML in initialisms. */
export function renderPreviewHTML(bytes: Uint8Array, options: PreviewHtmlOptions = {}): string {
  return renderPreviewHtml(bytes, options);
}

/** Alias emphasizing that the returned document needs no server or network. */
export function renderStandalonePreviewHtml(bytes: Uint8Array, options: PreviewHtmlOptions = {}): string {
  return renderPreviewHtml(bytes, options);
}

/** Decode once and return every standard view, every Y layer, data, and HTML. */
export function generatePreview(bytes: Uint8Array, options: PreviewOptions = {}): PreviewArtifact {
  const model = decodePreview(bytes, options);
  const views = {
    top: renderModelSvg(model, { view: 'top' }),
    front: renderModelSvg(model, { view: 'front' }),
    side: renderModelSvg(model, { view: 'side' }),
    isometric: renderModelSvg(model, { view: 'isometric' }),
    layer: renderModelSvg(model, { view: 'layer' }),
  } as const;
  const layers = model.layers.map((layer) => renderModelSvg(model, { view: 'layer', layer: layer.y }));
  return {
    model,
    data: createPreviewData(model),
    views,
    layers,
    layerSvgs: layers,
    svg: views[model.options.view],
    html: renderModelHtml(model),
  };
}

/** Alias for teams that call the complete artifact a preview rather than a generation result. */
export const createPreview = generatePreview;
/** Alias for the decoded model API. */
export const createPreviewModel = decodePreview;
/** Alias for the complete artifact API using structure terminology. */
export const previewStructure = generatePreview;
/** Short SVG alias; use generatePreview when all artifacts are needed. */
export const renderPreview = renderPreviewSvg;
/** Short layer SVG alias. */
export const renderLayerSvg = renderPreviewLayerSvg;
