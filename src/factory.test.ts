// The jump to Bot Factory: the note it leaves and the `orca plugin` commands it runs, against a fake Orca CLI.
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { FOCUS_FILE, leaveFocus, openFactory, teamName } from './factory'

/** A fake `orca` that answers `plugin list` with `plugins` and writes each `plugin open` to opened.log. */
function fakeOrca(dir: string, plugins: unknown): string {
  const cli = path.join(dir, 'orca')
  fs.writeFileSync(path.join(dir, 'list.json'), JSON.stringify({ ok: true, result: { plugins } }))
  fs.writeFileSync(
    cli,
    `#!/bin/sh\nif [ "$2" = list ]; then cat "${dir}/list.json"; exit 0; fi\nif [ "$2" = open ]; then echo "$@" >> "${dir}/opened.log"; echo '{"ok":true}'; exit 0; fi\nexit 2\n`
  )
  fs.chmodSync(cli, 0o755)
  return cli
}

test('names a bot as the team does', () => {
  assert.equal(teamName('Gilfoyle'), 'Gilfoyle')
  assert.equal(teamName('Demo-bot (Ubuntu)'), 'Demo-bot')
})

test('leaves a note for Bot Factory only where the project has a factory folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-metrics-factory-'))
  try {
    const repo = path.join(dir, 'demo')
    fs.mkdirSync(repo)
    execFileSync('git', ['init', '-q', repo])
    assert.equal(await leaveFocus(repo, 'Gilfoyle', 1000), false)
    fs.mkdirSync(path.join(repo, '.git', 'factory'))
    assert.equal(await leaveFocus(repo, 'Big-head (Ubuntu)', 1000), true)
    const note = JSON.parse(fs.readFileSync(path.join(repo, '.git', 'factory', FOCUS_FILE), 'utf8'))
    assert.deepEqual(note, { bot: 'Big-head', at: 1000 })
    assert.ok(!fs.existsSync(path.join(repo, '.git', 'factory', FOCUS_FILE + '.tmp')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('opens the Team view, an older Bot Factory, or says how to install it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-metrics-orca-'))
  const log = path.join(dir, 'opened.log')
  try {
    const team = [
      { pluginKey: 'acme.other', status: 'enabled', panels: [{ id: 'team' }] },
      { pluginKey: 'dev.bot-factory', status: 'disabled', panels: [{ id: 'bot-factory' }, { id: 'team' }] },
      { pluginKey: 'ngoclinh93qt.bot-factory', status: 'enabled', panels: [{ id: 'bot-factory' }, { id: 'team' }] }
    ]
    let r = await openFactory(fakeOrca(dir, team))
    assert.deepEqual(r, { opened: true, detail: '' })
    assert.equal(fs.readFileSync(log, 'utf8').trim(), 'plugin open ngoclinh93qt.bot-factory --panel team --json')

    fs.rmSync(log)
    r = await openFactory(fakeOrca(dir, [{ pluginKey: 'ngoclinh93qt.bot-factory', status: 'enabled', panels: [{ id: 'bot-factory' }] }]))
    assert.equal(r.opened, true)
    assert.ok(/no Team view/.test(r.detail))
    assert.equal(fs.readFileSync(log, 'utf8').trim(), 'plugin open ngoclinh93qt.bot-factory --panel bot-factory --json')

    fs.rmSync(log)
    r = await openFactory(fakeOrca(dir, [{ pluginKey: 'acme.other', panels: [] }]))
    assert.equal(r.opened, false)
    assert.ok(/orca plugin install ngoclinh93qt\/orca-bot-factory/.test(r.detail))
    assert.ok(!fs.existsSync(log))

    r = await openFactory(path.join(dir, 'no-such-orca'))
    assert.equal(r.opened, false)
    assert.ok(/Keep Orca open/.test(r.detail))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
