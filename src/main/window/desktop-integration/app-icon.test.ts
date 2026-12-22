import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createFromPath: vi.fn(),
  refreshSystemTrayIcon: vi.fn(),
  hasCustomAppIcon: vi.fn(() => false),
  getCustomAppIconRevision: vi.fn(() => 0),
  getAllWindows: vi.fn(() => [])
}))

vi.mock('electron', () => ({
  app: { isPackaged: true },
  BrowserWindow: { getAllWindows: mocks.getAllWindows },
  nativeImage: { createFromPath: mocks.createFromPath }
}))
vi.mock('../../../../resources/icon.png?asset', () => ({ default: '/icon.png' }))
vi.mock('../../../../resources/icon-dev.png?asset', () => ({ default: '/icon-dev.png' }))
vi.mock('../../../../resources/icon-dev-mac.png?asset', () => ({ default: '/icon-dev-mac.png' }))
vi.mock('./custom-app-icon', () => ({
  getCustomAppIconPath: () => '/custom/icon.png',
  getCustomAppIconRevision: mocks.getCustomAppIconRevision,
  hasCustomAppIcon: mocks.hasCustomAppIcon
}))
vi.mock('./platform-app-icon-shape', () => ({
  fitAppIconToPlatformShape: <T>(image: T): T => image
}))
vi.mock('../../tray/system-tray', () => ({
  refreshSystemTrayIcon: mocks.refreshSystemTrayIcon
}))

import { applyAppIcon } from './app-icon'

const originalPlatform = process.platform
beforeAll(() => {
  Object.defineProperty(process, 'platform', { value: 'win32' })
})
afterAll(() => {
  Object.defineProperty(process, 'platform', { value: originalPlatform })
})
beforeEach(() => {
  vi.clearAllMocks()
})

it('refreshes the Windows tray icon after applying the app icon', async () => {
  const image = { isEmpty: () => false }
  mocks.createFromPath.mockReturnValue(image)

  applyAppIcon('classic')

  await vi.waitFor(() => expect(mocks.refreshSystemTrayIcon).toHaveBeenCalledWith('classic'))
})

it('skips icon work and tray refresh when the resolved image is empty', async () => {
  mocks.createFromPath.mockReturnValue({ isEmpty: () => true })

  applyAppIcon('classic')
  await Promise.resolve()
  await Promise.resolve()

  expect(mocks.getAllWindows).not.toHaveBeenCalled()
  expect(mocks.refreshSystemTrayIcon).not.toHaveBeenCalled()
})
