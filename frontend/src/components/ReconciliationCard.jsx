import React from 'react'
import { AlertTriangle, CheckCircle2, ArrowRightLeft, Eye, Lock } from 'lucide-react'
import { formatLength } from '../units.js'

function analyzeWarning(warning) {
  const text = typeof warning === 'string' ? warning : (warning?.message || String(warning || ''))

  const columnsMatch = text.match(/Columns:\s*(\d+)\s+column entities.*?\s(\d+)\s+reported/i)
  if (columnsMatch) {
    const expected = Number(columnsMatch[1])
    const reported = Number(columnsMatch[2])
    const dropped = Math.max(0, expected - reported)
    return {
      title: 'Columns dropped',
      summary: `${dropped} column entit${dropped === 1 ? 'y' : 'ies'} missing from output`,
      what: `DXF contains ${expected} column entities, but only ${reported} were reported.`,
      why: 'At least one detected column entity did not reach the final grouped column output.',
      evidence: [`Expected entities: ${expected}`, `Reported entities: ${reported}`, `Dropped entities: ${dropped}`],
      raw: text,
    }
  }

  const wallsMatch = text.match(/Walls:\s*(\d+)\s+wall-bearing entities.*?only\s*(\d+)\s+runs reported\s*\((\d+)\s+entities were dropped\)/i)
  if (wallsMatch) {
    const expected = Number(wallsMatch[1])
    const reported = Number(wallsMatch[2])
    const dropped = Number(wallsMatch[3])
    return {
      title: 'Wall entities dropped',
      summary: `${dropped} wall-bearing entit${dropped === 1 ? 'y' : 'ies'} missing from output`,
      what: `DXF contains ${expected} wall-bearing entities, but only ${reported} runs were reported.`,
      why: 'One or more wall-bearing entities were not converted into wall runs during extraction/grouping.',
      evidence: [`Expected entities: ${expected}`, `Reported runs: ${reported}`, `Dropped entities: ${dropped}`],
      raw: text,
    }
  }

  const openingsMatch = text.match(/Openings:\s*(\d+)\s+drawn opening entities.*?only\s*(\d+)\s+in the output/i)
  if (openingsMatch) {
    const expected = Number(openingsMatch[1])
    const reported = Number(openingsMatch[2])
    const dropped = Math.max(0, expected - reported)
    return {
      title: 'Opening entities dropped',
      summary: `${dropped} opening entit${dropped === 1 ? 'y' : 'ies'} missing from output`,
      what: `DXF contains ${expected} drawn opening entities, but only ${reported} are present in output.`,
      why: 'At least one opening entity was filtered out or not propagated into final openings output.',
      evidence: [`Expected entities: ${expected}`, `Reported entities: ${reported}`, `Dropped entities: ${dropped}`],
      raw: text,
    }
  }

  const unconsumedMatch = text.match(/^(\d+)\s+wall-layer line\(s\).*?not consumed by any wall run.*?ids\s*(\[[^\]]*\])/i)
  if (unconsumedMatch) {
    const count = Number(unconsumedMatch[1])
    return {
      title: 'Unconsumed wall lines',
      summary: `${count} long wall-layer line${count === 1 ? '' : 's'} not mapped to a wall run`,
      what: `${count} long wall-layer lines in the DXF were not consumed by any reported wall run.`,
      why: 'These lines look like real walls but were not linked to extracted runs, indicating a possible dropped wall.',
      evidence: [`Unconsumed entity count: ${count}`, `Sample line IDs: ${unconsumedMatch[2]}`],
      raw: text,
    }
  }

  const materialMatch = text.match(/Wall material\s+'([^']+)'\s+present as a linear hatch but not grouped/i)
  if (materialMatch) {
    const material = materialMatch[1]
    return {
      title: 'Wall material not grouped',
      summary: `Material '${material}' detected but not represented in wall groups`,
      what: `A linear wall hatch with material '${material}' exists in the DXF, but no wall group was generated for it.`,
      why: 'Material classification found a valid wall hatch, but grouping did not surface it as a reportable wall material.',
      evidence: [`Material: ${material}`],
      raw: text,
    }
  }

  return {
    title: 'Integrity warning',
    summary: text,
    what: text,
    why: 'This warning indicates an entity-level mismatch between detected DXF entities and final output.',
    evidence: [],
    raw: text,
  }
}

/**
 * Entity-level reconciliation display.
 *  - `warnings`: integrity errors (an entity in the DXF missing from the output).
 *    A clean run has none.
 *  - `schedule`: informational schedule↔geometry map — which scheduled openings
 *    were drawn, which measured openings have no schedule row (e.g. the gate),
 *    and whether equal totals are hiding unequal sets. Benign gaps live here, not
 *    in warnings.
 */
export default function ReconciliationCard({ warnings = [], schedule, units, vision = null }) {
  const sr = schedule || null
  const hasWarnings = warnings.length > 0
  const analyzedWarnings = warnings.map(analyzeWarning)
  const w = (mm) => (mm == null ? '—' : formatLength(mm, units))

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">Reconciliation</h2>
        <span className="text-xs text-ink/40">geometry vs schedule — entity level</span>
      </div>

      <div className="space-y-4 p-5">
        {/* Integrity warnings */}
        {hasWarnings ? (
          <div className="rounded-lg border border-amber/40 bg-amber/10 px-4 py-3 text-sm">
            <div className="mb-1 flex items-center gap-2 font-semibold text-amber">
              <AlertTriangle size={15} /> Integrity warnings
            </div>
            <div className="space-y-2">
              {analyzedWarnings.map((warning, i) => (
                <details key={i} className="rounded-md border border-amber/30 bg-white/80 px-3 py-2 text-ink/75">
                  <summary className="cursor-pointer list-none pr-2">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-medium text-ink/80">{warning.title}</div>
                        <div className="text-xs text-ink/60">{warning.summary}</div>
                      </div>
                      <span className="rounded-full bg-amber/15 px-2 py-0.5 text-[11px] font-medium text-amber">
                        Click to expand
                      </span>
                    </div>
                  </summary>
                  <div className="mt-2 space-y-2 border-t border-border/70 pt-2 text-xs text-ink/70">
                    <div>
                      <span className="font-semibold text-ink/80">What was dropped:</span> {warning.what}
                    </div>
                    <div>
                      <span className="font-semibold text-ink/80">Why it was flagged:</span> {warning.why}
                    </div>
                    {warning.evidence.length > 0 && (
                      <ul className="list-disc space-y-0.5 pl-4">
                        {warning.evidence.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    )}
                    <div className="rounded bg-ink/5 px-2 py-1 text-[11px] text-ink/60">
                      Raw warning: {warning.raw}
                    </div>
                  </div>
                </details>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm text-green-700">
            <CheckCircle2 size={15} />
            Every column, wall run and opening entity in the DXF is present in the output.
          </div>
        )}

        {/* Schedule reconciliation (informational) */}
        {sr && (sr.matched?.length || sr.drawn_not_scheduled?.length) ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink/50">
              <span>Schedule Nos total <b className="text-ink/70">{sr.schedule_nos_total}</b></span>
              <span>· drawn <b className="text-ink/70">{sr.drawn_total}</b></span>
              {sr.totals_equal_sets_differ && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber/10 px-2 py-0.5 font-medium text-amber">
                  <ArrowRightLeft size={12} /> totals equal but sets differ
                </span>
              )}
            </div>

            {sr.drawn_not_scheduled?.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink/50">
                  Measured, not in schedule
                </div>
                <ul className="space-y-0.5 text-sm text-ink/70">
                  {sr.drawn_not_scheduled.map((o, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <span className="capitalize">{o.type}</span>
                      <span className="num text-ink/60">{w(o.measured_width_mm)}</span>
                      {o.block && <span className="num text-xs text-ink/40">{o.block}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {sr.scheduled_not_drawn?.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink/50">
                  Scheduled, not drawn
                </div>
                <ul className="space-y-0.5 text-sm text-ink/70">
                  {sr.scheduled_not_drawn.map((r, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <span className="num font-medium">{r.name}</span>
                      {r.description && <span className="text-xs text-ink/40">{r.description}</span>}
                      <span className="num text-ink/60">{w(r.width_mm)}</span>
                      <span className="text-xs text-ink/40">drawn {r.drawn}/{r.nos}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : null}

        {/* Visual cross-check (advisory, Claude Vision) */}
        {vision ? <VisionSection vision={vision} /> : null}
      </div>
    </div>
  )
}

const VISION_ELEMENTS = [
  ['walls', 'Walls'],
  ['columns', 'Columns'],
  ['doors', 'Doors'],
  ['windows', 'Windows'],
  ['gates', 'Gates'],
]

const STATUS_BADGE = {
  completed: 'bg-green-100 text-green-700',
  failed: 'bg-red-100 text-red-700',
  skipped: 'bg-ink/10 text-ink/50',
}

function VisionSection({ vision }) {
  const status = vision.status || 'skipped'
  const badgeCls = STATUS_BADGE[status] || STATUS_BADGE.skipped

  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink/80">
          <Eye size={15} /> Visual cross-check
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide ${badgeCls}`}>
          {status}
        </span>
        {vision.model_used && (
          <span className="num text-xs text-ink/40">{vision.model_used}</span>
        )}
        {vision.render_format && vision.render_format !== 'none' && (
          <span className="text-xs text-ink/40">· render: {vision.render_format}</span>
        )}
      </div>

      {/* Always-visible advisory banner */}
      <div className="flex items-start gap-2 rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber">
        <Lock size={13} className="mt-0.5 shrink-0" />
        <span>{vision.advisory_note}</span>
      </div>

      {status === 'failed' || status === 'skipped' ? (
        <div className="rounded-lg border border-border bg-ink/5 px-3 py-2 text-xs text-ink/60">
          {vision.error || 'Visual cross-check was not performed.'}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-ink/5 text-left text-xs uppercase tracking-wide text-ink/50">
                <th className="px-3 py-2 font-semibold">Element</th>
                <th className="px-3 py-2 text-right font-semibold">Geometry</th>
                <th className="px-3 py-2 text-right font-semibold">Vision</th>
                <th className="px-3 py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {VISION_ELEMENTS.map(([key, label]) => (
                <VisionRow key={key} label={label} assessment={vision[key]} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function VisionRow({ label, assessment }) {
  const a = assessment || { geometry_count: 0, vision_estimate: 0, possibly_missed: [] }
  const geom = a.geometry_count ?? 0
  const seen = a.vision_estimate ?? 0
  const missed = a.possibly_missed || []
  const delta = seen - geom
  const isMatch = delta <= 0

  return (
    <>
      <tr className="border-b border-border/60 last:border-0">
        <td className="px-3 py-2">{label}</td>
        <td className="num px-3 py-2 text-right">{geom}</td>
        <td className="num px-3 py-2 text-right">{seen}</td>
        <td className="px-3 py-2">
          {isMatch ? (
            <span className="inline-flex items-center gap-1 text-xs text-green-700">
              <CheckCircle2 size={13} /> Match
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-amber">
              <AlertTriangle size={13} /> {delta} possibly missed
            </span>
          )}
        </td>
      </tr>
      {missed.length > 0 && (
        <tr className="border-b border-border/60 last:border-0">
          <td colSpan={4} className="px-3 pb-2">
            <details className="text-xs text-ink/70">
              <summary className="cursor-pointer text-amber">
                {missed.length} flagged {label.toLowerCase()} — view details
              </summary>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {missed.map((f, i) => (
                  <li key={i}>
                    <span>{f.description}</span>
                    {f.approximate_coords && (
                      <span className="num text-ink/40"> ({f.approximate_coords})</span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          </td>
        </tr>
      )}
    </>
  )
}
