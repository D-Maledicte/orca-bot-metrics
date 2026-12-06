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
