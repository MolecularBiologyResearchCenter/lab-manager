import { prisma } from '@/lib/prisma'
import { getAuthenticatedUser } from '@/lib/auth'
import { recordAuditLog, recordAuthorizationFailure } from '@/lib/audit'
import { API_ERROR_CODES, apiErrorResponse, apiSuccessResponse, createRequestId } from '@/lib/api-response'
import { getActiveInvoiceReminderPeriod, getInvoiceReminderDedupeKey, INVOICE_ISSUE_REMINDER_TYPE } from '@/lib/invoice-reminders'
import { performanceTrace } from '@/lib/performance'

const NEW_USER_NOTIFICATION_TYPE = 'NEW_USER_REGISTRATION'
const MICROSOFT_GROUP_SYNC_FAILURE_TYPE = 'MICROSOFT_GROUP_SYNC_FAILURE'
// 通知機能の切り替え時に取りこぼした登録を救済できる期間。
const RECENT_REGISTRATION_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000
const NOTIFICATION_SYNC_INTERVAL_MS = 60 * 1000
const NOTIFICATION_AUDIT_INTERVAL_MS = 5 * 60 * 1000
let lastNotificationSyncAt = 0
const lastNotificationAuditAtByUser = new Map<string, number>()

function isMissingRetryColumn(error: unknown) {
    return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'P2022')
}

/**
 * 登録処理と通知作成が別リクエストになった場合に備え、直近の登録だけを補完する。
 * dedupeKeyを一意キーとして使うため、ポーリングや同時アクセスでも通知は重複しない。
 */
async function syncRecentRegistrationNotifications(currentUser: { id: string; name: string; role: string }) {
    const since = new Date(Date.now() - RECENT_REGISTRATION_LOOKBACK_MS)
    const users = await prisma.user.findMany({
        where: {
            createdAt: { gte: since },
            adminNotificationsTarget: {
                none: { type: NEW_USER_NOTIFICATION_TYPE },
            },
        },
        select: {
            id: true,
            name: true,
            department: true,
            laboratory: true,
            employeeId: true,
        },
        orderBy: { createdAt: 'asc' },
        take: 100,
    })

    for (const user of users) {
        try {
            let notification: { id: string }
            try {
                notification = await prisma.adminNotification.create({
                    data: {
                        type: NEW_USER_NOTIFICATION_TYPE,
                        targetUserId: user.id,
                        name: user.name,
                        department: user.department,
                        laboratory: user.laboratory,
                        employeeId: user.employeeId,
                        dedupeKey: `${NEW_USER_NOTIFICATION_TYPE}:${user.id}`,
                    },
                    select: { id: true },
                })
            } catch (error) {
                // Preview DBへdedupeKeyマイグレーションが未適用でも通知を表示できるようにする。
                if (!(error && typeof error === 'object' && 'code' in error && error.code === 'P2022')) throw error
                const existing = await prisma.adminNotification.findFirst({
                    where: { type: NEW_USER_NOTIFICATION_TYPE, targetUserId: user.id },
                    select: { id: true },
                })
                notification = existing ?? await prisma.adminNotification.create({
                    data: {
                        type: NEW_USER_NOTIFICATION_TYPE,
                        targetUserId: user.id,
                        name: user.name,
                        department: user.department,
                        laboratory: user.laboratory,
                        employeeId: user.employeeId,
                    },
                    select: { id: true },
                })
            }
            await recordAuditLog({
                actor: currentUser,
                action: 'ADMIN_NOTIFICATION_CREATE',
                targetType: 'AdminNotification',
                targetId: notification.id,
                summary: '新規利用者登録の管理者通知を補完しました。',
            })
        } catch (error) {
            // 同時ポーリングによる一意制約エラーは、別リクエストが作成済みなので無視する。
            if (error instanceof Error && error.message.includes('Unique constraint')) continue
            await recordAuditLog({
                actor: currentUser,
                action: 'ADMIN_NOTIFICATION_CREATE_FAILURE',
                targetType: 'AdminNotification',
                targetId: user.id,
                summary: '新規利用者登録通知の補完に失敗しました。',
            })
            console.error('新規利用者登録通知の補完に失敗しました。')
        }
    }
}

async function syncInvoiceIssueReminder() {
    const period = getActiveInvoiceReminderPeriod(new Date())
    if (!period) return

    const invoiceWhere = { fiscalYear: period.fiscalYear, quarter: period.quarter }
    const [totalCount, issuedCount] = await Promise.all([
        prisma.invoice.count({ where: invoiceWhere }),
        prisma.invoice.count({ where: { ...invoiceWhere, status: 'issued' } }),
    ])
    const needsReminder = totalCount === 0 || issuedCount < totalCount
    const dedupeKey = getInvoiceReminderDedupeKey(period)
    const existing = await prisma.adminNotification.findUnique({
        where: { dedupeKey },
        select: { id: true, resolvedAt: true },
    })

    if (!needsReminder) {
        if (existing && !existing.resolvedAt) {
            await prisma.adminNotification.update({ where: { id: existing.id }, data: { resolvedAt: new Date() } })
        }
        return
    }

    await prisma.adminNotification.upsert({
        where: { dedupeKey },
        create: {
            type: INVOICE_ISSUE_REMINDER_TYPE,
            targetUserId: null,
            name: '請求書を発行してください',
            fiscalYear: period.fiscalYear,
            quarter: period.quarter,
            dedupeKey,
        },
        update: { resolvedAt: null },
    })

    if (existing?.resolvedAt) {
        await prisma.$transaction([
            prisma.adminNotification.update({ where: { id: existing.id }, data: { resolvedAt: null } }),
            prisma.adminNotificationRead.deleteMany({ where: { notificationId: existing.id } }),
        ])
    }
}

export async function GET() {
    const requestId = createRequestId()
    const trace = performanceTrace('api.admin.notifications', requestId)

    try {
        const currentUser = await trace.measure('auth', getAuthenticatedUser)
        const status = !currentUser
            ? 401
            : currentUser.role === 'ADMIN' || currentUser.role === 'CENTER_DIRECTOR'
                ? null
                : 403
        if (status === 401) {
            trace.finish('failure', { status: 401 })
            return apiErrorResponse(401, API_ERROR_CODES.AUTH_REQUIRED, 'ログインが必要です。', 'ログインしてから、もう一度お試しください。', requestId)
        }
        if (status === 403) {
            await recordAuthorizationFailure(currentUser, 'ADMIN_OR_CENTER_DIRECTOR')
            trace.finish('failure', { status: 403 })
            return apiErrorResponse(403, API_ERROR_CODES.FORBIDDEN, 'この操作を行う権限がありません。', '管理者またはセンター長権限でログインしてください。', requestId)
        }

        const now = Date.now()
        if (now - lastNotificationSyncAt >= NOTIFICATION_SYNC_INTERVAL_MS) {
            lastNotificationSyncAt = now
            await trace.measure('prismaQuery', async () => {
                await syncInvoiceIssueReminder()
                await syncRecentRegistrationNotifications(currentUser!)
            })
        }

        // Both reads must follow notification synchronization, but are independent.
        const [notifications, unreadCount] = await trace.measure('prismaQuery', () => Promise.all([
            (async () => {
                try {
                    return await prisma.adminNotification.findMany({
                        where: {
                            OR: [
                                { type: { notIn: [INVOICE_ISSUE_REMINDER_TYPE, MICROSOFT_GROUP_SYNC_FAILURE_TYPE] } },
                                { type: INVOICE_ISSUE_REMINDER_TYPE, resolvedAt: null },
                                { type: MICROSOFT_GROUP_SYNC_FAILURE_TYPE, resolvedAt: null },
                            ],
                        },
                        select: {
                            id: true,
                            type: true,
                            targetUserId: true,
                            name: true,
                            department: true,
                            laboratory: true,
                            employeeId: true,
                            fiscalYear: true,
                            quarter: true,
                            microsoftGroupSyncErrorCode: true,
                            microsoftGroupSyncEmail: true,
                            createdAt: true,
                            reads: {
                                where: { adminId: currentUser!.id },
                                select: { readAt: true },
                            },
                        },
                        orderBy: { createdAt: 'desc' },
                        take: 50,
                    })
                } catch (error) {
                    if (!isMissingRetryColumn(error)) throw error
                    return prisma.adminNotification.findMany({
                        where: {
                            OR: [
                                { type: { notIn: [INVOICE_ISSUE_REMINDER_TYPE, MICROSOFT_GROUP_SYNC_FAILURE_TYPE] } },
                                { type: INVOICE_ISSUE_REMINDER_TYPE, resolvedAt: null },
                                { type: MICROSOFT_GROUP_SYNC_FAILURE_TYPE, resolvedAt: null },
                            ],
                        },
                        select: {
                            id: true,
                            type: true,
                            targetUserId: true,
                            name: true,
                            department: true,
                            laboratory: true,
                            employeeId: true,
                            fiscalYear: true,
                            quarter: true,
                            microsoftGroupSyncErrorCode: true,
                            createdAt: true,
                            reads: {
                                where: { adminId: currentUser!.id },
                                select: { readAt: true },
                            },
                        },
                        orderBy: { createdAt: 'desc' },
                        take: 50,
                    })
                }
            })(),
            prisma.adminNotification.count({
                where: {
                    OR: [
                        { type: { notIn: [INVOICE_ISSUE_REMINDER_TYPE, MICROSOFT_GROUP_SYNC_FAILURE_TYPE] } },
                        { type: INVOICE_ISSUE_REMINDER_TYPE, resolvedAt: null },
                        { type: MICROSOFT_GROUP_SYNC_FAILURE_TYPE, resolvedAt: null },
                    ],
                    reads: { none: { adminId: currentUser!.id } },
                },
            }),
        ]))

        const lastAuditAt = lastNotificationAuditAtByUser.get(currentUser!.id) ?? 0
        if (now - lastAuditAt >= NOTIFICATION_AUDIT_INTERVAL_MS) {
            lastNotificationAuditAtByUser.set(currentUser!.id, now)
            await recordAuditLog({
                actor: currentUser,
                action: 'ADMIN_NOTIFICATION_VIEW',
                targetType: 'AdminNotification',
                summary: '管理者通知を閲覧しました。',
                metadata: { notificationCount: notifications.length },
            })
        }

        trace.finish()
        return apiSuccessResponse({
            unreadCount,
            notifications: notifications.map(({ reads, ...notification }) => ({
                ...notification,
                canRetryMicrosoftGroupSync: 'microsoftGroupSyncEmail' in notification
                    ? Boolean(notification.microsoftGroupSyncEmail)
                    : false,
                ...('microsoftGroupSyncEmail' in notification ? { microsoftGroupSyncEmail: undefined } : {}),
                isRead: reads.length > 0,
            })),
        }, requestId)
    } catch {
        trace.finish('failure')
        console.error(`[${requestId}] 管理者通知の取得に失敗しました。`)
        return apiErrorResponse(500, API_ERROR_CODES.INTERNAL_ERROR, '管理者通知を取得できませんでした。', '時間をおいて、もう一度お試しください。', requestId)
    }
}
