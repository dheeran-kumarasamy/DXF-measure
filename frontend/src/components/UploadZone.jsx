import React, { useEffect, useRef, useState } from 'react'
import { UploadCloud, FileBox, Loader2, AlertCircle, Code2 } from 'lucide-react'
import { api } from '../apiClient.js'

const HEIGHT_PRESETS = [
  { mm: 3000, label: "3000 mm (10′)" },
  { mm: 3353, label: "3353 mm (11′)" },
  { mm: 3658, label: "3658 mm (12′)" },
]

export default function UploadZone({
  onAnalyze,
  phase,
  error,
  selectedFloorLabel = '',
  hasExistingFloorPlan = false,
  existingFileNames = [],
  resetKey = '',
}) {
  const [file, setFile] = useState(null)
  const [wallHeight, setWallHeight] = useState(3353)
  const [profile, setProfile] = useState('default')
  const [unitOverride, setUnitOverride] = useState('')
  const [profiles, setProfiles] = useState(['default'])
  const [dragging, setDragging] = useState(false)
  const [showPaste, setShowPaste] = useState(false)
  const [pastedDxf, setPastedDxf] = useState('')
  const [pasteError, setPasteError] = useState('')
  const inputRef = useRef(null)

  const busy = phase === 'grouping' || phase === 'classifying'

  useEffect(() => {
    api
      .get('/profiles')
      .then(({ data }) => setProfiles(data.profiles?.length ? data.profiles : ['default']))
      .catch(() => setProfiles(['default']))
  }, [])

  useEffect(() => {
    setFile(null)
    if (inputRef.current) inputRef.current.value = ''
  }, [resetKey])

  function pick(f) {
    if (!f) return
    if (!f.name.toLowerCase().endsWith('.dxf')) return
    setFile(f)
    if (inputRef.current) inputRef.current.value = ''
  }

  function onDrop(e) {
    e.preventDefault()
    setDragging(false)
    pick(e.dataTransfer.files?.[0])
  }

  function submit() {
    if (file && !busy) onAnalyze({ file, wallHeight, profile, unitOverride })
  }

  function submitPastedDxf() {
    const trimmed = pastedDxf.trim()
    if (!trimmed) {
      setPasteError('Paste raw ASCII DXF content starting with 0 / SECTION.')
      return
    }
    if (!/SECTION/i.test(trimmed)) {
      setPasteError('Content does not look like valid ASCII DXF (missing SECTION header).')
      return
    }
    setPasteError('')
    const syntheticFile = new File([trimmed], 'pasted-plan.dxf', { type: 'text/plain' })
    setFile(syntheticFile)
    if (!busy) {
      onAnalyze({ file: syntheticFile, wallHeight, profile, unitOverride })
    }
  }

  return (
    <section className="rounded-xl border border-border bg-white p-5 shadow-sm">
      {/* Drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        className={`relative flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-lg border-2 border-dashed px-6 py-12 text-center transition-colors ${
          dragging ? 'border-blueprint bg-blueprint/5' : 'border-border hover:border-blueprint/60'
        }`}
      >
        {/* CAD scan-line */}
        {(dragging || busy) && (
          <div className="pointer-events-none absolute inset-x-0">
            <div className="animate-scan absolute left-0 h-px w-full bg-blueprint shadow-[0_0_8px_rgba(37,99,235,0.8)]" />
          </div>
        )}

        <input
          ref={inputRef}
          type="file"
          accept=".dxf"
          className="hidden"
          onChange={(e) => pick(e.target.files?.[0])}
        />

        {file ? (
          <div className="flex flex-col items-center gap-1.5 text-ink">
            <div className="flex items-center gap-3">
              <FileBox className="text-blueprint" size={22} />
              <span className="num text-sm">{file.name}</span>
            </div>
            {selectedFloorLabel && (
              <span className="text-xs text-ink/55">
                Target floor: <strong>{selectedFloorLabel}</strong>
                {hasExistingFloorPlan ? ' · you will be asked to Add or Replace' : ''}
              </span>
            )}
          </div>
        ) : (
          <>
            <UploadCloud className="mb-3 text-blueprint" size={34} />
            <p className="text-sm font-medium">
              {selectedFloorLabel ? (
                <>
                  Drop a <span className="text-blueprint">.dxf</span> file for{' '}
                  <span className="text-blueprint">{selectedFloorLabel}</span>
                </>
              ) : (
                <>
                  Drop a <span className="text-blueprint">.dxf</span> file here
                </>
              )}
            </p>
            <p className="mt-1 text-xs text-ink/50">
              {hasExistingFloorPlan && existingFileNames.length > 0
                ? `Existing plan: ${existingFileNames.join(' + ')} — uploading a new DXF will ask Add or Replace`
                : 'or click to browse'}
            </p>
          </>
        )}
      </div>

      {/* ASCII DXF Paste Fallback */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            setShowPaste((v) => !v)
            setPasteError('')
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1 text-xs font-medium text-ink/70 hover:border-blueprint hover:text-blueprint"
        >
          <Code2 size={13} />
          {showPaste ? 'Hide ASCII DXF Paste' : 'Paste ASCII DXF Content (Fallback)'}
        </button>
        <span className="text-[11px] text-ink/45">Supports standard AutoCAD ASCII `.dxf` drawings</span>
      </div>
      {showPaste && (
        <div className="mt-2.5 space-y-2 rounded-lg border border-border bg-paper/50 p-3">
          <label htmlFor="ascii-dxf-paste-input" className="block text-[11px] font-semibold uppercase tracking-wide text-ink/60">
            Raw ASCII DXF Content
          </label>
          <textarea
            id="ascii-dxf-paste-input"
            rows={5}
            value={pastedDxf}
            onChange={(e) => setPastedDxf(e.target.value)}
            placeholder={'0\nSECTION\n2\nHEADER\n...'}
            className="num w-full rounded-md border border-border bg-white px-3 py-2 text-xs outline-none focus:border-blueprint"
          />
          {pasteError ? <p className="text-xs font-medium text-red-600">{pasteError}</p> : null}
          <button
            type="button"
            disabled={busy}
            onClick={submitPastedDxf}
            className="posh-btn-charcoal text-xs disabled:opacity-50"
          >
            Load Pasted DXF
          </button>
        </div>
      )}

      {/* Controls */}
      <div className="mt-5 grid gap-5 sm:grid-cols-3">
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink/60">
            Wall height
          </label>
          <div className="flex items-center rounded-md border border-border focus-within:border-blueprint">
            <input
              type="number"
              value={wallHeight}
              onChange={(e) => setWallHeight(Number(e.target.value))}
              className="num w-full rounded-md bg-transparent px-3 py-2 text-sm outline-none"
            />
            <span className="px-3 text-xs text-ink/50">mm</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {HEIGHT_PRESETS.map((p) => (
              <button
                key={p.mm}
                type="button"
                onClick={() => setWallHeight(p.mm)}
                className={`num rounded-md border px-2 py-1 text-xs transition-colors ${
                  wallHeight === p.mm
                    ? 'border-blueprint bg-blueprint/10 text-blueprint'
                    : 'border-border text-ink/60 hover:border-blueprint/40'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="dxf-unit-override" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink/60">
            Drawing Units Override
          </label>
          <select
            id="dxf-unit-override"
            value={unitOverride}
            onChange={(e) => setUnitOverride(e.target.value)}
            className="w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-blueprint"
          >
            <option value="">Auto-Detect from Drawing Header</option>
            <option value="mm">Millimeters (mm)</option>
            <option value="cm">Centimeters (cm)</option>
            <option value="m">Meters (m)</option>
            <option value="in">Inches (in)</option>
            <option value="ft">Feet (ft)</option>
          </select>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink/60">
            Material profile
          </label>
          <select
            value={profile}
            onChange={(e) => setProfile(e.target.value)}
            className="w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-blueprint"
          >
            {profiles.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Action */}
      <div className="mt-5 flex items-center justify-between gap-4">
        <div className="min-h-[20px] text-sm">
          {phase === 'grouping' && (
            <span className="flex items-center gap-2 text-blueprint">
              <Loader2 className="animate-spin" size={15} /> Measuring geometry…
            </span>
          )}
          {phase === 'classifying' && (
            <span className="flex items-center gap-2 text-blueprint">
              <Loader2 className="animate-spin" size={15} /> Reconciling entities…
            </span>
          )}
          {error && (
            <span className="flex items-center gap-2 text-red-600">
              <AlertCircle size={15} /> {error}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={submit}
          disabled={!file || busy}
          className="rounded-md bg-blueprint px-5 py-2 text-sm font-semibold text-white transition-opacity disabled:opacity-40"
        >
          {selectedFloorLabel ? `Measure ${selectedFloorLabel}` : 'Measure'}
        </button>
      </div>
    </section>
  )
}
