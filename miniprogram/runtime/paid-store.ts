export interface PaidOfficer {
  id: string
  adm: boolean
  cats: string[]
  requires: string[]
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const paidOfficers = require('../generated/paid-officers') as readonly PaidOfficer[]
export const paidIds = new Set(paidOfficers.map((r) => r.id))

export const paidFrames = Object.fromEntries([...paidIds].map((id) => [id, true]))
