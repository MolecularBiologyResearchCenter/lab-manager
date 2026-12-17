export const ANNUAL_REGISTRATION_FEES = {
    FACULTY_STAFF: 5000,
    GRADUATE_STUDENT: 0,
    UNDERGRADUATE_STUDENT: 0,
} as const

export const ANNUAL_REGISTRATION_FEE_LABELS = {
    FACULTY_STAFF: '教職員：年額5,000円',
    GRADUATE_STUDENT: '大学院生：無料（0円）',
    UNDERGRADUATE_STUDENT: '学部学生：無料（0円）',
} as const

export function getAnnualRegistrationUnitFee(affiliationType: string): number {
    if (!(affiliationType in ANNUAL_REGISTRATION_FEES)) {
        throw new Error(`年間登録料に未対応の所属区分です: ${affiliationType}`)
    }
    return ANNUAL_REGISTRATION_FEES[affiliationType as keyof typeof ANNUAL_REGISTRATION_FEES]
}

export function getAnnualRegistrationFeeLabel(affiliationType: string): string {
    if (!(affiliationType in ANNUAL_REGISTRATION_FEE_LABELS)) {
        throw new Error(`年間登録料に未対応の所属区分です: ${affiliationType}`)
    }
    return ANNUAL_REGISTRATION_FEE_LABELS[affiliationType as keyof typeof ANNUAL_REGISTRATION_FEE_LABELS]
}
