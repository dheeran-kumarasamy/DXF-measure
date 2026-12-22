import { api } from '../../../apiClient.js'

export async function analyzeBbsDxf({
  file,
  projectName = '',
  unitOverride = '',
  scaleOverride = 1,
  notes = '',
}) {
  const form = new FormData()
  form.append('file', file)
  if (projectName) form.append('project_name', projectName)
  if (unitOverride) form.append('unit_override', unitOverride)
  if (scaleOverride && Number(scaleOverride) > 0) {
    form.append('scale_override', String(scaleOverride))
  }
  if (notes) form.append('notes', notes)
  // Avoid returning tens of thousands of raw entities from POST /bbs/analyze;
  // BbsVerificationPage immediately navigates and loads the capped viewer slice via GET /bbs/projects/:id.
  form.append('include_entities', 'false')
  form.append('include_extraction', 'true')
  form.append('include_classification', 'true')

  const { data } = await api.post('/bbs/analyze', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  })
  return data
}

export async function listBbsProjects() {
  const { data } = await api.get('/bbs/projects')
  return data?.projects || []
}

export async function getBbsProject(projectId, opts = {}) {
  const params = {
    include_entities: opts.includeEntities !== false,
    include_extraction: opts.includeExtraction !== false,
    include_classification: opts.includeClassification !== false,
  }
  const { data } = await api.get(`/bbs/projects/${projectId}`, { params })
  return data
}

export async function updateBbsProject(projectId, patch) {
  const { data } = await api.put(`/bbs/projects/${projectId}`, patch, {
    params: {
      include_entities: true,
      include_extraction: true,
      include_classification: true,
    },
  })
  return data
}

export async function calculateBbs(projectId, body = { use_is_code_preset: true }) {
  const { data } = await api.post(`/bbs/projects/${projectId}/calculate`, body)
  return data
}

export async function getBbsSchedule(projectId) {
  const { data } = await api.get(`/bbs/projects/${projectId}/schedule`)
  return data
}

async function _downloadBlob(url, fallbackName) {
  const response = await api.get(url, { responseType: 'blob' })
  const disposition = response?.headers?.['content-disposition'] || ''
  const match = disposition.match(/filename="?([^";]+)"?/i)
  const fileName = match ? match[1] : fallbackName
  const blobUrl = URL.createObjectURL(response.data)
  const a = document.createElement('a')
  a.href = blobUrl
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(blobUrl), 250)
}

export async function downloadBbsExcel(projectId, projectName = 'bbs') {
  return _downloadBlob(`/bbs/projects/${projectId}/export/excel`, `${projectName}.bbs.xlsx`)
}

export async function downloadBbsPdf(projectId, projectName = 'bbs') {
  return _downloadBlob(`/bbs/projects/${projectId}/export/pdf`, `${projectName}.bbs.pdf`)
}

export async function optimizeBbsStock(projectId, body = { stock_length_m: 12, kerf_mm: 0 }) {
  const { data } = await api.post(`/bbs/projects/${projectId}/optimize`, body)
  return data
}

export async function getBbsOptimization(projectId) {
  const { data } = await api.get(`/bbs/projects/${projectId}/optimization`)
  return data
}
