// The milestone board: what a project's factory says about its milestones and tasks (promised date, current ETA,
// what is stuck and why), read from <repo>/.git/factory/board.json (the bot-board/1 file, spec/bot-board/), joined
// with the tokens the bots spent on each task's PR. Pure apart from readBoard; numbers, titles and links only.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { total, type Session } from './collect'

export const BOARD_SCHEMA = 'bot-board/1'

export type BoardMilestone = { title: string; goal: string; due: string | null; open: number; closed: number; forecast: string | null; late: boolean; url: string }
export type BoardTask = {
  ref: string; title: string; url: string; milestone: string | null; stage: string
  promised: string | null; eta: string | null; pr: number; stuck: string[]; who: string | null; reason: string | null
}
export type BoardFile = { schema: string; time: string; milestones: BoardMilestone[]; tasks: BoardTask[] }

export type TaskView = BoardTask & { tokens: number; slipped: boolean }
export type MilestoneView = BoardMilestone & { tasks: TaskView[]; stuck: number; slipped: number; done: number }
export type BoardView = {
  project: string
  projects: string[]
  time: string
  missing: boolean
  milestones: MilestoneView[]
  totals: { open: number; stuck: number; late: number }
}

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
  if (!board) return { project, projects, time: '', missing: true, milestones: [], totals: { open: 0, stuck: 0, late: 0 } }
  const byPr = new Map<number, number>()
  for (const s of sessions) if (s.pr) byPr.set(s.pr, (byPr.get(s.pr) ?? 0) + s.rows.reduce((a, r) => a + total(r), 0))
  const tasks: TaskView[] = board.tasks.map((t) => ({
    ...t,
    tokens: t.pr ? byPr.get(t.pr) ?? 0 : 0,
    slipped: Boolean(t.promised && t.eta && t.eta > t.promised),
  }))
  const ms: MilestoneView[] = board.milestones.map((m) => ({ ...m, tasks: [], stuck: 0, slipped: 0, done: 0 }))
  const find = (title: string | null) => {
    let m = ms.find((x) => x.title === (title ?? NO_MILESTONE))
    if (!m) ms.push((m = { title: title ?? NO_MILESTONE, goal: '', due: null, open: 0, closed: 0, forecast: null, late: false, url: '', tasks: [], stuck: 0, slipped: 0, done: 0 }))
    return m
  }
  for (const t of tasks) {
    const m = find(t.milestone)
    m.tasks.push(t)
    if (t.stuck.length) m.stuck++
    if (t.slipped) m.slipped++
  }
  for (const m of ms) {
    if (!m.url && !m.open) m.open = m.tasks.length
    m.done = m.open + m.closed ? Math.round((m.closed / (m.open + m.closed)) * 100) / 100 : 0
  }
  return {
    project, projects, time: board.time, missing: false,
    milestones: ms,
    totals: { open: tasks.length, stuck: tasks.filter((t) => t.stuck.length).length, late: ms.filter((m) => m.late).length },
  }
}
