import { Linking } from 'react-native'
import {
  ANDROID_APK_RELEASE_CHANNEL_AVAILABLE,
  ANDROID_RELEASE_TAG_PREFIX,
  findNewestInstallableRelease
} from '../app-update/github-release-update-source'

export const NEW_APP_PLAY_URL = 'https://play.google.com/store/apps/details?id=dev.orca.app'
// GitHub Releases currently has no Android APK channel; never fall back to its Releases page.
export const NEW_APP_APK_RELEASE_AVAILABLE = ANDROID_APK_RELEASE_CHANNEL_AVAILABLE
const LOOKUP_TIMEOUT_MS = 10_000

async function newAppDownloadUrl(): Promise<string | null> {
  if (!NEW_APP_APK_RELEASE_AVAILABLE) {
    return null
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS)
  try {
    const release = await findNewestInstallableRelease(
      (input, init) => fetch(input, init),
      ANDROID_RELEASE_TAG_PREFIX,
      controller.signal
    )
    return release?.apkUrl ?? null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Opens the newest new-app APK when one is available; resolves false otherwise. */
export async function openNewAppDownload(): Promise<boolean> {
  const url = await newAppDownloadUrl()
  if (url === null) {
    return false
  }
  try {
    await Linking.openURL(url)
    return true
  } catch {
    return false
  }
}
