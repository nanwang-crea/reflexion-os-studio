import { compileBrowserExecution } from '../../browser/agent/automation/script.js'
import { teamApprovalReview } from '../tools/team/review.js'
import { skillSaveReview } from '../tools/skill-authoring.js'
import type {
  ApprovalContextView,
  JsonValue,
} from '@reflexion-os-studio/contracts'
import type { Store } from '../../store/index.js'

export function addApprovalReview(
  context: ApprovalContextView,
  name: string,
  args: JsonValue,
  store: Store,
  projectId: string | null,
  sourcePath?: string,
) {
  if (name.startsWith('agent_team.') && name !== 'agent_team.inspect') {
    context.review = teamApprovalReview(args, name, {
      store,
      projectId,
    })
  }
  if (['browser.click', 'browser.type', 'browser.evaluate'].includes(name))
    context.review = JSON.stringify(args, null, 2)
  if (name === 'browser.execute')
    context.review = JSON.stringify(
      { ...(args as object), compiledPlan: compileBrowserExecution(args) },
      null,
      2,
    )
  if (name.startsWith('computer.'))
    context.review =
      '本机桌面操作，不受工作区文件沙箱限制。观察屏幕时截图会发送给当前视觉模型。观察/输入批准后有3秒供您切回目标窗口；窗口列表和焦点切换没有该延迟。指定窗口的观察与输入会校验焦点，请保持界面与截图一致。停止按钮可终止后续操作。\n' +
      JSON.stringify(args, null, 2)
  if (name === 'history.query') context.review = JSON.stringify(args, null, 2)
  if (name === 'skill.save')
    context.review = skillSaveReview({ store, projectId }, args)
  if (['skill.install', 'skill.update', 'skill.preview_install'].includes(name))
    context.review =
      (name === 'skill.update'
        ? '从指定本机完整目录替换同 ID、同范围的已安装 Skill 包，旧包中源目录未包含的文件将被移除，不执行脚本。\n'
        : '本机 Skill 包操作，可访问指定的工作区外来源；单文件仅导入 SKILL.md，目录保留支持的资源。安装不运行脚本、不覆盖已有技能。\n') +
      JSON.stringify({ ...(args as object), projectId, sourcePath }, null, 2)
}
