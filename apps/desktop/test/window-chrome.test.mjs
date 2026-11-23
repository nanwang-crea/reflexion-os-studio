import assert from 'node:assert/strict'
import { test } from 'node:test'
import vm from 'node:vm'
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const desktop = fileURLToPath(new URL('..', import.meta.url))
const platform = await build({
  entryPoints: [join(desktop, 'frontend/lib/platform.ts')],
  bundle: true,
  format: 'iife',
  globalName: 'Platform',
  write: false,
})

test('desktop window chrome excludes iOS/iPadOS while preserving Apple keyboard conventions', () => {
  for (const [navigator, mac, desktopMac] of [
    [{ platform: 'MacIntel', maxTouchPoints: 0 }, true, true],
    [{ platform: 'MacIntel', maxTouchPoints: 5 }, true, false],
    [{ platform: 'iPad', maxTouchPoints: 5 }, true, false],
    [{ platform: 'iPhone', maxTouchPoints: 5 }, true, false],
    [{ platform: 'Win32', maxTouchPoints: 0 }, false, false],
    [{ platform: 'Linux x86_64', maxTouchPoints: 0 }, false, false],
    [undefined, false, false],
  ]) {
    const context = vm.createContext(navigator ? { navigator } : {})
    vm.runInContext(platform.outputFiles[0].text, context)
    assert.equal(context.Platform.IS_MAC, mac)
    assert.equal(context.Platform.IS_MAC_DESKTOP, desktopMac)
  }
})

test('shared headers expose drag regions while file tabs retain their own drag-sort behavior', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'window-chrome-'))
  try {
    const outfile = join(directory, 'headers.cjs')
    await build({
      absWorkingDir: desktop,
      stdin: {
        resolveDir: desktop,
        loader: 'jsx',
        contents: `
      import React from 'react';
      import {renderToStaticMarkup} from 'react-dom/server';
      import {FileTabs} from './frontend/features/workspace/files/FileTabs';
      import {GitSourceTabs} from './frontend/features/workspace/git/GitSourceTabs';
      import {TopBar} from './frontend/components/TopBar';
      import {BrowserPanelHeader} from './frontend/features/browser/BrowserPanelHeader';
      const noop=()=>{};
      module.exports=renderToStaticMarkup(<>
        <TopBar contextTitle="测试标题" runtimeState="runtime-ready" statusLabel="" onToggleSidebar={noop} />
        <FileTabs openTabs={[{path:'src/a.ts',mode:'content'}]} activeTabId="src/a.ts" dirtyPaths={new Set()} onSelectTab={noop} onCloseTab={noop} onReorderTabs={noop}/>
        <GitSourceTabs source="workspace" workspaceCount={1} agentCount={0} agentAvailable={false} onChange={noop}/>
        <BrowserPanelHeader state={null} control={async()=>{}} expanded={false} onToggleExpanded={noop} onCollapse={noop}/>
      </>);
    `,
      },
      bundle: true,
      format: 'cjs',
      platform: 'node',
      jsx: 'automatic',
      loader: { '.css': 'empty' },
      outfile,
      logLevel: 'silent',
    })
    const html = createRequire(import.meta.url)(outfile)
    assert.equal((html.match(/data-tauri-drag-region="deep"/g) ?? []).length, 4)
    assert.match(
      html,
      /data-tab-path="src\/a.ts" data-tauri-drag-region="false"/,
    )
    assert.match(html, /role="tab"/)
    assert.match(html, /aria-label="关闭 a.ts"/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
