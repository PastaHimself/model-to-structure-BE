import type { BlockPermutation } from '../structure/index.js';
import type { Vec3 } from '../types.js';

/** Views accepted by the preview renderers. `y` and `y-layer` are aliases for `layer`. */
export type PreviewView = 'top' | 'front' | 'side' | 'isometric' | 'layer' | 'y' | 'y-layer';
export type CanonicalPreviewView = 'top' | 'front' | 'side' | 'isometric' | 'layer';

export interface PreviewOptions {
  /** The view to render. Defaults to `isometric`. */
  readonly view?: PreviewView;
  /** Zero-based local Y layer used by `layer` and by the HTML layer control. */
  readonly layer?: number;
  /** Alias for `layer`. */
  readonly yLayer?: number;
  /** Size of one block in SVG user units. Defaults to 20. */
  readonly cellSize?: number;
  /** Padding around the projected structure. Defaults to 16. */
  readonly padding?: number;
  readonly grid?: boolean;
  readonly showGrid?: boolean;
  readonly boundingBox?: boolean;
  readonly showBoundingBox?: boolean;
  /** `ground` may be a Boolean or a local Y level. */
  readonly ground?: boolean | number;
  readonly groundLevel?: number;
  readonly showGround?: boolean;
  /** `anchor` may be a Boolean or a local XYZ position. */
  readonly anchor?: boolean | Vec3;
  readonly anchorPosition?: Vec3;
  readonly showAnchor?: boolean;
  /** `true` detects differing primary/secondary blocks; an array supplies explicit local positions. */
  readonly conflicts?: boolean | readonly Vec3[];
  readonly conflictPositions?: readonly Vec3[];
  readonly showConflicts?: boolean;
  /** Only render the selected Y layer in non-layer views as well. */
  readonly layerFilter?: boolean;
  /** Block-name or permutation-key color overrides. */
  readonly colors?: Readonly<Record<string, string>>;
  readonly title?: string;
}

export type PreviewSvgOptions = PreviewOptions;
export type PreviewHtmlOptions = PreviewOptions;

export interface NormalizedPreviewOptions {
  readonly view: CanonicalPreviewView;
  readonly layer: number;
  readonly cellSize: number;
  readonly padding: number;
  readonly grid: boolean;
  readonly boundingBox: boolean;
  readonly ground: boolean;
  readonly groundLevel: number;
  readonly anchor: boolean;
  readonly anchorPosition: Vec3;
  readonly conflicts: boolean;
  /** Explicit positions supplied by the caller, if any. */
  readonly conflictPositions: readonly Vec3[];
  readonly layerFilter: boolean;
  readonly colors: Readonly<Record<string, string>>;
  readonly title: string;
}

export interface PreviewMaterial {
  readonly paletteIndex: number;
  readonly permutation: BlockPermutation;
  /** Stable permutation key, including typed states and version. */
  readonly key: string;
  readonly name: string;
  readonly color: string;
  /** True when the deterministic custom-block fallback was used. */
  readonly fallback: boolean;
  /** Number of cells where this is the visible (primary, or fallback secondary) block. */
  readonly count: number;
  readonly secondaryCount: number;
}

export interface PreviewCell {
  /** Z-fastest index: `(x * sizeY + y) * sizeZ + z`. */
  readonly index: number;
  readonly position: Vec3;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly primaryIndex: number;
  readonly secondaryIndex: number;
  /** Visible palette index: primary when present, otherwise secondary; -1 when untouched. */
  readonly paletteIndex: number;
  readonly permutation: BlockPermutation | null;
  readonly blockName: string | null;
  readonly color: string;
  readonly primaryColor: string | null;
  readonly secondaryColor: string | null;
  /** True only for an untouched `-1`/`-1` position, not for explicit air. */
  readonly transparent: boolean;
  readonly air: boolean;
  readonly conflict: boolean;
}

export interface PreviewCounts {
  readonly cells: number;
  /** Visible non-air blocks. */
  readonly occupied: number;
  /** Positions with a primary or secondary palette entry, including explicit air. */
  readonly written: number;
  /** Positions where both layers are -1. */
  readonly empty: number;
  /** Alias for `empty`, emphasizing the SVG representation. */
  readonly transparent: number;
  readonly explicitAir: number;
  readonly primary: number;
  readonly secondary: number;
  readonly primaryOccupied: number;
  readonly secondaryOccupied: number;
  /** Differing, simultaneously occupied primary/secondary positions. */
  readonly conflicts: number;
}

export interface PreviewLayer {
  readonly y: number;
  readonly cells: number;
  readonly occupied: number;
  readonly written: number;
  readonly empty: number;
  readonly explicitAir: number;
}

export interface PreviewConflict {
  readonly index: number;
  readonly position: Vec3;
  readonly primaryIndex: number;
  readonly secondaryIndex: number;
  readonly reason: string;
}

export interface PreviewModel {
  readonly size: Vec3;
  readonly worldOrigin: Vec3;
  /** Independent decoder output; these are not writer-internal grids. */
  readonly primary: Int32Array;
  readonly secondary: Int32Array;
  readonly palette: readonly PreviewMaterial[];
  /** Non-untouched cells in ascending ZYX index order. Use `getPreviewCell` for empty positions. */
  readonly cells: readonly PreviewCell[];
  /** Alias for `cells`. */
  readonly occupiedCells: readonly PreviewCell[];
  readonly counts: PreviewCounts;
  readonly layers: readonly PreviewLayer[];
  /** Automatically detected cross-layer conflicts, whether or not their overlay is enabled. */
  readonly conflicts: readonly PreviewConflict[];
  readonly conflictIndices: ReadonlySet<number>;
  readonly options: NormalizedPreviewOptions;
  readonly anchor: Vec3;
  readonly groundLevel: number;
}

export interface PreviewData {
  readonly format: 'm2s-preview-v1';
  readonly size: Vec3;
  readonly worldOrigin: Vec3;
  readonly indexOrder: 'ZYX';
  readonly indexFormula: string;
  readonly palette: readonly {
    readonly name: string;
    readonly states: BlockPermutation['states'];
    readonly version: number;
    readonly color: string;
    readonly fallback: boolean;
    readonly count: number;
    readonly secondaryCount: number;
  }[];
  readonly primary: readonly number[];
  readonly secondary: readonly number[];
  readonly counts: PreviewCounts;
  readonly layers: readonly PreviewLayer[];
  readonly conflicts: readonly { readonly index: number; readonly position: Vec3 }[];
  readonly options: {
    readonly view: CanonicalPreviewView;
    readonly layer: number;
    readonly cellSize: number;
    readonly padding: number;
    readonly grid: boolean;
    readonly boundingBox: boolean;
    readonly ground: boolean;
    readonly groundLevel: number;
    readonly anchor: boolean;
    readonly anchorPosition: Vec3;
    readonly conflicts: boolean;
    readonly layerFilter: boolean;
    readonly title: string;
  };
}

export interface PreviewArtifact {
  readonly model: PreviewModel;
  readonly data: PreviewData;
  /** SVG for each canonical view; `layer` uses the selected Y layer. */
  readonly views: Readonly<Record<CanonicalPreviewView, string>>;
  /** One SVG string per local Y layer, in ascending Y order. */
  readonly layers: readonly string[];
  /** Alias for `layers`. */
  readonly layerSvgs: readonly string[];
  /** SVG for the view selected in the input options. */
  readonly svg: string;
  readonly html: string;
}
