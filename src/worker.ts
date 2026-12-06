// The plugin's worker: scans the bots' transcripts on this machine and answers the panel.
// It only reads files (Claude Code and Codex transcripts, each project's factory run log) and writes its own
// cache in ~/.orca/state/bot-metrics. It sends nothing anywhere.
import type { OrcaWorkerApi } from 'orca/worker'
import { buildBoard, readBoard } from './board'
import { buildCanvas } from './canvas'
import { dayOf, readRuns, scan, type Run, type Session } from './collect'
import { build, sessionDetail, type Filter, type Marker, type Summary } from './summary'

const MARKERS = 'markers'
const SCAN_DAYS = 30 // enough for a 14-day view plus the 14 days before it
const FRESH_MS = 60_000

let sessions: Session[] = []
let lastScan = 0
let lastStats: Summary['scan'] = null
let running: Promise<void> | null = null

async function ensureScan(force: boolean): Promise<void> {
  if (running) return running
  if (!force && lastScan && Date.now() - lastScan < FRESH_MS) return
  running = scan(SCAN_DAYS)
    .then((r) => {
      sessions = r.sessions
      lastScan = Date.now()
      lastStats = { files: r.scanned + r.reused, reused: r.reused, ms: r.ms }
    })
    .finally(() => {
      running = null
    })
  return running
}

async function markers(orca: OrcaWorkerApi): Promise<Marker[]> {
  const v = await orca.storage.get(MARKERS)
  return Array.isArray(v) ? (v as Marker[]) : []
}

function runLogs(): Record<string, Run[]> {
  const runs: Record<string, Run[]> = {}
  for (const s of sessions) if (s.project && s.projectPath && !(s.project in runs)) runs[s.project] = readRuns(s.projectPath)
  return runs
}

function cleanFilter(f: Filter | undefined): Filter {
  const out: Filter = {}
  for (const k of ['bot', 'kind', 'project'] as const) if (typeof f?.[k] === 'string' && f[k]) out[k] = f[k]!.slice(0, 80)
  return out
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('metrics.get', async ({ days, refresh, filter }) => {
    const span = Math.min(14, Math.max(1, Math.round(days) || 7))
    await ensureScan(Boolean(refresh))
    const runs = runLogs()
    return build({ sessions, runs, days: span, now: Date.now(), markers: await markers(orca), scan: lastStats, scanning: false, filter: cleanFilter(filter) })
  })

  orca.panels.handle('canvas.get', async ({ hours, project, refresh }) => {
    await ensureScan(Boolean(refresh))
    const h = Math.min(24 * 14, Math.max(1, Math.round(hours) || 24))
    return buildCanvas(sessions, runLogs(), typeof project === 'string' ? project : '', h, Date.now())
  })

  orca.panels.handle('board.get', async ({ project, refresh }) => {
    await ensureScan(Boolean(refresh))
    const paths = new Map<string, string>()
    for (const s of sessions) if (s.project && s.projectPath && !paths.has(s.project)) paths.set(s.project, s.projectPath)
    const projects = [...paths.keys()].sort()
    const withBoard = projects.filter((p) => readBoard(paths.get(p)!))
    const pick = typeof project === 'string' && paths.has(project) ? project : withBoard[0] ?? projects[0] ?? ''
    return buildBoard(pick ? readBoard(paths.get(pick)!) : null, sessions.filter((s) => s.project === pick), pick, projects)
  })

  orca.panels.handle('session.get', async ({ id }) => {
    await ensureScan(false)
    const s = sessions.find((x) => x.id === id)
    return s ? sessionDetail(s) : null
  })

  orca.panels.handle('markers.add', async ({ label, day }) => {
    const text = label.trim().slice(0, 120)
    if (text) {
      const list = await markers(orca)
      list.push({ day: day ?? dayOf(Date.now()), label: text })
      list.sort((a, b) => (a.day < b.day ? -1 : 1))
      await orca.storage.set(MARKERS, list.slice(-50))
    }
    return { ok: true as const }
  })

  orca.panels.handle('markers.remove', async ({ day, label }) => {
    const list = await markers(orca)
    await orca.storage.set(MARKERS, list.filter((m) => !(m.day === day && m.label === label)))
    return { ok: true as const }
  })
}
