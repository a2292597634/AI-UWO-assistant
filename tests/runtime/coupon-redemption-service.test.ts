import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createCouponRedemptionService,
  CouponRedemptionError,
} from '../../miniprogram/subpkg-coupon/runtime/coupon-redemption-service'

const mockCallFunction = vi.fn()

vi.stubGlobal('wx', {
  cloud: {
    init: vi.fn(),
    callFunction: mockCallFunction,
  },
})

const validInput = {
  gameServerId: 'UWOGL-US-01' as const,
  userNo: '航海家',
  couponNo: 'UWO-1',
}

describe('兌換碼 Runtime service adapter', () => {
  it('單人及整批逐項略過全空白回執', async () => {
    const bad = { code: 'success', message: ' ' }
    mockCallFunction
      .mockResolvedValueOnce({ result: { ok: true, data: bad } })
      .mockResolvedValueOnce({ result: { ok: false, code: 'coupon-invalid', message: '   ' } })
      .mockResolvedValueOnce({
        result: { ok: true, data: [bad, { code: 'success', message: '成功' }] },
      })
    const service = createCouponRedemptionService()
    await expect(service.submit(validInput)).rejects.toMatchObject({ code: 'unknown' })
    await expect(service.submit(validInput)).rejects.toMatchObject({ code: 'unknown' })
    expect(
      (
        await service.submitBatch(
          [validInput, { ...validInput, userNo: '乙' }],
          validInput.couponNo,
        )
      ).map((x) => x.code),
    ).toEqual(['unknown', 'success'])
  })
  it.each([
    { ok: false, code: 'coupon-used', message: '已使用' },
    { ok: false, code: 'batch-invalid' },
    { ok: false, code: 'batch-unavailable', message: '' },
  ])('整批未確認不得套用單人回執或不完整的錯誤信封 %#', async (result) => {
    mockCallFunction.mockResolvedValue({ result })
    await expect(
      createCouponRedemptionService().submitBatch(
        [validInput, { ...validInput, userNo: '乙' }],
        validInput.couponNo,
      ),
    ).rejects.toMatchObject({ code: 'unknown' })
  })
  it.each([
    { ok: false, code: 'success', message: '不可信' },
    { ok: true, data: { code: 'retry-later', message: '不可信' } },
  ])('單人矛盾回執只提示核對 %#', async (result) => {
    mockCallFunction.mockResolvedValue({ result })
    await expect(createCouponRedemptionService().submit(validInput)).rejects.toMatchObject({
      code: 'unknown',
    })
  })

  it('批次收到不完整個別信封仍保留同批有效結果', async () => {
    mockCallFunction.mockResolvedValue({
      result: { ok: true, data: [{ code: 'success', message: '成功' }, { code: 'invalid' }] },
    })
    const result = await createCouponRedemptionService().submitBatch(
      [validInput, { ...validInput, userNo: '乙' }],
      validInput.couponNo,
    )
    expect(result.map((x) => x.code)).toEqual(['success', 'unknown'])
  })
  beforeEach(() => {
    vi.clearAllMocks()
    mockCallFunction.mockReset()
  })

  it('只向 coupon-redemption 雲函數提交三個官方欄位', async () => {
    mockCallFunction.mockResolvedValue({
      result: { ok: true, data: { code: 'success', message: '獎勵已發送至遊戲內信箱。' } },
    })

    await createCouponRedemptionService().submit(validInput)

    expect(mockCallFunction).toHaveBeenCalledWith({
      name: 'coupon-redemption',
      data: validInput,
    })
  })

  it('將已知失敗碼轉為 typed error', async () => {
    mockCallFunction.mockResolvedValue({
      result: { ok: false, code: 'coupon-used', message: '這個兌換碼已經使用過。' },
    })

    await expect(createCouponRedemptionService().submit(validInput)).rejects.toMatchObject({
      code: 'coupon-used',
      message: '這個兌換碼已經使用過。',
    })
  })

  it('拒絕未知 success envelope，且不暴露伺服器原文', async () => {
    mockCallFunction.mockResolvedValue({
      result: { ok: true, data: { code: 'third-party-detail' } },
    })

    const error = await createCouponRedemptionService()
      .submit(validInput)
      .catch((value: unknown) => value)

    expect(error).toBeInstanceOf(CouponRedemptionError)
    expect(error).toMatchObject({ code: 'unknown' })
    expect((error as Error).message).toBe('結果未確認，請先到官方頁面確認再嘗試。')
  })

  it('把 CloudBase 連線錯誤轉成安全的 unknown error', async () => {
    mockCallFunction.mockRejectedValue(new Error('internal secret'))

    const error = await createCouponRedemptionService()
      .submit(validInput)
      .catch((value: unknown) => value)

    expect(error).toMatchObject({ code: 'unknown' })
    expect((error as Error).message).not.toContain('secret')
    expect((error as Error).message).toBe('結果未確認，請先到官方頁面確認再嘗試。')
    expect(mockCallFunction).toHaveBeenCalledTimes(1)
  })
})
