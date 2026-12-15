// Arca 编译开关。false 关闭，true 恢复上游行为。修改后重新打包。
// 开启收集仍需用户同意。组织要求的登录验证不受个人登录入口开关影响。
export const arcaFeatures = {
  orcaLogin: false,
  promotions: false,
  dataCollection: false,
  officialUpdates: false,
  arcaUpdates: true,
  arcaUpdateRepo: 'kelly-create/Arca'
}

export function isDesktopUpdatesEnabled(): boolean {
  return arcaFeatures.officialUpdates || arcaFeatures.arcaUpdates
}

export function isArcaManagedUpdates(): boolean {
  return !arcaFeatures.officialUpdates && arcaFeatures.arcaUpdates
}

export function getDesktopUpdateRepo(): string {
  return arcaFeatures.officialUpdates ? 'stablyai/orca' : arcaFeatures.arcaUpdateRepo
}
