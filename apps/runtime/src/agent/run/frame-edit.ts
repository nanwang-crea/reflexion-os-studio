import { CommandError } from '../errors.js'

export function orderEditedFrames(
  previous: string[],
  next: string[],
): string[] {
  const [first, last] = previous
  if (!last) return next
  if (
    next[0] === last &&
    next.length === 2 &&
    next[1] !== first &&
    next[1] !== last
  )
    return [next[1], last]
  if (next[0] === last || (next.includes(first) && next.indexOf(first) !== 0))
    throw new CommandError(
      'invalid_request',
      '首帧和尾帧的位置不能互换。请先选定首帧，再添加尾帧',
    )
  return next
}
