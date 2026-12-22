import { nativeImage, screen, type NativeImage, type Tray } from 'electron'
import {
  CUSTOM_APP_ICON_ID,
  normalizeAppIconId
} from '../../shared/app-lifecycle/identity/app-icon'
import { createAppIconImage } from '../window/desktop-integration/app-icon'
import { hasCustomAppIcon } from '../window/desktop-integration/custom-app-icon'
import trayIcon16Path from '../../../resources/tray/arca-tray-16.png?asset&asarUnpack'
import trayIcon20Path from '../../../resources/tray/arca-tray-20.png?asset&asarUnpack'
import trayIcon24Path from '../../../resources/tray/arca-tray-24.png?asset&asarUnpack'
import trayIcon28Path from '../../../resources/tray/arca-tray-28.png?asset&asarUnpack'
import trayIcon32Path from '../../../resources/tray/arca-tray-32.png?asset&asarUnpack'
import trayIcon40Path from '../../../resources/tray/arca-tray-40.png?asset&asarUnpack'
import trayIcon48Path from '../../../resources/tray/arca-tray-48.png?asset&asarUnpack'
import trayIconFallbackIcoPath from '../../../resources/tray/arca-tray.ico?asset&asarUnpack'

// Windows draws tray HICONs from the 1x bitmap, so each bucket is a pixel-exact 16px-times-DPI PNG.
export const WINDOWS_TRAY_ICON_SIZES = [16, 20, 24, 28, 32, 40, 48] as const

export type WindowsTrayIconSize = (typeof WINDOWS_TRAY_ICON_SIZES)[number]

const WINDOWS_TRAY_BASE_SIZE = 16
const WINDOWS_TRAY_REFRESH_DEBOUNCE_MS = 48
const WINDOWS_TRAY_DISPLAY_METRICS = new Set(['scaleFactor', 'bounds', 'workArea'])

const WINDOWS_TRAY_PNG_PATHS: Record<WindowsTrayIconSize, string> = {
  16: trayIcon16Path,
  20: trayIcon20Path,
  24: trayIcon24Path,
  28: trayIcon28Path,
  32: trayIcon32Path,
  40: trayIcon40Path,
  48: trayIcon48Path
}

export type WindowsTrayIconUpdate = {
  image: NativeImage
  size: WindowsTrayIconSize
}

export function selectWindowsTrayIconSize(scaleFactor: number): WindowsTrayIconSize {
  const safeScaleFactor = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1
  const target = Math.round(WINDOWS_TRAY_BASE_SIZE * safeScaleFactor)
  for (const size of WINDOWS_TRAY_ICON_SIZES) {
    if (size >= target) {
      return size
    }
  }
  return WINDOWS_TRAY_ICON_SIZES.at(-1) ?? 48
}

export function resolveWindowsTrayScaleFactor(
  tray?: Pick<Tray, 'getBounds' | 'isDestroyed'> | null
): number {
  try {
    if (tray && !tray.isDestroyed()) {
      const bounds = tray.getBounds()
      if (bounds.width > 0 && bounds.height > 0) {
        return screen.getDisplayMatching(bounds).scaleFactor
      }
    }
    return screen.getPrimaryDisplay().scaleFactor
  } catch {
    return 1
  }
}

export function createWindowsTrayIconImage(
  appIcon: unknown,
  targetSize: WindowsTrayIconSize
): NativeImage {
  if (normalizeAppIconId(appIcon) === CUSTOM_APP_ICON_ID && hasCustomAppIcon()) {
    return createAppIconImage(appIcon).resize({
      width: targetSize,
      height: targetSize,
      quality: 'best'
    })
  }

  const trayIcon = nativeImage.createFromPath(WINDOWS_TRAY_PNG_PATHS[targetSize])
  if (!trayIcon.isEmpty()) {
    return trayIcon
  }

  // Defensive fallback for a missing tray asset: try the multi-size ICO, then the app icon.
  const fallbackIco = nativeImage.createFromPath(trayIconFallbackIcoPath)
  if (!fallbackIco.isEmpty()) {
    return fallbackIco
  }

  return createAppIconImage(appIcon).resize({
    width: targetSize,
    height: targetSize,
    quality: 'best'
  })
}

/** Subscribes to display changes that can move the tray onto a different DPI monitor; returns unsubscribe. */
export function subscribeWindowsTrayDisplayMetrics(onChange: () => void): () => void {
  const onDisplayMetricsChanged = (
    _event: unknown,
    _display: unknown,
    changedMetrics: string[]
  ): void => {
    if (changedMetrics.some((metric) => WINDOWS_TRAY_DISPLAY_METRICS.has(metric))) {
      onChange()
    }
  }
  const onDisplayListChanged = (): void => onChange()
  screen.on('display-metrics-changed', onDisplayMetricsChanged)
  screen.on('display-added', onDisplayListChanged)
  screen.on('display-removed', onDisplayListChanged)
  return () => {
    screen.removeListener('display-metrics-changed', onDisplayMetricsChanged)
    screen.removeListener('display-added', onDisplayListChanged)
    screen.removeListener('display-removed', onDisplayListChanged)
  }
}

/** Owns Windows tray DPI selection, debounced display-metric refresh, and listener cleanup. */
export class WindowsTrayIconController {
  private tray: Tray | null = null
  private appIcon: unknown = null
  private size: WindowsTrayIconSize | null = null
  private stopWatch: (() => void) | null = null
  private refreshTimer: ReturnType<typeof setTimeout> | null = null
  private readonly onImageChange: (update: WindowsTrayIconUpdate) => void

  constructor(onImageChange: (update: WindowsTrayIconUpdate) => void) {
    this.onImageChange = onImageChange
  }

  get currentSize(): WindowsTrayIconSize | null {
    return this.size
  }

  createInitialImage(appIcon: unknown): NativeImage {
    this.appIcon = appIcon
    this.size = selectWindowsTrayIconSize(resolveWindowsTrayScaleFactor(null))
    return createWindowsTrayIconImage(appIcon, this.size)
  }

  /** Refines for the tray monitor's DPI after Tray creation and starts watching display changes. */
  attachTray(tray: Tray, appIcon: unknown): WindowsTrayIconUpdate | null {
    this.tray = tray
    this.appIcon = appIcon
    const refined = this.loadForCurrentDisplay()
    this.stopWatch = subscribeWindowsTrayDisplayMetrics(() => this.scheduleRefresh())
    return refined
  }

  /** Reloads immediately for a new app icon and remembers it for later DPI refreshes. */
  refreshAppIcon(appIcon: unknown): void {
    if (!this.tray || this.tray.isDestroyed()) {
      return
    }
    this.appIcon = appIcon
    const update = this.loadForCurrentDisplay(true)
    if (update) {
      this.onImageChange(update)
    }
  }

  destroy(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer)
      this.refreshTimer = null
    }
    this.stopWatch?.()
    this.stopWatch = null
    this.tray = null
    this.size = null
  }

  private loadForCurrentDisplay(force = false): WindowsTrayIconUpdate | null {
    const nextSize = selectWindowsTrayIconSize(resolveWindowsTrayScaleFactor(this.tray))
    if (!force && nextSize === this.size) {
      return null
    }
    this.size = nextSize
    return { image: createWindowsTrayIconImage(this.appIcon, nextSize), size: nextSize }
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer)
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null
      if (!this.tray || this.tray.isDestroyed()) {
        return
      }
      const update = this.loadForCurrentDisplay()
      if (update) {
        this.onImageChange(update)
      }
    }, WINDOWS_TRAY_REFRESH_DEBOUNCE_MS)
  }
}
