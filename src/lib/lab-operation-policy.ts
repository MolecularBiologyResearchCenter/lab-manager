export const LAB_OPERATION_START = new Date('2027-01-04T00:00:00+09:00')

export const LAB_OPERATION_NOTICE = 'アプリは１月４日からの運用です。１月３日以前の予約は現行の Outlook で行った下さい。'

export function isBeforeLabOperationStart(date = new Date()) {
    return date.getTime() < LAB_OPERATION_START.getTime()
}

