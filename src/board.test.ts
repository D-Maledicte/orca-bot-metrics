// The milestone board: reading <repo>/.git/factory/board.json (bot-board/1) and joining run tokens to its tasks.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { buildBoard, readBoard } from './board'

function repoWith(text: string | null): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-board-'))
  fs.mkdirSync(path.join(dir, '.git', 'factory'), { recursive: true })
  if (text !== null) fs.writeFileSync(path.join(dir, '.git', 'factory', 'board.json'), text)
  return dir
}

const BOARD = {
  schema: 'bot-board/1',
  time: '2026-12-07T09:00:00+07:00',
  milestones: [
    { title: 'G2 · Safety', goal: 'G2', due: '2026-12-15', open: 2, closed: 3, forecast: '2026-12-16', late: true, url: 'm1' },
    { title: 'Later', goal: '', due: null, open: 1, closed: 0, forecast: null, late: false, url: 'm2' },
  ],
  tasks: [
    { ref: 'issue#58', title: 'Crisis line', url: 'u58', milestone: 'G2 · Safety', stage: 'needs-human', promised: '2026-12-09', eta: null, pr: 0, stuck: ['needs-human-old'], who: 'owner', reason: 'stage:needs-human' },
    { ref: 'issue#215', title: 'Care window', url: 'u215', milestone: 'G2 · Safety', stage: 'review', promised: '2026-12-08', eta: '2026-12-10', pr: 7, stuck: ['eta-slipped'], who: 'Monica', reason: 'ETA later' },
    { ref: 'issue#180', title: 'Windows W7s', url: 'u180', milestone: 'Later', stage: 'idea', promised: null, eta: null, pr: 0, stuck: [], who: null, reason: null },
  ],
}

test('reads a bot-board/1 file and ignores a missing, broken or other-version one', () => {
  const ok = repoWith(JSON.stringify(BOARD))
  const none = repoWith(null)
  const broken = repoWith('{not json')
  const other = repoWith(JSON.stringify({ ...BOARD, schema: 'bot-board/2' }))
  try {
    assert.equal(readBoard(ok)?.tasks.length, 3)
    assert.equal(readBoard(none), null)
    assert.equal(readBoard(broken), null)
    assert.equal(readBoard(other), null)
  } finally {
    for (const d of [ok, none, broken, other]) fs.rmSync(d, { recursive: true, force: true })
  }
})

test('groups tasks under milestones, counts stuck and slipped work, and adds the tokens spent on each PR', () => {
  const sessions = [{ pr: 7, rows: [{ inp: 10, cw: 0, cr: 990, out: 0 }] }, { pr: 7, rows: [{ inp: 0, cw: 0, cr: 500, out: 0 }] }, { pr: 9, rows: [{ inp: 5, cw: 0, cr: 0, out: 0 }] }] as any
  const v = buildBoard(BOARD as any, sessions, 'puff', ['puff'])
  assert.deepEqual(v.milestones.map((m) => [m.title, m.tasks.map((t) => t.ref).join(','), m.stuck, m.slipped, m.done]), [
    ['G2 · Safety', 'issue#58,issue#215', 2, 1, 0.6],
    ['Later', 'issue#180', 0, 0, 0],
  ])
  assert.equal(v.milestones[0].tasks.find((t) => t.ref === 'issue#215')!.tokens, 1500)
  assert.deepEqual([v.totals.open, v.totals.stuck, v.totals.late], [3, 2, 1])
})

test('a project without a board says so', () => {
  const v = buildBoard(null, [], 'kupo-site', ['kupo-site'])
  assert.equal(v.milestones.length, 0)
  assert.equal(v.missing, true)
})

const RICH = {
  schema: 'bot-board/1',
  time: '2026-12-07T09:00:00+07:00',
  milestones: [
    { title: 'G2 · Opens safely', goal: 'G2', due: '2026-12-20', open: 4, closed: 2, forecast: '2026-12-18', late: false, url: 'm1', start: '2026-12-01' },
    { title: 'G2 · Alive', goal: 'G2', due: '2027-01-03', open: 1, closed: 0, forecast: '2027-01-06', late: true, url: 'm2', start: '2026-12-02' },
    { title: 'G1 · Store', goal: 'G1', due: '2027-01-04', open: 1, closed: 1, forecast: '2026-12-20', late: false, url: 'm3', start: '2026-12-03' },
    { title: 'Later', goal: '', due: null, open: 1, closed: 0, forecast: null, late: false, url: 'm4', start: '2026-12-01' },
  ],
  tasks: [
    { ref: 'issue#1', title: 'A', url: 'u1', milestone: 'G2 · Opens safely', stage: 'review', promised: null, eta: '2026-12-10', pr: 0, stuck: [], who: null, reason: null, stuck_h: null },
    { ref: 'issue#2', title: 'B', url: 'u2', milestone: 'G2 · Opens safely', stage: 'building', promised: null, eta: '2026-12-12', pr: 0, stuck: ['stage-old'], who: 'builder', reason: 'slow', stuck_h: 30 },
    { ref: 'issue#3', title: 'C', url: 'u3', milestone: 'G2 · Opens safely', stage: 'ready', promised: null, eta: '2026-12-18', pr: 0, stuck: [], who: null, reason: null, stuck_h: null },
    { ref: 'issue#4', title: 'D', url: 'u4', milestone: 'G2 · Opens safely', stage: 'needs-human', promised: null, eta: null, pr: 0, stuck: ['needs-human-old'], who: 'owner', reason: 'lend the mouse', stuck_h: 200 },
    { ref: 'issue#5', title: 'E', url: 'u5', milestone: 'G2 · Alive', stage: 'design', promised: null, eta: null, pr: 0, stuck: ['preready-old'], who: 'Monica', reason: 'no design', stuck_h: 100 },
    { ref: 'issue#6', title: 'F', url: 'u6', milestone: 'G1 · Store', stage: 'qa', promised: null, eta: '2026-12-20', pr: 0, stuck: [], who: null, reason: null, stuck_h: null },
    { ref: 'issue#7', title: 'G', url: 'u7', milestone: 'Later', stage: 'idea', promised: null, eta: null, pr: 0, stuck: ['needs-human-old'], who: 'owner', reason: 'buy Steamworks', stuck_h: 10 },
  ],
  done_per_day: [{ date: '2026-12-06', count: 3 }, { date: '2026-12-07', count: 1 }],
}

test('each milestone gets its stage split, status and the work waiting on the owner', () => {
  const v = buildBoard(RICH as any, [], 'puff', ['puff'])
  const by = Object.fromEntries(v.milestones.map((m) => [m.title, m]))
  assert.deepEqual(by['G2 · Opens safely'].parts, { done: 2, ship: 1, build: 1, queue: 1, early: 1 })
  assert.deepEqual(v.milestones.map((m) => [m.title, m.status]), [
    ['G2 · Opens safely', 'risk'], ['G2 · Alive', 'late'], ['G1 · Store', 'ok'], ['Later', 'parked'],
  ])
  assert.equal(by['G2 · Opens safely'].you, 1)
  assert.equal(by['G2 · Opens safely'].total, 6)
  assert.equal(by['G2 · Opens safely'].start, '2026-12-01')
})

test('the overview answers what is next, what is done, what is stuck and what waits on the owner', () => {
  const o = buildBoard(RICH as any, [], 'puff', ['puff']).overview
  assert.equal(o.today, '2026-12-07')
  assert.deepEqual([o.dated, o.ok, o.risk, o.late], [3, 1, 1, 1])
  assert.deepEqual([o.done, o.total], [3, 9])
  assert.deepEqual([o.inProgress, o.stuck, o.you], [3, 4, 2])
  assert.deepEqual(o.next, { title: 'G2 · Opens safely', due: '2026-12-20', forecast: '2026-12-18', status: 'risk', daysLeft: 13 })
  assert.deepEqual(o.aging, [1, 1, 1, 1])
  assert.deepEqual(o.waiting.map((w) => [w.ref, w.stuck_h, w.milestone]), [['issue#4', 200, 'G2 · Opens safely'], ['issue#7', 10, 'Later']])
  assert.deepEqual(o.donePerDay, [{ date: '2026-12-06', count: 3 }, { date: '2026-12-07', count: 1 }])
})

test('an older board file without the overview fields still builds', () => {
  const o = buildBoard(BOARD as any, [], 'puff', ['puff']).overview
  assert.deepEqual(o.donePerDay, [])
  assert.deepEqual(o.aging, [0, 0, 0, 0])
  assert.equal(o.next?.title, 'G2 · Safety')
})

test('dated milestones come first by due date, and a stale GitHub count never hides listed tasks', () => {
  const b = { ...RICH, milestones: [RICH.milestones[3], RICH.milestones[1], { ...RICH.milestones[2], open: 0, closed: 0 }, RICH.milestones[0]] }
  const v = buildBoard(b as any, [], 'puff', ['puff'])
  assert.deepEqual(v.milestones.map((m) => m.title), ['G2 · Opens safely', 'G2 · Alive', 'G1 · Store', 'Later'])
  assert.equal(v.milestones.find((m) => m.title === 'G1 · Store')!.total, 1)
})
