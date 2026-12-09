import type { paths } from './generated'

type AnalyzeResponse =
  paths['/analyze']['post']['responses']['200']['content']['application/json']

export function assertAnalyzeContract(payload: AnalyzeResponse) {
  const schemaVersion: string = payload.schema_version
  const sourceUnits: string = payload.source_units
  const wallHeight: number = payload.wall_height_mm

  const lengthRule: string = payload.length_definition.rule
  const lShapePolicy: string = payload.length_definition.l_shaped_policy
  const appliesTo: string[] = payload.length_definition.applies_to

  const legendPresent: boolean = payload.legend_status.present
  const legendRequired: boolean = payload.legend_status.required
  const legendUsed: boolean = payload.legend_status.used

  const walls = payload.walls
  const columns = payload.columns
  const openings = payload.openings

  const netVolumeM3: number = payload.volume.net_m3
  const netVolumeFt3: number = payload.volume.net_ft3

  return {
    schemaVersion,
    sourceUnits,
    wallHeight,
    lengthRule,
    lShapePolicy,
    appliesTo,
    legendPresent,
    legendRequired,
    legendUsed,
    walls,
    columns,
    openings,
    netVolumeM3,
    netVolumeFt3,
  }
}

export type AnalyzeResponseContract = AnalyzeResponse
