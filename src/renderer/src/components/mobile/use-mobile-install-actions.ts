import { useCallback } from 'react'
import type { Platform } from './MobileHero'
import { getInstallCopy } from './mobile-platform-copy'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

export function useMobileInstallActions(platform: Platform): {
  openInstallUrl: () => void
} {
  const openInstallUrl = useCallback((): void => {
    const copy = getInstallCopy(platform)
    if (!copy) {
      return
    }
    openAppHttpLink(copy.url)
  }, [platform])

  return { openInstallUrl }
}
