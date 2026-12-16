import type { Platform } from './MobileHero'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export type InstallCopy = { ctaLabel: string; url: string }

export function getInstallCopy(
  platform: Platform,
  t: Translate = translate
): InstallCopy | null {
  return platform === 'ios'
    ? {
        ctaLabel: t('auto.components.mobile.mobile.platform.copy.openAppStore', 'Open App Store'),
        url: 'https://apps.apple.com/app/orca-ide/id6766130217'
      }
    : null
}
