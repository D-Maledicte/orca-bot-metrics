// The milestone board: what a project's factory says about its milestones and tasks (promised date, current ETA,
// what is stuck and why), read from <repo>/.git/factory/board.json (the bot-board/1 file, spec/bot-board/), joined
// with the tokens the bots spent on each task's PR. Pure apart from readBoard; numbers, titles and links only.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { total, type Session } from './collect'

export const BOARD_SCHEMA = 'bot-board/1'

export type BoardMilestone = { title: string; goal: string; due: string | null; open: number; closed: number; forecast: string | null; late: boolean; url: string; start?: string | null }
export type BoardTask = {
  ref: string; title: string; url: string; milestone: string | null; stage: string
  promised: string | null; eta: string | null; pr: number; stuck: string[]; who: string | null; reason: string | null
  stuck_h?: number | null
}
export type DayCount = { date: string; count: number }
export type BoardFile = { schema: string; time: string; milestones: BoardMilestone[]; tasks: BoardTask[]; done_per_day?: DayCount[] }

export type TaskView = BoardTask & { tokens: number; slipped: boolean }
/** Where a milestone's tasks are: done (closed), ship (review, QA, approved), build (building, rework), queue (ready),
 * early (not ready yet: idea, design, arch, needs a person, polish). */
export type Parts = { done: number; ship: number; build: number; queue: number; early: number }
/** ok: forecast at least 3 days before due; risk: less; late: after due; unknown: no forecast yet; parked: no due date. */
export type Status = 'ok' | 'risk' | 'late' | 'unknown' | 'parked'
export type MilestoneView = BoardMilestone & {
  tasks: TaskView[]; stuck: number; slipped: number; done: number
  start: string | null; parts: Parts; status: Status; total: number; you: number; tokens: number
}
export type Waiting = { ref: string; title: string; url: string; reason: string | null; stuck_h: number | null; milestone: string | null }
export type Overview = {
  today: string
  dated: number; ok: number; risk: number; late: number
  done: number; total: number
  inProgress: number; stuck: number; you: number
  next: { title: string; due: string; forecast: string | null; status: Status; daysLeft: number } | null
  aging: [number, number, number, number]
  waiting: Waiting[]
  donePerDay: DayCount[]
}
export type BoardView = {
  project: string
  projects: string[]
  time: string
  missing: boolean
  milestones: MilestoneView[]
  totals: { open: number; stuck: number; late: number }
  overview: Overview
}

const SHIP = ['review', 'qa', 'approved'], BUILD = ['building', 'rework']
const RISK_DAYS = 3
const dayNum = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5

function statusOf(due: string | null, forecast: string | null): Status {
  if (!due) return 'parked'
  if (!forecast) return 'unknown'
  const spare = dayNum(due) - dayNum(forecast)
  return spare < 0 ? 'late' : spare < RISK_DAYS ? 'risk' : 'ok'
}

const EMPTY_OVERVIEW: Overview = { today: '', dated: 0, ok: 0, risk: 0, late: 0, done: 0, total: 0, inProgress: 0, stuck: 0, you: 0, next: null, aging: [0, 0, 0, 0], waiting: [], donePerDay: [] }

/** The project's board file, or null when it is missing, unreadable or another version. */
export function readBoard(projectPath: string): BoardFile | null {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(projectPath, '.git', 'factory', 'board.json'), 'utf8'))
    if (!d || d.schema !== BOARD_SCHEMA || !Array.isArray(d.milestones) || !Array.isArray(d.tasks)) return null
    return d as BoardFile
  } catch {
    return null
  }
}

const NO_MILESTONE = '(no milestone)'

export function buildBoard(board: BoardFile | null, sessions: Session[], project: string, projects: string[]): BoardView {
  if (!board) return { project, projects, time: '', missing: true, milestones: [], totals: { open: 0, stuck: 0, late: 0 }, overview: EMPTY_OVERVIEW }
  const byPr = new Map<number, number>()
  for (const s of sessions) if (s.pr) byPr.set(s.pr, (byPr.get(s.pr) ?? 0) + s.rows.reduce((a, r) => a + total(r), 0))
  const tasks: TaskView[] = board.tasks.map((t) => ({
    ...t,
    tokens: t.pr ? byPr.get(t.pr) ?? 0 : 0,
    slipped: Boolean(t.promised && t.eta && t.eta > t.promised),
  }))
  const blank = () => ({ tasks: [], stuck: 0, slipped: 0, done: 0, parts: { done: 0, ship: 0, build: 0, queue: 0, early: 0 }, status: 'parked' as Status, total: 0, you: 0, tokens: 0 })
  const ms: MilestoneView[] = board.milestones.map((m) => ({ ...m, start: m.start ?? null, ...blank() }))
  const find = (title: string | null) => {
    let m = ms.find((x) => x.title === (title ?? NO_MILESTONE))
    if (!m) ms.push((m = { title: title ?? NO_MILESTONE, goal: '', due: null, open: 0, closed: 0, forecast: null, late: false, url: '', start: null, ...blank() }))
    return m
  }
  for (const t of tasks) {
    const m = find(t.milestone)
    m.tasks.push(t)
    if (t.stuck.length) m.stuck++
    if (t.slipped) m.slipped++
    if (t.who === 'owner') m.you++
    m.tokens += t.tokens
    m.parts[SHIP.includes(t.stage) ? 'ship' : BUILD.includes(t.stage) ? 'build' : t.stage === 'ready' ? 'queue' : 'early']++
  }
  for (const m of ms) {
    m.open = Math.max(m.open, m.tasks.length) // GitHub's milestone counts lag behind a fresh triage
    m.done = m.open + m.closed ? Math.round((m.closed / (m.open + m.closed)) * 100) / 100 : 0
    m.parts.done = m.closed
    m.total = m.open + m.closed
    m.status = statusOf(m.due, m.forecast)
  }
  ms.sort((a, b) => (a.due ? 0 : a.title === NO_MILESTONE ? 2 : 1) - (b.due ? 0 : b.title === NO_MILESTONE ? 2 : 1) || (a.due ?? '').localeCompare(b.due ?? ''))
  return {
    project, projects, time: board.time, missing: false,
    milestones: ms,
    totals: { open: tasks.length, stuck: tasks.filter((t) => t.stuck.length).length, late: ms.filter((m) => m.late).length },
    overview: overview(board, ms, tasks),
  }
}

function overview(board: BoardFile, ms: MilestoneView[], tasks: TaskView[]): Overview {
  const today = board.time.slice(0, 10)
  const dated = ms.filter((m) => m.due)
  const count = (s: Status) => dated.filter((m) => m.status === s).length
  const open = dated.filter((m) => m.open > 0).sort((a, b) => a.due!.localeCompare(b.due!))
  const n = open[0] ?? null
  const stuck = tasks.filter((t) => t.stuck.length)
  const aging: [number, number, number, number] = [0, 0, 0, 0]
  for (const t of stuck) if (typeof t.stuck_h === 'number') aging[t.stuck_h < 24 ? 0 : t.stuck_h < 72 ? 1 : t.stuck_h < 168 ? 2 : 3]++
  return {
    today,
    dated: dated.length, ok: count('ok'), risk: count('risk'), late: count('late'),
    done: dated.reduce((a, m) => a + m.closed, 0), total: dated.reduce((a, m) => a + m.total, 0),
    inProgress: tasks.filter((t) => SHIP.includes(t.stage) || BUILD.includes(t.stage)).length,
    stuck: stuck.length, you: tasks.filter((t) => t.who === 'owner').length,
    next: n && { title: n.title, due: n.due!, forecast: n.forecast, status: n.status, daysLeft: dayNum(n.due!) - dayNum(today) },
    aging,
    waiting: tasks.filter((t) => t.who === 'owner').sort((a, b) => (b.stuck_h ?? 0) - (a.stuck_h ?? 0))
      .map((t) => ({ ref: t.ref, title: t.title, url: t.url, reason: t.reason, stuck_h: t.stuck_h ?? null, milestone: t.milestone })),
    donePerDay: Array.isArray(board.done_per_day) ? board.done_per_day : [],
  }
}
