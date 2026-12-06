export class SkillUpdateVersionError extends Error {
  constructor(
    readonly candidateVersion: string,
    readonly installedVersion: string,
    standardSkill: boolean,
    defaulted: boolean,
  ) {
    const source = standardSkill
      ? 'SKILL.md 的 metadata.version'
      : 'plugin.json 的 version'
    const requirement = standardSkill ? '大于或等于' : '高于'
    super(
      `更新被拒绝。候选版本为 ${candidateVersion}，已安装版本为 ${installedVersion}。${defaulted ? '来源包未声明 metadata.version，按默认版本 1.0.0 处理。' : ''}请选择正确的来源包；若正在维护该包，请核对 ${source}，使用${requirement} ${installedVersion} 的实际版本后重新预览、更新。`,
    )
  }
}
