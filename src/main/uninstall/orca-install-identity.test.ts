import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '', getName: () => 'Arca' },
  shell: {}
}))

import type { OrcaUninstallPlan } from '../../shared/uninstall/orca-uninstall-types'
import { resolveOrcaInstallIdentity } from './orca-install-identity'
import { runOrcaUninstallStep, type OrcaUninstallHost } from './orca-uninstall-cleanup'

const winEnv = {
  LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local',
  ProgramFiles: 'C:\\Program Files'
}

function existsIn(paths: string[]): (path: string) => Promise<boolean> {
  const lower = new Set(paths.map((path) => path.toLowerCase()))
  return async (path) => lower.has(path.toLowerCase())
}

describe('resolveOrcaInstallIdentity', () => {
  const dirs: string[] = []

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function makeHome(): string {
    const home = mkdtempSync(join(tmpdir(), 'orca-uninstall-identity-'))
    dirs.push(home)
    return home
  }

  it('finds an older Windows install when Arca and Orca are both installed', async () => {
    const own = 'C:\\Users\\alice\\AppData\\Local\\Programs\\Arca\\Arca.exe'
    const oldDir = 'C:\\Users\\alice\\AppData\\Local\\Programs\\Orca'
    const identity = await resolveOrcaInstallIdentity({
      platform: 'win32',
      isPackaged: true,
      exePath: own,
      homeDir: 'C:\\Users\\alice',
      env: winEnv,
      linuxPackageType: null,
      exists: existsIn([own, `${oldDir}\\Orca.exe`])
    })
    expect(identity.otherOrcaBuildName).toBe(`Orca in ${oldDir}`)
  })

  it('finds a newer Windows install when uninstalling the old install', async () => {
    const own = 'C:\\Users\\alice\\AppData\\Local\\Programs\\Orca\\Orca.exe'
    const newDir = 'C:\\Users\\alice\\AppData\\Local\\Programs\\Arca'
    const identity = await resolveOrcaInstallIdentity({
      platform: 'win32',
      isPackaged: true,
      exePath: own,
      homeDir: 'C:\\Users\\alice',
      env: winEnv,
      linuxPackageType: null,
      exists: existsIn([own, `${newDir}\\Arca.exe`])
    })
    expect(identity.otherOrcaBuildName).toBe(`Arca in ${newDir}`)
  })

  it('skips its own Windows install even when both executable names are present', async () => {
    const own = 'C:\\Users\\alice\\AppData\\Local\\Programs\\Arca\\Arca.exe'
    const ownDir = 'C:\\Users\\alice\\AppData\\Local\\Programs\\Arca'
    const identity = await resolveOrcaInstallIdentity({
      platform: 'win32',
      isPackaged: true,
      exePath: own,
      homeDir: 'C:\\Users\\alice',
      env: winEnv,
      linuxPackageType: null,
      exists: existsIn([own, `${ownDir}\\Orca.exe`])
    })
    expect(identity.otherOrcaBuildName).toBeNull()
  })

  it('finds an older per-machine Windows install', async () => {
    const own = 'C:\\Users\\alice\\AppData\\Local\\Programs\\Arca\\Arca.exe'
    const oldDir = 'C:\\Program Files\\Orca'
    const identity = await resolveOrcaInstallIdentity({
      platform: 'win32',
      isPackaged: true,
      exePath: own,
      homeDir: 'C:\\Users\\alice',
      env: winEnv,
      linuxPackageType: null,
      exists: existsIn([own, `${oldDir}\\Orca.exe`])
    })
    expect(identity.otherOrcaBuildName).toBe(`Orca in ${oldDir}`)
  })

  it('recognizes both macOS bundle IDs and skips its own bundle', async () => {
    const ARCA_BUNDLE_ID = 'com.kellycreate.arca'
    const ORCA_BUNDLE_ID = 'com.stablyai.orca'
    const plist = (bundleId: string) =>
      `<plist><dict><key>CFBundleIdentifier</key><string>${bundleId}</string></dict></plist>`
    const cases: Array<{
      label: string
      ownName: string
      ownId: string
      otherApps: Record<string, string>
      expected: string | null
    }> = [
      {
        label: 'Arca -> Orca',
        ownName: 'Arca',
        ownId: ARCA_BUNDLE_ID,
        otherApps: { 'Orca.app': ORCA_BUNDLE_ID },
        expected: 'Orca'
      },
      {
        label: 'Orca -> Arca',
        ownName: 'Orca',
        ownId: ORCA_BUNDLE_ID,
        otherApps: { 'Arca.app': ARCA_BUNDLE_ID },
        expected: 'Arca'
      },
      {
        label: 'Arca -> another Arca',
        ownName: 'Arca',
        ownId: ARCA_BUNDLE_ID,
        otherApps: { 'Arca Preview.app': ARCA_BUNDLE_ID },
        expected: 'Arca Preview'
      },
      {
        label: 'Arca skips its own bundle',
        ownName: 'Arca',
        ownId: ARCA_BUNDLE_ID,
        otherApps: {},
        expected: null
      },
      {
        label: 'Orca skips its own bundle',
        ownName: 'Orca',
        ownId: ORCA_BUNDLE_ID,
        otherApps: {},
        expected: null
      }
    ]
    for (const testCase of cases) {
      const apps: Record<string, string> = {
        [`${testCase.ownName}.app`]: testCase.ownId,
        ...testCase.otherApps
      }
      const plists = new Map(
        Object.entries(apps).map(([appName, bundleId]) => [
          `/Applications/${appName}/Contents/Info.plist`,
          plist(bundleId)
        ])
      )
      const identity = await resolveOrcaInstallIdentity({
        platform: 'darwin',
        isPackaged: true,
        exePath: `/Applications/${testCase.ownName}.app/Contents/MacOS/${testCase.ownName}`,
        homeDir: '/Users/alice',
        env: {},
        linuxPackageType: null,
        listDir: async (dir) => (dir === '/Applications' ? Object.keys(apps) : []),
        readText: async (path) => plists.get(path) ?? null
      })
      expect(identity.otherOrcaBuildName, testCase.label).toBe(testCase.expected)
    }
  })

  it.each([
    {
      label: 'Arca -> Orca',
      ownName: 'Arca',
      ownId: 'com.kellycreate.arca',
      otherName: 'Orca',
      otherId: 'com.stablyai.orca',
      expectedOther: 'Orca'
    },
    {
      label: 'Orca -> Arca',
      ownName: 'Orca',
      ownId: 'com.stablyai.orca',
      otherName: 'Arca',
      otherId: 'com.kellycreate.arca',
      expectedOther: 'Arca'
    },
    {
      label: 'Arca -> another Arca',
      ownName: 'Arca',
      ownId: 'com.kellycreate.arca',
      otherName: 'Arca Preview',
      otherId: 'com.kellycreate.arca',
      expectedOther: 'Arca Preview'
    }
  ])('keeps shared ~/.orca/agent-hooks for macOS $label', async (testCase) => {
    const home = makeHome()
    const hooksDir = join(home, '.orca', 'agent-hooks')
    mkdirSync(hooksDir, { recursive: true })
    const hookFile = join(hooksDir, 'hook.sh')
    writeFileSync(hookFile, '#!/bin/sh\n')
    const apps: Record<string, string> = {
      [`${testCase.ownName}.app`]: testCase.ownId,
      [`${testCase.otherName}.app`]: testCase.otherId
    }
    const plists = new Map(
      Object.entries(apps).map(([appName, bundleId]) => [
        `/Applications/${appName}/Contents/Info.plist`,
        `<plist><dict><key>CFBundleIdentifier</key><string>${bundleId}</string></dict></plist>`
      ])
    )
    const identity = await resolveOrcaInstallIdentity({
      platform: 'darwin',
      isPackaged: true,
      exePath: `/Applications/${testCase.ownName}.app/Contents/MacOS/${testCase.ownName}`,
      homeDir: '/Users/alice',
      env: {},
      linuxPackageType: null,
      listDir: async (dir) => (dir === '/Applications' ? Object.keys(apps) : []),
      readText: async (path) => plists.get(path) ?? null
    })
    expect(identity.otherOrcaBuildName).toBe(testCase.expectedOther)
    const plan: OrcaUninstallPlan = {
      installKind: 'mac-app',
      agents: [],
      cliCommand: null,
      backgroundService: null,
      hookScripts: { location: '~/.orca/agent-hooks', state: 'present', detail: null },
      hosts: [],
      terminalDaemon: null,
      otherOrcaBuildName: identity.otherOrcaBuildName,
      appPath: identity.appPath,
      removeAppCommand: identity.removeAppCommand
    }
    const host = { homeDir: home } as OrcaUninstallHost
    const next = await runOrcaUninstallStep(plan, 'hook-scripts', host)
    expect(next.hookScripts?.state).toBe('kept-shared')
    expect(existsSync(hookFile)).toBe(true)
  })

  it('recognizes both Linux system-package roots', async () => {
    const ownImage = '/home/alice/Downloads/Arca.AppImage'
    const old = await resolveOrcaInstallIdentity({
      platform: 'linux',
      isPackaged: true,
      exePath: ownImage,
      homeDir: '/home/alice',
      env: { APPIMAGE: ownImage },
      linuxPackageType: null,
      exists: existsIn(['/opt/Orca/orca-ide'])
    })
    expect(old.otherOrcaBuildName).toBe('Orca (system package)')

    const both = await resolveOrcaInstallIdentity({
      platform: 'linux',
      isPackaged: true,
      exePath: ownImage,
      homeDir: '/home/alice',
      env: { APPIMAGE: ownImage },
      linuxPackageType: null,
      exists: existsIn(['/opt/Arca/orca-ide', '/opt/Orca/orca-ide'])
    })
    expect(both.otherOrcaBuildName).toBe('Arca (system package)')
  })

  it('keeps shared ~/.orca/agent-hooks while another build is installed', async () => {
    const home = makeHome()
    const hooksDir = join(home, '.orca', 'agent-hooks')
    mkdirSync(hooksDir, { recursive: true })
    const hookFile = join(hooksDir, 'hook.sh')
    writeFileSync(hookFile, '#!/bin/sh\n')
    const plan: OrcaUninstallPlan = {
      installKind: 'windows-installer',
      agents: [],
      cliCommand: null,
      backgroundService: null,
      hookScripts: { location: '~/.orca/agent-hooks', state: 'present', detail: null },
      hosts: [],
      terminalDaemon: null,
      otherOrcaBuildName: 'Orca in C:\\Users\\alice\\AppData\\Local\\Programs\\Orca',
      appPath: null,
      removeAppCommand: null
    }
    const host = { homeDir: home } as OrcaUninstallHost
    const next = await runOrcaUninstallStep(plan, 'hook-scripts', host)
    expect(next.hookScripts?.state).toBe('kept-shared')
    expect(existsSync(hookFile)).toBe(true)
  })
})
