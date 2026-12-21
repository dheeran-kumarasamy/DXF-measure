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
  form.append('include_entities', 'true')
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
