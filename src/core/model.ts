import type { Diagnostic } from './diagnostics.js';
import type { Bounds, Vec3 } from './types.js';

export interface ElementSourceMetadata {
  readonly index: number;
  readonly ownExport: boolean;
  readonly ownVisible: boolean;
}

export interface NormalizedElement {
  readonly uuid: string;
  readonly name: string;
  readonly groupPath: readonly string[];
  readonly groupUuids: readonly string[];
  readonly bounds: Bounds;
  readonly origin: Vec3;
  readonly rotation: Vec3;
  readonly stretch: Vec3;
  readonly inflate: number;
  readonly material?: string;
  readonly priority: number;
  readonly carve: boolean;
  readonly export: boolean;
  readonly visible: boolean;
  readonly textureUuids: readonly string[];
  readonly source: ElementSourceMetadata;
}

export interface NormalizedGroup {
  readonly uuid: string;
  readonly name: string;
  readonly parentUuid?: string;
  readonly groupPath: readonly string[];
  readonly origin: Vec3;
  readonly rotation: Vec3;
  readonly material?: string;
  readonly priority?: number;
  readonly carve: boolean;
  readonly export: boolean;
  readonly visible: boolean;
}

export interface TextureReference {
  readonly uuid: string;
  readonly name: string;
  readonly path?: string;
  readonly relativePath?: string;
  readonly width?: number;
  readonly height?: number;
  readonly source?: string;
}

export interface ModelSourceMetadata {
  readonly elementCount: number;
  readonly groupCount: number;
  readonly textureCount: number;
  readonly exportedElementCount: number;
}

export interface NormalizedModel {
  readonly formatVersion: '5.0';
  readonly modelFormat: 'free';
  readonly name: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly elements: readonly NormalizedElement[];
  readonly groups: readonly NormalizedGroup[];
  readonly textures: readonly TextureReference[];
  readonly source: ModelSourceMetadata;
}

export interface ImportResult {
  readonly model: NormalizedModel;
  readonly diagnostics: readonly Diagnostic[];
}
