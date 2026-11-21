/** 三平台可移植的单个文件名；不接受路径或 Windows 设备保留名称。 */
export function fileNameError(name: string): string | null {
  return !name.trim() ||
    /[\\/:*?"<>|\u0000-\u001f]/.test(name) ||
    /[. ]$/.test(name) ||
    /^\.{1,2}$/.test(name) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)
    ? '请输入有效名称，不含路径分隔符、保留名称或末尾空格。'
    : null
}
