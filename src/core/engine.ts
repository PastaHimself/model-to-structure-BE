import type { Diagnostic } from './diagnostics.js';
import { importBbmodel, parseBbmodel } from './importer/index.js';
import type { NormalizedModel } from './model.js';
import { decodeStructure, encodeStructure, type StructureData } from './structure/index.js';
import { voxelize } from './voxelization.js';
import type { ConversionReport, MaterialResolver, VoxelizationOptions } from './voxelization/types.js';

export interface EngineConversionResult {
  readonly model: NormalizedModel;
  readonly structure: StructureData;
  readonly decoded: StructureData;
  readonly bytes: Uint8Array;
  readonly report: ConversionReport;
  readonly diagnostics: readonly Diagnostic[];
  readonly importDiagnostics: readonly Diagnostic[];
}

export function convertNormalizedModel(
  model: NormalizedModel,
  options: VoxelizationOptions,
  resolver: MaterialResolver,
): EngineConversionResult {
  const voxelized = voxelize(model, options, resolver);
  const bytes = encodeStructure(voxelized.structure);
  const decoded = decodeStructure(bytes);
  return {
    model,
    structure: voxelized.structure,
    decoded,
    bytes,
    report: voxelized.report,
    diagnostics: voxelized.diagnostics,
    importDiagnostics: [],
  };
}

export function convertBbmodel(
  input: unknown,
  options: VoxelizationOptions,
  resolver: MaterialResolver,
): EngineConversionResult {
  const imported = importBbmodel(input);
  const converted = convertNormalizedModel(imported.model, options, resolver);
  return {
    ...converted,
    diagnostics: [...imported.diagnostics, ...converted.diagnostics],
    importDiagnostics: imported.diagnostics,
  };
}

export function convertBbmodelJson(
  text: string,
  options: VoxelizationOptions,
  resolver: MaterialResolver,
): EngineConversionResult {
  return convertBbmodel(parseBbmodel(text), options, resolver);
}
