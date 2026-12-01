// Story order for file and folder names. A plain sort with numbers read as numbers puts "Chapter 2"
// before "Chapter 10", but not names numbered in Chinese numerals: 第三章 would come before 第二章,
// as 三 sits before 二 in Unicode. So numerals are read as the numbers they are, Chinese and
// Japanese alike (一 to 九, 十, 百, 千, 万, 零 and 〇, the formal 壱 弐 参 拾 and their kin, 廿 and
// 卅), and full-width digits as digits, before the names are compared.

const DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 壱: 1, 壹: 1, 弌: 1, 二: 2, 两: 2, 兩: 2, 弐: 2, 貳: 2, 贰: 2, 三: 3, 参: 3, 參: 3, 叁: 3, 四: 4, 肆: 4,
  五: 5, 伍: 5, 六: 6, 陸: 6, 陆: 6, 七: 7, 柒: 7, 漆: 7, 八: 8, 捌: 8, 九: 9, 玖: 9
}
const UNITS: Record<string, number> = { 十: 10, 拾: 10, 什: 10, 百: 100, 佰: 100, 陌: 100, 千: 1000, 仟: 1000, 阡: 1000 }
/** Twenty and thirty in one character, as in 廿一 (21). */
const TENS: Record<string, number> = { 廿: 20, 卅: 30 }
const MYRIAD = /[万萬]/
const RUN = /[零〇一壱壹弌二两兩弐貳贰三参參叁四肆五伍六陸陆七柒漆八捌九玖十拾什百佰陌千仟阡万萬廿卅]+/g

/** A number written in Chinese or Japanese numerals: 十一 is 11, 二十 is 20, 一百零五 is 105, 弐拾 is 20, 廿一 is 21, 二〇二六 is 2026. */
export function chineseNumber(text: string): number {
  // Written digit by digit, as years often are, when there are no tens, hundreds or thousands.
  if (![...text].some((ch) => UNITS[ch] || TENS[ch] || MYRIAD.test(ch))) return Number([...text].map((ch) => DIGITS[ch] ?? 0).join(''))
  let total = 0
  let section = 0
  let digit = 0
  for (const ch of text) {
    if (MYRIAD.test(ch)) {
      total += (section + digit || 1) * 10_000
      section = 0
      digit = 0
    } else if (TENS[ch]) {
      section += TENS[ch]
      digit = 0
    } else if (UNITS[ch]) {
      // 十 on its own (or leading, as in 十一) means one ten.
      section += (digit || 1) * UNITS[ch]
      digit = 0
    } else digit = DIGITS[ch] ?? 0
  }
  return total + section + digit
}

const keys = new Map<string, string>()

/** A name as it is compared: full-width characters folded and Chinese numerals written as digits. */
function keyOf(name: string): string {
  let key = keys.get(name)
  if (key === undefined) {
    key = name.normalize('NFKC').replace(RUN, (run) => String(chineseNumber(run)))
    if (keys.size > 5000) keys.clear()
    keys.set(name, key)
  }
  return key
}

/** Compares two names in story order: numbers as numbers, whether written in digits or in Chinese or Japanese numerals. */
export function storyOrder(a: string, b: string): number {
  return keyOf(a).localeCompare(keyOf(b), undefined, { numeric: true, sensitivity: 'base' }) || a.localeCompare(b)
}
