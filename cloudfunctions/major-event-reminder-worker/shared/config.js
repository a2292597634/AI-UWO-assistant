/** 模板與正文只由服務端配置。缺失或型別不符時必須先停用。 */
const AD_UNIT_ID = 'adunit-accfb914625e0bc7'
const OLD_APP_ID = 'wx8f961bcd8b26996a'
const NEW_APP_ID = 'wxd0bc7afdc9cd334a'
const PROFILES = [
  { activity: 'thing', start: 'time' },
  { eventType: 'thing', zone: 'thing', start: 'time', lead: 'thing', note: 'thing' },
]
function validFields(fields) {
  return (
    Array.isArray(fields) &&
    PROFILES.some(
      (sources) =>
        fields.length === Object.keys(sources).length &&
        Object.entries(sources).every(
          ([source, type]) =>
            fields.filter(
              (field) =>
                field?.source === source &&
                field.type === type &&
                typeof field.key === 'string' &&
                new RegExp(`^${type}[1-9][0-9]*$`).test(field.key),
            ).length === 1,
        ) &&
        new Set(fields.map((field) => field.key)).size === fields.length,
    )
  )
}
function validateConfig(config = {}) {
  let reason = null
  if (typeof config.templateId !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(config.templateId)) {
    reason = '尚未配置有效的微信訂閱消息模板'
  } else if (!validFields(config.fields)) {
    reason = '微信訂閱消息模板欄位配置不完整或型別無效'
  } else if (!['developer', 'trial', 'formal'].includes(config.miniprogramState)) {
    reason = '尚未配置有效的微信消息跳轉版本'
  }
  return {
    enabled: reason === null,
    reason,
    templateId: reason ? '' : config.templateId,
    adUnitId: config.disableAds === true ? '' : AD_UNIT_ID,
  }
}
function configFromEnvironment(env) {
  let fields = []
  try {
    fields = JSON.parse(env.MAJOR_REMINDER_TEMPLATE_FIELDS || '[]')
  } catch {
    /* 無效 JSON 維持停用。 */
  }
  let batchTemplates = []
  try {
    batchTemplates = JSON.parse(env.MAJOR_REMINDER_BATCH_TEMPLATES || '[]')
  } catch {
    /* registry 空窗不影響舊模板。 */
  }
  const config = {
    batchTemplates,
    templateId: env.MAJOR_REMINDER_TEMPLATE_ID || '',
    fields,
    miniprogramState: env.MAJOR_REMINDER_MINIPROGRAM_STATE || '',
  }
  if (env.MAJOR_REMINDER_NEW_ENABLED === 'true')
    config.sharedApp = {
      ...configFromEnvironment({
        MAJOR_REMINDER_TEMPLATE_ID: env.MAJOR_REMINDER_NEW_TEMPLATE_ID,
        MAJOR_REMINDER_TEMPLATE_FIELDS: env.MAJOR_REMINDER_NEW_TEMPLATE_FIELDS,
        MAJOR_REMINDER_BATCH_TEMPLATES: env.MAJOR_REMINDER_NEW_BATCH_TEMPLATES,
        MAJOR_REMINDER_MINIPROGRAM_STATE: env.MAJOR_REMINDER_NEW_MINIPROGRAM_STATE,
      }),
      disableAds: true,
    }
  return config
}
function notificationData(config, reference, occurrence, leadSeconds) {
  if (!validateConfig(config).enabled) throw new Error('提醒配置不可用')
  const zone = reference.zones.find((item) => item.id === occurrence.zoneId)?.name
  const eventType = reference.eventTypes.find((item) => item.id === occurrence.eventTypeId)?.name
  const activityLead = { 10800: '3小時', 3600: '1小時', 600: '10分鐘' }[leadSeconds]
  const sources = {
    eventType,
    zone,
    activity:
      zone && eventType && activityLead ? `${zone}·${eventType}預報｜${activityLead}後` : undefined,
    // 舊任務保留原東八區格式，新任務與時刻表同樣四捨五入至分鐘。
    start: new Date(
      occurrence.utcOffsetMinutes === undefined
        ? (occurrence.triggerAtUnixSeconds + 8 * 3600) * 1000
        : (Math.round(occurrence.triggerAtUnixSeconds / 60) + occurrence.utcOffsetMinutes) * 60000,
    )
      .toISOString()
      .slice(0, 16)
      .replace('T', ' '),
    lead: { 10800: '開始前3小時', 3600: '開始前1小時', 600: '開始前10分鐘' }[leadSeconds],
    note: '依週期預測，實際狀態以遊戲為準',
  }
  const data = {}
  for (const field of config.fields) {
    const value = sources[field.source]
    if (
      typeof value !== 'string' ||
      (field.type === 'thing' && [...value].length > 20) ||
      (field.type === 'time' && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value))
    )
      throw new Error('通知欄位超出微信型別限制')
    data[field.key] = { value }
  }
  return data
}
function sameFields(a, b) {
  const canonical = (fields) =>
    JSON.stringify(
      [...fields]
        .map(({ source, key, type }) => ({ source, key, type }))
        .sort((x, y) => x.source.localeCompare(y.source)),
    )
  return validFields(a) && validFields(b) && canonical(a) === canonical(b)
}
function validateBatchConfig(config = {}) {
  const templates = config.batchTemplates
  const valid =
    Array.isArray(templates) &&
    templates.length === 3 &&
    [10800, 3600, 600].every((lead, i) => {
      const item = templates[i]
      return (
        item?.leadSeconds === lead &&
        Object.keys(item).length === 4 &&
        ['leadSeconds', 'templateId', 'fields', 'title'].every((key) => Object.hasOwn(item, key)) &&
        typeof item.title === 'string' &&
        item.title.trim().length > 0 &&
        item.title.length <= 100 &&
        validateConfig({
          templateId: item.templateId,
          fields: item.fields,
          miniprogramState: config.miniprogramState,
        }).enabled &&
        (item.templateId !== config.templateId || sameFields(item.fields, config.fields))
      )
    }) &&
    new Set(templates.map((t) => t.templateId)).size === 3 &&
    new Set(templates.map((t) => t.title.trim())).size === 3
  return {
    enabled: !!valid,
    reason: valid ? null : '尚未配置完整且相容的三個微信訂閱消息模板',
    adUnitId: config.disableAds === true ? '' : AD_UNIT_ID,
    templates: valid
      ? templates.map(({ leadSeconds, templateId, title }) => ({ leadSeconds, templateId, title }))
      : [],
  }
}
/** 舊 primary 優先；registry 空窗不可改寫舊任務正文。 */
function resolveSharedConfig(config, forDelivery = false) {
  const shared = config.sharedApp
  return shared &&
    validateConfig(shared).enabled &&
    (forDelivery || validateBatchConfig(shared).enabled)
    ? shared
    : null
}
function resolveOwnerProfile(config, owner, forDelivery = false) {
  if (typeof owner !== 'string' || !owner || owner.length > 128) return null
  const shared = owner.startsWith(NEW_APP_ID + ':')
  const openId = shared ? owner.slice(NEW_APP_ID.length + 1) : owner
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(openId)) return null
  if (shared) {
    const selected = resolveSharedConfig(config, forDelivery)
    if (!selected) return null
    return { appId: NEW_APP_ID, openId, config: selected }
  }
  return { appId: OLD_APP_ID, openId, config }
}
function resolveJobConfig(config, templateId, owner) {
  // 既有雙參數介面維持舊模板；worker必須帶持久化owner，禁止跨端借模板。
  if (arguments.length >= 3) {
    const profile = resolveOwnerProfile(config, owner, true)
    if (!profile) return null
    config = profile.config
  }
  if (templateId === config.templateId && validateConfig(config).enabled) return config
  if (!validateBatchConfig(config).enabled) return null
  const template = config.batchTemplates.find((t) => t.templateId === templateId)
  return template ? { ...config, templateId: template.templateId, fields: template.fields } : null
}
module.exports = {
  AD_UNIT_ID,
  validateConfig,
  validateBatchConfig,
  resolveJobConfig,
  configFromEnvironment,
  notificationData,
  resolveOwnerProfile,
  resolveSharedConfig,
}
