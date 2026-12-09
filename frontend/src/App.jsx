import React, { useState } from 'react'
import axios from 'axios'
import { Ruler } from 'lucide-react'
import UploadZone from './components/UploadZone.jsx'
import ResultsPanel from './components/ResultsPanel.jsx'
import { DEFAULT_SYSTEM } from './units.js'

export default function App() {
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [phase, setPhase] = useState('') // '', 'grouping', 'classifying', 'done'
  // Unit choice lives here so it persists across uploads (display-only; the
  // default on first load is feet-inches).
  const [units, setUnits] = useState(DEFAULT_SYSTEM)

  async function analyze({ file, wallHeight, profile }) {
    setError('')
    setResult(null)
    setPhase('grouping')

    const form = new FormData()
    form.append('file', file)
    form.append('wall_height_mm', wallHeight)
    form.append('profile_name', profile)

    // Geometry runs locally; we surface the labels optimistically so the user
    // sees what is happening during the request.
    const phaseTimer = setTimeout(() => setPhase('classifying'), 1200)

    try {
      const { data } = await axios.post('/analyze', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setResult(data)
      setPhase('done')
    } catch (err) {
      const msg =
        err?.response?.data?.detail ||
        err?.message ||
        'Analysis failed. Check the backend is running.'
      setError(typeof msg === 'string' ? msg : JSON.stringify(msg))
      setPhase('')
    } finally {
      clearTimeout(phaseTimer)
    }
  }

  return (
    <div className="min-h-screen blueprint-grid">
      <header className="border-b border-border bg-white/70 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-6 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-blueprint text-white">
            <Ruler size={18} />
          </div>
          <div>
            <h1 className="text-lg font-semibold leading-tight">
              DXF Wall Measurement
            </h1>
            <p className="text-xs text-ink/50">
              Parse · group · measure net wall volume
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-8">
        <UploadZone onAnalyze={analyze} phase={phase} error={error} />
        {result && (
          <ResultsPanel result={result} units={units} onUnitsChange={setUnits} />
        )}
      </main>
    </div>
  )
}
