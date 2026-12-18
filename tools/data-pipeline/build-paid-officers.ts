interface Rule {
  id: string
  adm: boolean
  cats: string[]
  dep?: string
}
export function buildPaidOfficers(rules: Rule[], officers: readonly { id: string }[]) {
  const index = new Map(rules.map((r) => [r.id, r]))
  const ids = new Set(officers.map((o) => o.id))
  if (!rules.length || index.size !== rules.length) throw Error('付費人物名單為空或重複')
  return rules.map(({ id, adm, cats, dep }) => {
    if (
      !ids.has(id) ||
      typeof adm !== 'boolean' ||
      !Array.isArray(cats) ||
      !cats.length ||
      cats.some((c) => typeof c !== 'string' || !c.trim()) ||
      (adm && dep !== undefined)
    )
      throw Error('付費人物資料錯誤 ' + id)
    const requires: string[] = []
    while (dep !== undefined) {
      const parent = index.get(dep)
      if (!parent || dep === id || requires.includes(dep) || (!parent.adm && !parent.dep))
        throw Error('編年史前置錯誤 ' + id)
      requires.push(dep)
      dep = parent.dep
    }
    return { id, adm, cats, requires }
  })
}

/** 普通名冊由全名冊扣除付費人物，雲端只需 ID 校驗取消勾選的項目。 */
export function buildRegularOfficerIds(
  officers: readonly { id: string }[],
  paid: readonly { id: string }[],
) {
  const paidIds = new Set(paid.map((o) => o.id))
  return officers.filter((o) => !paidIds.has(o.id)).map((o) => o.id)
}
