import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import {
  mkdtemp,
  mkdir,
  copyFile,
  writeFile,
  readFile,
  rm,
  access,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function fixture(t, version, platform = 'Darwin', exitCode = '0') {
  const root = await mkdtemp(join(tmpdir(), 'macos dmg test '))
  t.after(() => rm(root, { recursive: true, force: true }))
  const scripts = join(root, 'scripts')
  const bin = join(root, 'bin')
  const desktop = join(root, 'apps', 'desktop')
  const bundle = join(desktop, 'src-tauri', 'target', 'release', 'bundle')
  const app = join(bundle, 'macos', 'ReflexionOS Studio.app')
  await mkdir(scripts, { recursive: true })
  await mkdir(bin)
  await mkdir(app, { recursive: true })
  await writeFile(join(app, 'fixture.txt'), 'app content')
  await writeFile(join(desktop, 'package.json'), '{"version":"0.1.0"}')
  await copyFile(
    new URL('../package-macos-dmg.sh', import.meta.url),
    join(scripts, 'package-macos-dmg.sh'),
  )
  for (const command of ['uname', 'sw_vers', 'diskutil', 'hdiutil']) {
    await writeFile(
      join(bin, command),
      `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const command = path.basename(process.argv[1]);
if (command === 'uname') console.log(args[0] === '-s' ? process.env.DMG_TEST_PLATFORM : 'arm64');
else if (command === 'sw_vers') console.log(process.env.DMG_TEST_VERSION);
else {
  const source = command === 'diskutil' ? args.at(-2) : args[args.indexOf('-srcfolder') + 1];
  const destination = args.at(-1);
  fs.appendFileSync(process.env.DMG_TEST_LOG, JSON.stringify({command, args, source, destination}) + '\\n');
  if (!fs.lstatSync(path.join(source, 'Applications')).isSymbolicLink() ||
      fs.readlinkSync(path.join(source, 'Applications')) !== '/Applications' ||
      fs.readFileSync(path.join(source, 'ReflexionOS Studio.app', 'fixture.txt'), 'utf8') !== 'app content') process.exit(99);
  if (fs.existsSync(destination)) process.exit(98);
  if (process.env.DMG_TEST_EXIT !== '0') process.exit(Number(process.env.DMG_TEST_EXIT));
  fs.writeFileSync(destination, 'test disk image');
}
`,
      { mode: 0o755 },
    )
  }
  const output = join(bundle, 'dmg', 'ReflexionOS Studio_0.1.0_aarch64.dmg')
  await mkdir(join(bundle, 'dmg'))
  await writeFile(output, 'previous image')
  const log = join(root, 'commands.jsonl')
  const result = spawnSync('bash', [join(scripts, 'package-macos-dmg.sh')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      DMG_TEST_PLATFORM: platform,
      DMG_TEST_VERSION: version,
      DMG_TEST_LOG: log,
      DMG_TEST_EXIT: exitCode,
    },
    encoding: 'utf8',
  })
  return { result, output, log }
}

for (const version of ['27.2.1', '28.0', '26.7', '15.6']) {
  test(
    `macOS ${version} uses the supported DMG command and preserves layout`,
    { skip: process.platform === 'win32' },
    async (t) => {
      const { result, output, log } = await fixture(t, version)
      assert.equal(result.status, 0, result.stderr)
      const calls = (await readFile(log, 'utf8'))
        .trim()
        .split('\n')
        .map(JSON.parse)
      assert.equal(calls.length, 1)
      const call = calls[0]
      if (Number(version.split('.')[0]) >= 27) {
        assert.equal(call.command, 'diskutil')
        assert.deepEqual(call.args, [
          'image',
          'create',
          'from',
          '--volumeName',
          'ReflexionOS Studio',
          '--format',
          'UDZO',
          call.source,
          output,
        ])
      } else {
        assert.equal(call.command, 'hdiutil')
        assert.deepEqual(call.args, [
          'create',
          '-volname',
          'ReflexionOS Studio',
          '-srcfolder',
          call.source,
          '-ov',
          '-format',
          'UDZO',
          '-imagekey',
          'zlib-level=9',
          output,
        ])
      }
      assert.equal(await readFile(output, 'utf8'), 'test disk image')
      assert.match(result.stdout, /DMG created:/)
      await assert.rejects(access(call.source), { code: 'ENOENT' })
    },
  )
}

test(
  'modern DMG failures propagate without retrying deprecated commands',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { result, log } = await fixture(t, '27.2.1', 'Darwin', '42')
    assert.equal(result.status, 42)
    assert.doesNotMatch(result.stdout, /DMG created:/)
    const call = JSON.parse((await readFile(log, 'utf8')).trim())
    assert.equal(call.command, 'diskutil')
    await assert.rejects(access(call.source), { code: 'ENOENT' })
  },
)

test(
  'non-macOS packaging does not invoke disk image tools',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { result, output, log } = await fixture(t, '27.2.1', 'Linux')
    assert.equal(result.status, 0, result.stderr)
    await assert.rejects(access(log), { code: 'ENOENT' })
    assert.equal(await readFile(output, 'utf8'), 'previous image')
  },
)
