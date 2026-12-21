import { CustomConverter } from 'opencc-js/core'
import STCharacters from 'opencc-js/dict/STCharacters'

const toTraditional = CustomConverter(STCharacters)

/** OpenCC 简转繁：仅用于单字精研中的繁体楷书，不修改正文和草书字形。 */
export function toTraditionalKai(char: string): string {
  return toTraditional(char)
}
