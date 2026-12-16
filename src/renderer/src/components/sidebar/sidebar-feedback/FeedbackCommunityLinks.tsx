import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ExternalLink, Github } from 'lucide-react'
import { openHelpLink } from '../chrome/help-link-open'
const GITHUB_ISSUES_URL = 'https://github.com/kelly-create/Arca/issues'

export function FeedbackCommunityLinks(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-2 rounded-md border border-border/70 bg-muted/30 p-3">
      <div className="text-xs font-medium text-foreground">
        {t('auto.components.sidebar.SidebarFeedbackDialog.9b33530b3d', 'Other ways to reach us')}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={(event) => openHelpLink(GITHUB_ISSUES_URL, { event })}
        >
          <Github className="size-3.5" />
          {t('auto.components.sidebar.SidebarFeedbackDialog.d245c4ef6c', 'GitHub issues')}
          <ExternalLink className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}
