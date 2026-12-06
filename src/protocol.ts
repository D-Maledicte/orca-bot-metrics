// The panel <-> worker contract, declared once: panel/app.js and src/worker.ts both follow it.
import type { BoardView } from './board'
import type { CanvasData } from './canvas'
import type { Filter, SessionDetail, Summary } from './summary'

declare module 'orca' {
  interface PluginRequests {
    /** Numbers for the last `days` days (and the same span before it, for comparison). `refresh` forces a rescan. */
    'metrics.get': { input: { days: number; refresh?: boolean; filter?: Filter }; output: Summary }
    /** One run in full: tokens by category and key, and each model call for the replay. */
    'session.get': { input: { id: string }; output: SessionDetail | null }
    /** Adds a dated note ("what changed that day"), shown beside the daily numbers. */
    /** The bot canvas for one project: tasks with their history, bots with their runs, the observed workflow. */
    'canvas.get': { input: { hours: number; project?: string; refresh?: boolean }; output: CanvasData }
    /** Milestones and tasks of one project from its factory's board file, with the tokens spent on each task. */
    'board.get': { input: { project?: string; refresh?: boolean }; output: BoardView }
    'markers.add': { input: { label: string; day?: string }; output: { ok: true } }
    'markers.remove': { input: { day: string; label: string }; output: { ok: true } }
  }
}
