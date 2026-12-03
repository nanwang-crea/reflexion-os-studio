import type {
  ApprovalOverride,
  PermissionPreset,
} from '@reflexion-os-studio/contracts'
import type { DecisionMode } from './presets.js'

/** Browser operations use the conversation preset, never a second permission profile. */
export function browserDecision(
  operation: string,
  preset: PermissionPreset,
  override: ApprovalOverride = 'default',
): DecisionMode {
  if (override === 'ask-everything') return 'ask'
  if (
    [
      'browser.tabs',
      'browser.attach',
      'browser.navigate',
      'browser.read',
      'browser.close',
    ].includes(operation)
  )
    return 'automatic'
  if (
    [
      'browser.click',
      'browser.type',
      'browser.execute',
      'browser.evaluate',
    ].includes(operation)
  )
    return preset === 'workspace-read' ? 'ask' : 'automatic'
  return 'ask'
}
