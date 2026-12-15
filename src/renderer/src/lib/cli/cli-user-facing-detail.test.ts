import { afterEach, describe, expect, it } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { formatCliUserFacingDetail } from './cli-user-facing-detail'

describe('formatCliUserFacingDetail', () => {
  afterEach(async () => {
    await setRendererUiLanguage('en')
  })

  it('localizes server-managed, AppImage, and WSL status details', async () => {
    await setRendererUiLanguage('zh-Hant')

    expect(
      formatCliUserFacingDetail(
        'CLI registration is managed on the Orca server, not in the web browser.'
      )
    ).toBe('CLI 註冊由 Arca 伺服器管理，而非在網頁瀏覽器中進行。')
    expect(
      formatCliUserFacingDetail(
        '/usr/local/bin/orca does not point to the current Orca AppImage payload.'
      )
    ).toBe('/usr/local/bin/orca 未指向目前的 Arca AppImage 內容。')
    expect(
      formatCliUserFacingDetail(
        'Ubuntu is no longer an installed WSL distro, so nothing is registered in it.'
      )
    ).toBe('Ubuntu 已不再是已安裝的 WSL 發行版，因此其中沒有任何註冊項目。')
    expect(
      formatCliUserFacingDetail(
        'WSL (Ubuntu) did not respond in time. It may still be starting; refresh to try again.'
      )
    ).toBe('WSL（Ubuntu）未在時限內回應。它可能仍在啟動中；請重新整理後再試一次。')
    expect(
      formatCliUserFacingDetail(
        "Error invoking remote method 'cli:installWsl': WslCliUnreachableError: WSL (Ubuntu) did not respond in time. It may still be starting; try again."
      )
    ).toBe('WSL（Ubuntu）未在時限內回應。它可能仍在啟動中；請再試一次。')
    expect(formatCliUserFacingDetail('Unknown CLI status detail')).toBe('Unknown CLI status detail')
  })

  it('replays historical Orca-branded details and accepts new Arca-branded details', async () => {
    await setRendererUiLanguage('en')
    const pairs: [string, string][] = [
      [
        'The bundled CLI launcher is missing from this Orca build.',
        'The bundled CLI launcher is missing from this Arca build.'
      ],
      [
        'CLI registration is managed on the Orca server, not in the web browser.',
        'CLI registration is managed on the Arca server, not in the web browser.'
      ],
      [
        'The Windows Orca CLI launcher is missing.',
        'The Windows Arca CLI launcher is missing.'
      ],
      [
        'WSL Windows interop is unavailable; Orca cannot launch the Windows CLI from WSL.',
        'WSL Windows interop is unavailable; Arca cannot launch the Windows CLI from WSL.'
      ],
      [
        'The Orca launcher exists, but Orca could not check your Windows user PATH.',
        'The Arca launcher exists, but Arca could not check your Windows user PATH.'
      ],
      [
        '/usr/local/bin/orca exists but is not an Orca launcher script.',
        '/usr/local/bin/orca exists but is not an Arca launcher script.'
      ],
      [
        '/usr/local/bin/orca exists but is not an Orca symlink.',
        '/usr/local/bin/orca exists but is not an Arca symlink.'
      ],
      [
        '/usr/local/bin/orca contains an older Orca launcher.',
        '/usr/local/bin/orca contains an older Arca launcher.'
      ],
      [
        '/usr/local/bin/orca does not point to the current Orca AppImage payload.',
        '/usr/local/bin/orca does not point to the current Arca AppImage payload.'
      ],
      [
        'Register /usr/local/bin/orca to use Orca from WSL.',
        'Register /usr/local/bin/orca to use Arca from WSL.'
      ],
      [
        'Register /usr/local/bin/orca to use Orca from the terminal.',
        'Register /usr/local/bin/orca to use Arca from the terminal.'
      ],
      [
        'Register /usr/local/bin/orca to use Orca from Command Prompt or PowerShell.',
        'Register /usr/local/bin/orca to use Arca from Command Prompt or PowerShell.'
      ]
    ]
    for (const [oldDetail, newDetail] of pairs) {
      const oldOutput = formatCliUserFacingDetail(oldDetail)
      expect(oldOutput).toBe(formatCliUserFacingDetail(newDetail))
      expect(oldOutput).not.toContain('Orca')
      expect(oldOutput).toContain('Arca')
    }
  })
})
