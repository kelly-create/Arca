import { describe, expect, it } from 'vitest'
import { installedElectronCandidates } from './orcad-browser-provider'

describe('installedElectronCandidates', () => {
  it('enumerates old and new Windows install directories and executable names', () => {
    const env = {
      LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local',
      ProgramFiles: 'C:\\Program Files'
    }
    const candidates = installedElectronCandidates('win32', 'C:\\Users\\alice', env)
    expect(candidates).toEqual([
      'C:\\Users\\alice\\AppData\\Local\\Programs\\Arca\\Arca.exe',
      'C:\\Users\\alice\\AppData\\Local\\Programs\\Arca\\Orca.exe',
      'C:\\Users\\alice\\AppData\\Local\\Programs\\Orca\\Arca.exe',
      'C:\\Users\\alice\\AppData\\Local\\Programs\\Orca\\Orca.exe',
      'C:\\Program Files\\Arca\\Arca.exe',
      'C:\\Program Files\\Arca\\Orca.exe',
      'C:\\Program Files\\Orca\\Arca.exe',
      'C:\\Program Files\\Orca\\Orca.exe'
    ])
  })

  it('enumerates old and new macOS app bundles', () => {
    const candidates = installedElectronCandidates('darwin', '/Users/alice', {})
    expect(candidates).toEqual([
      '/Applications/Arca.app/Contents/MacOS/Arca',
      '/Users/alice/Applications/Arca.app/Contents/MacOS/Arca',
      '/Applications/Orca.app/Contents/MacOS/Orca',
      '/Users/alice/Applications/Orca.app/Contents/MacOS/Orca'
    ])
  })

  it('enumerates both Linux system-package roots', () => {
    const candidates = installedElectronCandidates('linux', '/home/alice', {})
    expect(candidates).toContain('/opt/Arca/orca-ide')
    expect(candidates).toContain('/opt/Orca/orca-ide')
  })
})
