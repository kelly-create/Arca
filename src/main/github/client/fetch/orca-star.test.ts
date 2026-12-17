import { afterEach, describe, expect, it, vi } from 'vitest'
import { arcaFeatures } from '../../../../shared/arca-features'

const mocks = vi.hoisted(() => ({
  ghExecFileAsync: vi.fn(),
  acquire: vi.fn(async () => {}),
  release: vi.fn(),
  runAsDefaultWslCliUserAct: vi.fn(async (work: () => Promise<unknown>) => work()),
  noteRateLimitSpend: vi.fn(),
  rateLimitGuard: vi.fn(() => ({ blocked: false }))
}))

vi.mock('../../../git/command-runner/hosted-cli/gh-exec-file', () => ({
  ghExecFileAsync: (args: unknown, options: unknown) => mocks.ghExecFileAsync(args, options)
}))
vi.mock('../../execution/github-operation-slots', () => ({
  acquire: () => mocks.acquire(),
  release: () => mocks.release()
}))
vi.mock('../../../git/command-runner/hosted-cli/default-wsl-cli-fallback', () => ({
  runAsDefaultWslCliUserAct: (work: () => Promise<unknown>) => mocks.runAsDefaultWslCliUserAct(work)
}))
vi.mock('../../api/rate-limit', () => ({
  noteRateLimitSpend: (scope: unknown, count: unknown) =>
    mocks.noteRateLimitSpend(scope, count),
  rateLimitGuard: (_scope: unknown) => mocks.rateLimitGuard()
}))

import { checkOrcaStarred, getStarRepo, starOrca } from './orca-star'

afterEach(() => {
  arcaFeatures.promotions = false
  mocks.ghExecFileAsync.mockReset()
  mocks.acquire.mockClear()
  mocks.release.mockClear()
  mocks.runAsDefaultWslCliUserAct.mockClear()
  mocks.noteRateLimitSpend.mockClear()
  mocks.rateLimitGuard.mockClear()
})

describe('orca-star', () => {
  it('targets Arca repo and skips network when promotions are disabled', async () => {
    arcaFeatures.promotions = false
    expect(getStarRepo()).toBe('kelly-create/Arca')
    await expect(checkOrcaStarred()).resolves.toBeNull()
    await expect(starOrca()).resolves.toBe(false)
    expect(mocks.ghExecFileAsync).not.toHaveBeenCalled()
  })

  it('checks and stars the configured Arca repository when promotions are enabled', async () => {
    arcaFeatures.promotions = true
    mocks.ghExecFileAsync.mockRejectedValueOnce(new Error('HTTP 404'))
    await expect(checkOrcaStarred()).resolves.toBe(false)
    expect(mocks.ghExecFileAsync).toHaveBeenCalledWith(
      ['api', '--include', 'user/starred/kelly-create/Arca'],
      expect.objectContaining({ host: 'github.com' })
    )

    mocks.ghExecFileAsync.mockResolvedValueOnce({ stdout: '', stderr: '' })
    await expect(starOrca()).resolves.toBe(true)
    expect(mocks.ghExecFileAsync).toHaveBeenCalledWith(
      ['api', '-X', 'PUT', 'user/starred/kelly-create/Arca'],
      expect.objectContaining({ host: 'github.com' })
    )
  })
})
