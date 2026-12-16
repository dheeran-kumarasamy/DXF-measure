export const M3_TO_FT3: number
export const M2_TO_FT2: number
export const MM_PER_INCH: number
export const PARTITION_MAX_THICKNESS_MM: number
export const PLAN_REQUIREMENTS_STORAGE_KEY: string

export interface MappedBoqItem {
  item: string
  qty: number
  uom: string
  source: 'architect_standard' | 'architect_additional' | 'builder_additional'
  stageName: string
  heading1: string
  heading2: string
}

export interface MappedBoqPreviewRow extends MappedBoqItem {
  metricReference: string
  imperialReference: string
}

export function mapDxfAnalysisToBoq(
  analysisResult: any,
  options?: {
    targetSystem?: 'imperial_builder' | 'metric_sor'
    stageName?: string
    includeColumns?: boolean
    includeOpenings?: boolean
  },
): {
  file: string
  targetSystem: 'imperial_builder' | 'metric_sor'
  stageName: string
  wallGroups: any[]
  openingSummary: any
  columnSummary: any
  volume: any
  previewRows: MappedBoqPreviewRow[]
  items: MappedBoqItem[]
}

export function mapDxfAnalysisToPlanRequirements(analysisResult: any, projectName?: string): any
export function savePlanRequirementsRecord(record: any): any[]
