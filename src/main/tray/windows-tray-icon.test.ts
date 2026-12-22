import type { NativeImage } from 'electron'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const addListener = (event: string, listener: (...args: unknown[]) => void): void => {
    const set = listeners.get(event) ?? new Set()
    set.add(listener)
    listeners.set(event, set)
  }
  const removeListener = (event: string, listener: (...args: unknown[]) => void): void => {
    listeners.get(event)?.delete(listener)
  }
  const currentTrayBounds = { x: 0, y: 0, width: 0, height: 0 }

  class MockTray {
    image: unknown
    destroyed = false
    setImage = vi.fn((image: unknown) => {
      this.image = image
    })
    setToolTip = vi.fn()
    setContextMenu = vi.fn()
    on = vi.fn()
    getBounds = vi.fn(() => ({ ...currentTrayBounds }))
    isDestroyed = vi.fn(() => this.destroyed)
    destroy = vi.fn(() => {
      this.destroyed = true
    })
    constructor(image: unknown) {
      this.image = image
      trayInstances.push(this)
    }
  }
  const trayInstances: MockTray[] = []

  const createComposed = (bitmap: Uint8Array, options: { width: number; height: number }) => ({
    kind: 'composed',
    bitmap: Buffer.from(bitmap),
    width: options.width,
    height: options.height,
    getSize: () => options,
    isEmpty: () => false
  })

  return {
    listeners,
    trayInstances,
    currentTrayBounds,
    MockTray,
    emit(event: string, ...args: unknown[]): void {
      for (const listener of Array.from(listeners.get(event) ?? [])) {
        listener(...args)
      }
    },
    listenerCount(event?: string): number {
      if (event) {
        return listeners.get(event)?.size ?? 0
      }
      let total = 0
      for (const set of listeners.values()) {
        total += set.size
      }
      return total
    },
    createAppIconImage: vi.fn(),
    hasCustomAppIcon: vi.fn(),
    theme: { shouldUseDarkColors: false, on: vi.fn(), removeListener: vi.fn() },
    screen: {
      on: vi.fn((event: string, listener: (...args: unknown[]) => void) =>
        addListener(event, listener)
      ),
      removeListener: vi.fn((event: string, listener: (...args: unknown[]) => void) =>
        removeListener(event, listener)
      ),
      getDisplayMatching: vi.fn(() => ({ scaleFactor: 1 })),
      getPrimaryDisplay: vi.fn(() => ({ scaleFactor: 1 }))
    },
    nativeImage: {
      createFromPath: vi.fn(),
      createFromBitmap: vi.fn(createComposed)
    },
    createComposed
  }
})

vi.mock('electron', () => ({
  Menu: { buildFromTemplate: vi.fn(() => ({})) },
  Tray: mocks.MockTray,
  nativeTheme: mocks.theme,
  screen: mocks.screen,
  nativeImage: mocks.nativeImage
}))
vi.mock('../../../resources/tray/arca-tray-16.png?asset&asarUnpack', () => ({
  default: '/tray/arca-tray-16.png'
}))
vi.mock('../../../resources/tray/arca-tray-20.png?asset&asarUnpack', () => ({
  default: '/tray/arca-tray-20.png'
}))
vi.mock('../../../resources/tray/arca-tray-24.png?asset&asarUnpack', () => ({
  default: '/tray/arca-tray-24.png'
}))
vi.mock('../../../resources/tray/arca-tray-28.png?asset&asarUnpack', () => ({
  default: '/tray/arca-tray-28.png'
}))
vi.mock('../../../resources/tray/arca-tray-32.png?asset&asarUnpack', () => ({
  default: '/tray/arca-tray-32.png'
}))
vi.mock('../../../resources/tray/arca-tray-40.png?asset&asarUnpack', () => ({
  default: '/tray/arca-tray-40.png'
}))
vi.mock('../../../resources/tray/arca-tray-48.png?asset&asarUnpack', () => ({
  default: '/tray/arca-tray-48.png'
}))
vi.mock('../../../resources/tray/arca-tray.ico?asset&asarUnpack', () => ({
  default: '/tray/arca-tray.ico'
}))
vi.mock('../window/desktop-integration/app-icon', () => ({
  createAppIconImage: mocks.createAppIconImage
}))
vi.mock('../window/desktop-integration/custom-app-icon', () => ({
  hasCustomAppIcon: mocks.hasCustomAppIcon
}))
vi.mock('./mac-menu-bar-image', () => ({
  createMacMenuBarImage: vi.fn(() => null),
  stampMacDevBadge: vi.fn()
}))
vi.mock('./mac-menu-bar-tray', () => ({
  MacMenuBarTray: class {},
  waitForMacMenuBarRetirement: () => Promise.resolve()
}))
vi.mock('./mac-menu-bar-host', () => ({
  awaitMacIconShown: vi.fn(),
  inProcessMenuBarHost: () => 'in-process',
  launchMacMenuBarHost: () => 'helper',
  markMacIconShown: vi.fn(),
  markMacMenuBarHelperUnavailable: vi.fn(),
  reportMenuBarHost: vi.fn()
}))
vi.mock('../i18n/main-i18n', () => ({
  translateMain: (_key: string, text: string) => text
}))

import {
  createWindowsTrayIconImage,
  resolveWindowsTrayScaleFactor,
  selectWindowsTrayIconSize,
  WINDOWS_TRAY_ICON_SIZES
} from './windows-tray-icon'
import {
  createSystemTray,
  destroySystemTray,
  refreshSystemTrayIcon,
  setTrayAttention
} from './system-tray'
import { composeTrayAttentionIcon } from './tray-attention-icon'

function createFakeImage(size: number) {
  const bitmap = Buffer.alloc(size * size * 4)
  return {
    width: size,
    height: size,
    bitmap,
    resize: vi.fn((options: { width: number; height: number; quality?: string }) =>
      createFakeImage(options.width)
    ),
    isEmpty: vi.fn(() => false),
    getSize: vi.fn(() => ({ width: size, height: size })),
    toBitmap: vi.fn(() => Buffer.from(bitmap))
  }
}

function asNativeImage(image: ReturnType<typeof createFakeImage>): NativeImage {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake supplies the only NativeImage operations exercised by these tests.
  return image as unknown as NativeImage
}

function createTrayOptions(appIcon: unknown = 'classic') {
  return {
    appIcon,
    isDevInstance: false,
    devInstanceLabel: null,
    onOpen: vi.fn(),
    onOpenSettings: vi.fn(),
    onCheckForUpdates: vi.fn(),
    onQuit: vi.fn(),
    installId: null
  }
}

function sizeFromTrayPath(iconPath: string): number {
  const match = /arca-tray-(\d+)\.png$/.exec(iconPath)
  return match ? Number(match[1]) : 16
}

const originalPlatform = process.platform
beforeAll(() => {
  Object.defineProperty(process, 'platform', { value: 'win32' })
})
afterAll(() => {
  Object.defineProperty(process, 'platform', { value: originalPlatform })
})
beforeEach(() => {
  vi.clearAllMocks()
  mocks.listeners.clear()
  mocks.trayInstances.length = 0
  mocks.currentTrayBounds.x = 0
  mocks.currentTrayBounds.y = 0
  mocks.currentTrayBounds.width = 0
  mocks.currentTrayBounds.height = 0
  mocks.hasCustomAppIcon.mockReset()
  mocks.hasCustomAppIcon.mockReturnValue(false)
  mocks.createAppIconImage.mockReset()
  mocks.screen.getPrimaryDisplay.mockReset()
  mocks.screen.getPrimaryDisplay.mockReturnValue({ scaleFactor: 1 })
  mocks.screen.getDisplayMatching.mockReset()
  mocks.screen.getDisplayMatching.mockReturnValue({ scaleFactor: 1 })
  mocks.nativeImage.createFromPath.mockReset()
  mocks.nativeImage.createFromBitmap.mockReset()
  mocks.nativeImage.createFromBitmap.mockImplementation(mocks.createComposed)
})
afterEach(async () => {
  await destroySystemTray()
  setTrayAttention(false)
})

describe('selectWindowsTrayIconSize', () => {
  it.each([
    [1, 16],
    [1.25, 20],
    [1.5, 24],
    [1.75, 28],
    [2, 32],
    [2.5, 40],
    [3, 48],
    [1.1, 20],
    [2.25, 40],
    [4, 48],
    [0, 16],
    [-1, 16],
    [Number.NaN, 16],
    [Number.POSITIVE_INFINITY, 16]
  ])('maps scale factor %s to %s px', (scaleFactor, expected) => {
    expect(selectWindowsTrayIconSize(scaleFactor)).toBe(expected)
  })

  it('exposes the seven Windows DPI buckets in ascending order', () => {
    expect(WINDOWS_TRAY_ICON_SIZES).toEqual([16, 20, 24, 28, 32, 40, 48])
  })
})

describe('resolveWindowsTrayScaleFactor', () => {
  it('prefers the display matching the live tray bounds', () => {
    const bounds = { x: 100, y: 200, width: 24, height: 24 }
    const tray = { isDestroyed: () => false, getBounds: () => bounds }
    mocks.screen.getDisplayMatching.mockReturnValue({ scaleFactor: 2 })
    mocks.screen.getPrimaryDisplay.mockReturnValue({ scaleFactor: 1.25 })
    expect(resolveWindowsTrayScaleFactor(tray)).toBe(2)
    expect(mocks.screen.getDisplayMatching).toHaveBeenCalledWith(bounds)
    expect(mocks.screen.getPrimaryDisplay).not.toHaveBeenCalled()
  })

  it('falls back to the primary display when tray bounds are empty', () => {
    const tray = {
      isDestroyed: () => false,
      getBounds: () => ({ x: 0, y: 0, width: 0, height: 0 })
    }
    mocks.screen.getPrimaryDisplay.mockReturnValue({ scaleFactor: 1.5 })
    expect(resolveWindowsTrayScaleFactor(tray)).toBe(1.5)
    expect(mocks.screen.getDisplayMatching).not.toHaveBeenCalled()
  })

  it('falls back to the primary display when the tray is null or destroyed', () => {
    mocks.screen.getPrimaryDisplay.mockReturnValue({ scaleFactor: 1.75 })
    expect(resolveWindowsTrayScaleFactor(null)).toBe(1.75)
    expect(resolveWindowsTrayScaleFactor()).toBe(1.75)
    expect(
      resolveWindowsTrayScaleFactor({
        isDestroyed: () => true,
        getBounds: () => ({ x: 1, y: 1, width: 9, height: 9 })
      })
    ).toBe(1.75)
  })

  it('returns 1 when screen queries throw', () => {
    mocks.screen.getPrimaryDisplay.mockImplementation(() => {
      throw new Error('screen unavailable')
    })
    mocks.screen.getDisplayMatching.mockImplementation(() => {
      throw new Error('screen unavailable')
    })
    expect(resolveWindowsTrayScaleFactor(null)).toBe(1)
    expect(
      resolveWindowsTrayScaleFactor({
        isDestroyed: () => false,
        getBounds: () => ({ x: 0, y: 0, width: 10, height: 10 })
      })
    ).toBe(1)
  })
})

describe('createWindowsTrayIconImage', () => {
  it.each(WINDOWS_TRAY_ICON_SIZES)(
    'loads the exact-size built-in tray PNG for %ipx without resizing',
    (size) => {
      const trayImage = createFakeImage(size)
      mocks.nativeImage.createFromPath.mockReturnValue(trayImage)
      const result = createWindowsTrayIconImage('classic', size)
      expect(mocks.nativeImage.createFromPath).toHaveBeenCalledTimes(1)
      expect(mocks.nativeImage.createFromPath).toHaveBeenCalledWith(`/tray/arca-tray-${size}.png`)
      expect(result).toBe(trayImage)
      expect(trayImage.resize).not.toHaveBeenCalled()
      expect(mocks.createAppIconImage).not.toHaveBeenCalled()
    }
  )

  it('falls back to the multi-size ICO when the tray PNG is empty', () => {
    const emptyImage = { isEmpty: () => true }
    const icoImage = createFakeImage(32)
    mocks.nativeImage.createFromPath.mockImplementation((iconPath: string) =>
      iconPath.endsWith('.ico') ? icoImage : emptyImage
    )
    const result = createWindowsTrayIconImage(null, 32)
    expect(mocks.nativeImage.createFromPath.mock.calls.map((call) => call[0])).toEqual([
      '/tray/arca-tray-32.png',
      '/tray/arca-tray.ico'
    ])
    expect(result).toBe(icoImage)
    expect(mocks.createAppIconImage).not.toHaveBeenCalled()
  })

  it('falls back to the resized app icon when both tray assets are empty', () => {
    const emptyImage = { isEmpty: () => true }
    const appImage = createFakeImage(256)
    const resized = createFakeImage(40)
    appImage.resize.mockReturnValue(resized)
    mocks.nativeImage.createFromPath.mockReturnValue(emptyImage)
    mocks.createAppIconImage.mockReturnValue(appImage)
    const result = createWindowsTrayIconImage('classic', 40)
    expect(appImage.resize).toHaveBeenCalledWith({ width: 40, height: 40, quality: 'best' })
    expect(result).toBe(resized)
  })

  it.each([16, 24, 32, 48] as const)(
    'resizes a custom app icon to %ipx with best quality',
    (size) => {
      const customImage = createFakeImage(1024)
      const resized = createFakeImage(size)
      customImage.resize.mockReturnValue(resized)
      mocks.hasCustomAppIcon.mockReturnValue(true)
      mocks.createAppIconImage.mockReturnValue(customImage)
      const result = createWindowsTrayIconImage('custom', size)
      expect(mocks.createAppIconImage).toHaveBeenCalledWith('custom')
      expect(customImage.resize).toHaveBeenCalledWith({
        width: size,
        height: size,
        quality: 'best'
      })
      expect(customImage.resize).not.toHaveBeenCalledWith({ width: 16, height: 16 })
      expect(result).toBe(resized)
      expect(mocks.nativeImage.createFromPath).not.toHaveBeenCalled()
    }
  )

  it('uses the built-in tray PNG when custom is selected but no custom file exists', () => {
    const trayImage = createFakeImage(20)
    mocks.hasCustomAppIcon.mockReturnValue(false)
    mocks.nativeImage.createFromPath.mockReturnValue(trayImage)
    const result = createWindowsTrayIconImage('custom', 20)
    expect(mocks.nativeImage.createFromPath).toHaveBeenCalledWith('/tray/arca-tray-20.png')
    expect(result).toBe(trayImage)
    expect(mocks.createAppIconImage).not.toHaveBeenCalled()
  })
})

describe('composeTrayAttentionIcon', () => {
  it.each(WINDOWS_TRAY_ICON_SIZES)(
    'composites a non-empty BGRA image with amber dot and white halo at %ipx',
    (size) => {
      const base = createFakeImage(size)
      composeTrayAttentionIcon(asNativeImage(base))
      const call = mocks.nativeImage.createFromBitmap.mock.calls.at(-1)
      expect(call).toBeDefined()
      if (!call) {
        throw new Error('expected composed bitmap')
      }
      const bitmap: Uint8Array = call[0]
      expect(call[1]).toEqual({ width: size, height: size })
      expect(bitmap).toHaveLength(size * size * 4)
      let amberPixels = 0
      let whitePixels = 0
      for (let offset = 0; offset < bitmap.length; offset += 4) {
        const blue = bitmap[offset]
        const green = bitmap[offset + 1]
        const red = bitmap[offset + 2]
        const alpha = bitmap[offset + 3]
        if (alpha === 0xff && red === 0xf5 && green === 0x9e && blue === 0x0b) {
          amberPixels++
        }
        if (alpha === 0xff && red === 0xff && green === 0xff && blue === 0xff) {
          whitePixels++
        }
      }
      expect(amberPixels).toBeGreaterThan(0)
      expect(whitePixels).toBeGreaterThan(0)
    }
  )

  it.each([
    [16, 1],
    [20, 1],
    [24, 1],
    [28, 1],
    [32, 1],
    [40, 2],
    [48, 2]
  ])('keeps a %ipx halo around the attention dot at %ipx', (size, haloWidth) => {
    const base = createFakeImage(size)
    composeTrayAttentionIcon(asNativeImage(base))
    const call = mocks.nativeImage.createFromBitmap.mock.calls.at(-1)
    if (!call) {
      throw new Error('expected composed bitmap')
    }
    const bitmap: Uint8Array = call[0]
    const dotRadius = Math.max(2, Math.round(size * 0.2))
    const centerX = size - 1 - dotRadius
    const centerY = dotRadius
    const pixelAt = (x: number, y: number) => {
      const offset = (y * size + x) * 4
      return { blue: bitmap[offset], green: bitmap[offset + 1], red: bitmap[offset + 2] }
    }
    const haloPixel = pixelAt(centerX, centerY + dotRadius + haloWidth)
    expect(haloPixel).toEqual({ blue: 0xff, green: 0xff, red: 0xff })
    if (haloWidth === 1) {
      const beyondHalo = pixelAt(centerX, centerY + dotRadius + 2)
      expect(beyondHalo).not.toEqual({ blue: 0xff, green: 0xff, red: 0xff })
    }
  })
})

describe('system-tray Windows lifecycle', () => {
  it('loads the monitor DPI bitmap and refreshes while preserving attention across metric changes', async () => {
    vi.useFakeTimers()
    try {
      mocks.screen.getPrimaryDisplay.mockReturnValue({ scaleFactor: 1.5 })
      mocks.screen.getDisplayMatching.mockReturnValue({ scaleFactor: 1.5 })
      mocks.currentTrayBounds.x = 100
      mocks.currentTrayBounds.y = 100
      mocks.currentTrayBounds.width = 24
      mocks.currentTrayBounds.height = 24
      mocks.nativeImage.createFromPath.mockImplementation((iconPath: string) =>
        createFakeImage(sizeFromTrayPath(iconPath))
      )

      createSystemTray(createTrayOptions('classic'))
      const tray = mocks.trayInstances[0]
      expect(tray).toBeDefined()
      expect(mocks.nativeImage.createFromPath.mock.calls.map((call) => call[0])).toEqual([
        '/tray/arca-tray-24.png'
      ])
      expect(tray.setImage).toHaveBeenLastCalledWith(
        expect.objectContaining({ width: 24, height: 24 })
      )
      expect(mocks.listenerCount('display-metrics-changed')).toBe(1)
      expect(mocks.listenerCount('display-added')).toBe(1)
      expect(mocks.listenerCount('display-removed')).toBe(1)

      setTrayAttention(true)
      vi.advanceTimersByTime(0)
      expect(tray.setImage).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: 'composed', width: 24, height: 24 })
      )

      // Moving the tray onto a 200% display refreshes the base bitmap and keeps the attention dot.
      mocks.currentTrayBounds.x = 2000
      mocks.screen.getDisplayMatching.mockReturnValue({ scaleFactor: 2 })
      mocks.emit('display-metrics-changed', {}, {}, ['scaleFactor'])
      vi.advanceTimersByTime(47)
      expect(mocks.nativeImage.createFromPath).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(1)
      expect(mocks.nativeImage.createFromPath.mock.calls.map((call) => call[0])).toEqual([
        '/tray/arca-tray-24.png',
        '/tray/arca-tray-32.png'
      ])
      const composed32 = tray.setImage.mock.calls.at(-1)?.[0]
      expect(composed32).toMatchObject({ kind: 'composed', width: 32, height: 32 })
      if (!composed32 || typeof composed32 !== 'object' || !('bitmap' in composed32)) {
        throw new Error('expected composed bitmap update')
      }
      expect(composed32.bitmap).toHaveLength(32 * 32 * 4)

      // Unrelated display metrics and same-DPI updates do not reload the asset.
      mocks.nativeImage.createFromPath.mockClear()
      mocks.emit('display-metrics-changed', {}, {}, ['rotation'])
      vi.advanceTimersByTime(100)
      mocks.emit('display-metrics-changed', {}, {}, ['scaleFactor'])
      vi.advanceTimersByTime(100)
      expect(mocks.nativeImage.createFromPath).not.toHaveBeenCalled()

      // Newly attached monitors also re-resolve the tray monitor's DPI.
      mocks.currentTrayBounds.x = 3000
      mocks.screen.getDisplayMatching.mockReturnValue({ scaleFactor: 2.5 })
      mocks.emit('display-added', {}, {})
      vi.advanceTimersByTime(48)
      expect(mocks.nativeImage.createFromPath).toHaveBeenCalledWith('/tray/arca-tray-40.png')
      expect(tray.setImage).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: 'composed', width: 40, height: 40 })
      )

      await destroySystemTray()
      expect(tray.destroy).toHaveBeenCalledTimes(1)
      expect(mocks.listenerCount('display-metrics-changed')).toBe(0)
      expect(mocks.listenerCount('display-added')).toBe(0)
      expect(mocks.listenerCount('display-removed')).toBe(0)
      expect(mocks.screen.removeListener).toHaveBeenCalledWith(
        'display-metrics-changed',
        expect.any(Function)
      )
      expect(mocks.screen.removeListener).toHaveBeenCalledWith(
        'display-added',
        expect.any(Function)
      )
      expect(mocks.screen.removeListener).toHaveBeenCalledWith(
        'display-removed',
        expect.any(Function)
      )
    } finally {
      await destroySystemTray()
      setTrayAttention(false)
      vi.advanceTimersByTime(100)
      vi.useRealTimers()
    }
  })

  it('re-checks the tray monitor DPI after native tray creation before the first paint', async () => {
    mocks.screen.getPrimaryDisplay.mockReturnValue({ scaleFactor: 1.5 })
    mocks.screen.getDisplayMatching.mockReturnValue({ scaleFactor: 2 })
    mocks.currentTrayBounds.x = 2000
    mocks.currentTrayBounds.width = 32
    mocks.currentTrayBounds.height = 32
    const createdImages: ReturnType<typeof createFakeImage>[] = []
    mocks.nativeImage.createFromPath.mockImplementation((iconPath: string) => {
      const image = createFakeImage(sizeFromTrayPath(iconPath))
      createdImages.push(image)
      return image
    })

    createSystemTray(createTrayOptions('classic'))
    const tray = mocks.trayInstances[0]
    expect(mocks.nativeImage.createFromPath.mock.calls.map((call) => call[0])).toEqual([
      '/tray/arca-tray-24.png',
      '/tray/arca-tray-32.png'
    ])
    expect(tray.setImage).toHaveBeenCalledTimes(1)
    expect(tray.setImage).toHaveBeenLastCalledWith(createdImages[1])
  })

  it('refreshes the Windows tray bitmap immediately when the app icon changes', async () => {
    vi.useFakeTimers()
    try {
      mocks.screen.getPrimaryDisplay.mockReturnValue({ scaleFactor: 1.5 })
      mocks.screen.getDisplayMatching.mockReturnValue({ scaleFactor: 1.5 })
      mocks.currentTrayBounds.width = 24
      mocks.currentTrayBounds.height = 24
      mocks.nativeImage.createFromPath.mockImplementation((iconPath: string) =>
        createFakeImage(sizeFromTrayPath(iconPath))
      )
      const customImage = createFakeImage(1024)
      const resized24 = createFakeImage(24)
      const resized32 = createFakeImage(32)
      customImage.resize.mockReturnValueOnce(resized24).mockReturnValueOnce(resized32)
      mocks.createAppIconImage.mockReturnValue(customImage)

      createSystemTray(createTrayOptions('classic'))
      const tray = mocks.trayInstances[0]
      expect(tray).toBeDefined()

      mocks.hasCustomAppIcon.mockReturnValue(true)
      refreshSystemTrayIcon('custom')
      expect(mocks.createAppIconImage).toHaveBeenCalledWith('custom')
      expect(customImage.resize).toHaveBeenNthCalledWith(1, {
        width: 24,
        height: 24,
        quality: 'best'
      })
      expect(tray.setImage).toHaveBeenLastCalledWith(resized24)

      // The refreshed appIcon is remembered for later DPI changes.
      mocks.currentTrayBounds.x = 2000
      mocks.screen.getDisplayMatching.mockReturnValue({ scaleFactor: 2 })
      mocks.emit('display-metrics-changed', {}, {}, ['scaleFactor'])
      vi.advanceTimersByTime(48)
      expect(customImage.resize).toHaveBeenNthCalledWith(2, {
        width: 32,
        height: 32,
        quality: 'best'
      })
      expect(tray.setImage).toHaveBeenLastCalledWith(resized32)

      refreshSystemTrayIcon('classic')
      expect(mocks.nativeImage.createFromPath).toHaveBeenLastCalledWith('/tray/arca-tray-32.png')
    } finally {
      await destroySystemTray()
      setTrayAttention(false)
      vi.advanceTimersByTime(100)
      vi.useRealTimers()
    }
  })
})
