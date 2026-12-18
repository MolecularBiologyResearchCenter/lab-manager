'use server'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { recordAuditLog } from '@/lib/audit'
import { generateInvoicePdf } from '@/lib/invoice-pdf'
import { sha256Pdf, validateGeneratedInvoicePdf } from '@/lib/invoice-pdf-security'
import { formatTokyoDateTime } from '@/lib/date-format'
import { reservationStatusFilter, validateReservationWindow } from '@/lib/reservation-rules'
import { getAnnualRegistrationFee, getCurrentQuarter, getQuarterDates, getTokyoDateParts } from '@/lib/invoice'
import {
    checkAuthThrottle,
    getAuthThrottleKeys,
    registerLoginFailure,
    registerPasswordResetRequest,
    registerPasswordResetCodeAttempt,
    resetLoginFailures,
} from '@/lib/auth-rate-limit'
import {
    clearSessionCookie,
    credentialUserSelect,
    getAuthenticatedUser,
    requireAdmin,
    requireCenterDirector,
    requireUser,
    setSessionCookie,
} from '@/lib/auth'
import {
    createAdminPasswordResetCode,
    generateTemporaryPassword,
    hashPassword,
    hashPasswordResetToken,
    verifyPassword,
} from '@/lib/password'
import { claimIdempotencyKey, completeIdempotencyKey, releaseIdempotencyKey } from '@/lib/idempotency'
import { performanceTrace } from '@/lib/performance'
import { getMicrosoftGroupMembershipStatus, syncUserMicrosoftGroupMembership, verifyMicrosoftDirectoryUser } from '@/lib/microsoft-group-sync'
import { isKitasatoEmail, KITASATO_EMAIL_ERROR, normalizeEmail } from '@/lib/university-email'
import { AFFILIATION_TYPES, ENROLLMENT_STATUSES } from '@/lib/user-lifecycle'

/**
 * Get the current quarter (1, 2, or 3) based on the month
 * Quarter 1: Jan-Apr (months 0-3)
 * Quarter 2: May-Aug (months 4-7)
 * Quarter 3: Sep-Dec (months 8-11)
 */
const concurrentReservationError = '同時に別の予約が登録されました。画面を更新して空き状況を確認してください。'
const reservationFailedError = '予約処理中にエラーが発生しました。画面を更新して、もう一度お試しください。'
type ReservationActionResult = { success: true } | { success: false; error: string }
type LoginActionResult = { success: true } | { success: false; error: string }
type RegisterActionResult = { success: true; generatedPassword: string; notice?: string; pendingApproval?: boolean } | { success: false; error: string }

const authAuditActor = { name: '認証システム', role: 'SYSTEM' }
const genericLoginError = 'アカウントまたはパスワードが正しくありません。'

function isTransactionConflict(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034'
}

function getReservationErrorCode(error: unknown): string {
    if (isTransactionConflict(error)) return 'RESERVATION_TRANSACTION_CONFLICT'
    if (error instanceof Prisma.PrismaClientKnownRequestError) return `PRISMA_${error.code}`
    return 'RESERVATION_CREATE_FAILED'
}

export async function getDashboardData() {
    const trace = performanceTrace('dashboard.user')
    const currentUser = await requireUser()
    const now = new Date()
    const currentQuarter = getCurrentQuarter(now)
    const { start: startOfQuarter, end: endOfQuarter } = getQuarterDates(now.getFullYear(), currentQuarter)

    // Get total cost for current quarter
    const usageQuery = prisma.usageLog.findMany({
        where: {
            userId: currentUser.id,
            date: {
                gte: startOfQuarter,
                lt: endOfQuarter,
            },
        },
        select: {
            id: true,
            totalCost: true,
            date: true,
            reagent: { select: { name: true } },
        },
        orderBy: {
            date: 'desc',
        },
    })

    // Get upcoming reservations (starting from today 00:00)
    const startOfDay = new Date(now)
    startOfDay.setHours(0, 0, 0, 0)

    const reservationsQuery = prisma.reservation.findMany({
        where: {
            userId: currentUser.id,
            status: reservationStatusFilter,
            startTime: {
                gte: startOfDay,
            },
        },
        select: {
            id: true,
            startTime: true,
            endTime: true,
            equipment: { select: { name: true } },
        },
        orderBy: {
            startTime: 'asc',
        },
        take: 100,
    })

    // Get equipment status (count of active reservations right now)
    const activeCountQuery = prisma.reservation.count({
        where: {
            startTime: { lte: now },
            endTime: { gt: now },
            status: reservationStatusFilter,
        },
    })
    const [usageLogs, upcomingReservations, activeReservationsCount] = await trace.measure('prismaQuery', () => Promise.all([usageQuery, reservationsQuery, activeCountQuery]))
    const usageCost = usageLogs.reduce((sum: number, log: any) => sum + log.totalCost, 0)
    // The server calculates the annual registration fee for the first billing
    // period after registration; the client never supplies or alters this value.
    const annualRegistrationFee = getAnnualRegistrationFee(currentUser.affiliationType, currentUser.createdAt, getTokyoDateParts(now).year, currentQuarter)
    const totalCost = usageCost + annualRegistrationFee

    // Generate quarter label
    let quarterLabel = ''
    switch (currentQuarter) {
        case 1:
            quarterLabel = '1-4月'
            break
        case 2:
            quarterLabel = '5-8月'
            break
        case 3:
            quarterLabel = '9-12月'
            break
    }

    const result = {
        totalCost,
        annualRegistrationFee,
        upcomingReservations,
        activeReservationsCount,
        currentQuarter,
        fiscalYear: getTokyoDateParts(now).year,
        quarterLabel,
        usageLogs,
    }
    trace.finish()
    return result
}

export async function getEquipmentList() {
    const trace = performanceTrace('equipment.list')
    try {
        await trace.measure('auth', requireUser)
        const equipment = await trace.measure('prismaQuery', () => prisma.equipment.findMany())
        trace.finish()
        return equipment
    } catch (error) {
        trace.finish('failure', { errorCode: 'EQUIPMENT_LIST_FAILED' })
        throw error
    }
}

export async function getReagentList() {
    await requireUser()
    const reagents = await prisma.reagent.findMany()
    const nameCollator = new Intl.Collator('ja', {
        numeric: true,
        sensitivity: 'base',
    })

    return reagents.sort((a: { name: string }, b: { name: string }) => nameCollator.compare(a.name, b.name))
}

export async function createReservation(equipmentId: string, userId: string, startTime: Date, endTime: Date, phoneNumber?: string, idempotencyKey?: string): Promise<ReservationActionResult> {
    const trace = performanceTrace('reservation.create')
    const currentUser = await trace.measure('auth', requireUser)
    if (currentUser.id !== userId) throw new Error('他のユーザーの予約は作成できません。')
    if (currentUser.enrollmentStatus !== 'ACTIVE') throw new Error('現在の在籍状態では新規予約を作成できません。')

    const equipment = await trace.measure('prismaQuery', () => prisma.equipment.findUnique({ where: { id: equipmentId }, select: { name: true } }))
    if (!equipment) return { success: false, error: '指定された機器が見つかりません。' }
    const validationError = validateReservationWindow(equipment.name, startTime, endTime)
    if (validationError) return { success: false, error: validationError }

    let idempotencyClaimed = false
    try {
        const claim = await trace.measure('prismaQuery', () => claimIdempotencyKey(currentUser.id, 'reservation.create', idempotencyKey))
        if (claim.state === 'duplicate') return (claim.result as ReservationActionResult | null) ?? { success: false, error: '処理中です。完了するまでお待ちください。' }
        idempotencyClaimed = true

        const created = await trace.measure('prismaQuery', () => prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
            const overlap = await transaction.reservation.findFirst({
                where: {
                    equipmentId,
                    status: reservationStatusFilter,
                    startTime: { lt: endTime },
                    endTime: { gt: startTime },
                },
                select: { id: true },
            })

            if (overlap) return null

            const reservation = await transaction.reservation.create({
                data: { equipmentId, userId, startTime, endTime, ...(phoneNumber ? { phoneNumber } : {}) },
            })
            return reservation.id
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }))
        if (!created) {
            const result = { success: false as const, error: 'この時間帯は既に予約が入っています。' }
            await completeIdempotencyKey(currentUser.id, 'reservation.create', idempotencyKey!, result)
            trace.finish('failure')
            return result
        }
        await recordAuditLog({
            actor: currentUser,
            action: 'RESERVATION_CREATE',
            targetType: 'Reservation',
            targetId: created,
            targetLabel: `${formatTokyoDateTime(startTime)}～${formatTokyoDateTime(endTime)}`,
            summary: '機器予約を作成しました。',
            metadata: { equipmentId, userId },
        })
    } catch (error) {
        if (idempotencyClaimed) {
            try {
                await releaseIdempotencyKey(currentUser.id, 'reservation.create', idempotencyKey)
            } catch {
                // The original reservation error is the actionable failure; do not mask it.
            }
        }
        const errorCode = getReservationErrorCode(error)
        if (isTransactionConflict(error)) {
            trace.finish('failure', { errorCode })
            return { success: false, error: concurrentReservationError }
        }
        console.error(JSON.stringify({ type: 'lab_manager_reservation_failure', requestId: trace.requestId, operation: 'reservation.create', errorCode }))
        await recordAuditLog({
            actor: currentUser,
            action: 'RESERVATION_CREATE',
            targetType: 'Equipment',
            targetId: equipmentId,
            summary: '機器予約に失敗しました。',
            metadata: { result: 'failure', errorCode, requestId: trace.requestId },
        })
        trace.finish('failure', { errorCode })
        return { success: false, error: reservationFailedError }
    }

    revalidatePath('/reservations')
    revalidatePath('/')
    const result = { success: true as const }
    await completeIdempotencyKey(currentUser.id, 'reservation.create', idempotencyKey!, result)
    trace.finish()
    return result
}

export async function logReagentUsage(userId: string, reagentId: string, quantity: number) {
    const currentUser = await requireUser()
    if (currentUser.id !== userId) throw new Error('他のユーザーの利用記録は作成できません。')
    if (currentUser.enrollmentStatus !== 'ACTIVE') throw new Error('現在の在籍状態では有料サービスを利用できません。')
    const reagent = await prisma.reagent.findUnique({
        where: { id: reagentId },
    })

    if (!reagent) throw new Error('Reagent not found')

    const totalCost = reagent.unitPrice * quantity

    const usageLog = await prisma.usageLog.create({
        data: {
            userId,
            reagentId,
            quantity,
            totalCost,
        },
    })

    // Update stock if tracked
    if (reagent.stock !== null) {
        await prisma.reagent.update({
            where: { id: reagentId },
            data: { stock: reagent.stock - quantity },
        })
    }

    await recordAuditLog({
        actor: currentUser,
        action: 'USAGE_LOG_CREATE',
        targetType: 'UsageLog',
        targetId: usageLog.id,
        targetLabel: reagent.name,
        summary: '有料サービスの利用を記録しました。',
        metadata: { reagentId, quantity, totalCost },
    })

    revalidatePath('/reagents')
    revalidatePath('/')
}

export async function getUsers() {
    await requireAdmin()
    return prisma.user.findMany({
        select: {
            id: true,
            name: true,
            email: true,
            employeeId: true,
            role: true,
            department: true,
            laboratory: true,
            extension: true,
            createdAt: true,
        },
    })
}

export async function updateReservation(
    id: string,
    equipmentId: string,
    userId: string,
    startTime: Date,
    endTime: Date,
    phoneNumber?: string,
    idempotencyKey?: string,
): Promise<ReservationActionResult> {
    const trace = performanceTrace('reservation.update')
    const currentUser = await requireUser()
    const existingReservation = await prisma.reservation.findUnique({
        where: { id },
        select: { userId: true, status: true },
    })
    if (!existingReservation || (existingReservation.userId !== currentUser.id && currentUser.role !== 'ADMIN')) {
        throw new Error('この予約を変更する権限がありません。')
    }
    if (currentUser.role !== 'ADMIN' && userId !== currentUser.id) {
        throw new Error('予約者を変更する権限がありません。')
    }
    if (existingReservation.status !== 'active') return { success: false, error: 'この予約は変更できない状態です。' }
    const equipment = await prisma.equipment.findUnique({ where: { id: equipmentId }, select: { name: true } })
    if (!equipment) return { success: false, error: '指定された機器が見つかりません。' }
    const validationError = validateReservationWindow(equipment.name, startTime, endTime)
    if (validationError) return { success: false, error: validationError }
    const claim = await claimIdempotencyKey(currentUser.id, 'reservation.update', idempotencyKey)
    if (claim.state === 'duplicate') return (claim.result as ReservationActionResult | null) ?? { success: false, error: '処理中です。完了するまでお待ちください。' }
    try {
        const updated = await prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
            const overlap = await transaction.reservation.findFirst({
                where: {
                    id: { not: id },
                    equipmentId,
                    status: reservationStatusFilter,
                    startTime: { lt: endTime },
                    endTime: { gt: startTime },
                },
                select: { id: true },
            })

            if (overlap) return null

            const reservation = await transaction.reservation.update({
                where: { id },
                data: { equipmentId, userId, startTime, endTime, ...(phoneNumber ? { phoneNumber } : {}) },
            })
            return reservation.id
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
        if (!updated) {
            const result = { success: false as const, error: 'この時間帯は既に予約が入っています。' }
            await completeIdempotencyKey(currentUser.id, 'reservation.update', idempotencyKey!, result)
            trace.finish('failure')
            return result
        }
        await recordAuditLog({
            actor: currentUser,
            action: 'RESERVATION_UPDATE',
            targetType: 'Reservation',
            targetId: updated,
            targetLabel: `${formatTokyoDateTime(startTime)}～${formatTokyoDateTime(endTime)}`,
            summary: '機器予約を更新しました。',
            metadata: { equipmentId, userId },
        })
    } catch (error) {
        await releaseIdempotencyKey(currentUser.id, 'reservation.update', idempotencyKey)
        if (isTransactionConflict(error)) { trace.finish('failure'); return { success: false, error: concurrentReservationError } }
        console.error('Failed to update reservation', error)
        trace.finish('failure')
        return { success: false, error: reservationFailedError }
    }

    revalidatePath('/reservations')
    revalidatePath('/')
    revalidatePath('/admin')
    const result = { success: true as const }
    await completeIdempotencyKey(currentUser.id, 'reservation.update', idempotencyKey!, result)
    trace.finish()
    return result
}

export async function deleteReservation(id: string, idempotencyKey?: string) {
    const currentUser = await requireUser()
    const claim = await claimIdempotencyKey(currentUser.id, 'reservation.delete', idempotencyKey)
    if (claim.state === 'duplicate') return
    const reservation = await prisma.reservation.findUnique({
        where: { id },
        select: { userId: true, equipment: { select: { name: true } }, startTime: true, endTime: true },
    })
    if (!reservation || (reservation.userId !== currentUser.id && currentUser.role !== 'ADMIN')) {
        throw new Error('この予約を削除する権限がありません。')
    }
    await prisma.reservation.delete({
        where: { id },
    })

    await recordAuditLog({
        actor: currentUser,
        action: 'RESERVATION_DELETE',
        targetType: 'Reservation',
        targetId: id,
        targetLabel: reservation.equipment.name,
        summary: '機器予約を削除しました。',
        metadata: { startTime: reservation.startTime.toISOString(), endTime: reservation.endTime.toISOString() },
    })

    revalidatePath('/reservations')
    revalidatePath('/')
    revalidatePath('/admin')
    await completeIdempotencyKey(currentUser.id, 'reservation.delete', idempotencyKey!, { success: true })
}

export async function getCurrentUser() {
    return getAuthenticatedUser()
}

export async function getCurrentUserSealImage() {
    const currentUser = await requireCenterDirector()
    const user = await prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { sealImage: true },
    })
    return user?.sealImage ?? null
}

export async function login(formData: FormData): Promise<LoginActionResult | never> {
    const trace = performanceTrace('auth.login')
    const email = String(formData.get('email') || '').trim()
    const password = String(formData.get('password') || '').trim()
    const rememberMe = formData.get('rememberMe') === 'on'

    if (!email || !password) {
        trace.finish('failure')
        throw new Error('メールアドレスとパスワードを入力してください。')
    }

    try {
        const throttleKeys = await getAuthThrottleKeys(email, 'LOGIN')
        const throttleStatus = await checkAuthThrottle(throttleKeys)
        if (throttleStatus.released) {
            await recordAuditLog({
                actor: authAuditActor,
                action: 'LOGIN_THROTTLE_UNLOCK',
                targetType: 'Authentication',
                summary: 'ログイン試行制限を解除しました。',
            })
        }
        if (throttleStatus.blocked) {
            trace.finish('failure')
            return { success: false, error: genericLoginError }
        }

        const user = await prisma.user.findUnique({
            where: { email },
            select: credentialUserSelect,
        })

        if (!user || !(await verifyPassword(password, user.password))) {
            const locked = await registerLoginFailure(throttleKeys)
            await recordAuditLog({
                actor: authAuditActor,
                action: 'LOGIN_FAILURE',
                targetType: 'Authentication',
                summary: 'ログインに失敗しました。',
            })
            if (locked) {
                await recordAuditLog({
                    actor: authAuditActor,
                    action: 'LOGIN_THROTTLE_LOCK',
                    targetType: 'Authentication',
                    summary: 'ログイン試行制限により一時ロックしました。',
                })
            }
            trace.finish('failure')
            return { success: false, error: genericLoginError }
        }

        const guestUsable = user.registrationType !== 'GUEST'
            || (user.guestApproved && (!user.guestValidUntil || user.guestValidUntil.getTime() >= Date.now()))
        if (user.enrollmentStatus !== 'ACTIVE' || !guestUsable) {
            await recordAuditLog({
                actor: authAuditActor,
                action: 'LOGIN_RESTRICTED',
                targetType: 'Authentication',
                summary: '在籍状態、承認状態、または利用期限によりログインを拒否しました。',
                metadata: { result: 'failure' },
            })
            trace.finish('failure')
            return { success: false, error: genericLoginError }
        }

        await setSessionCookie(user.id, rememberMe, user.updatedAt.getTime())
        const wasLimited = await resetLoginFailures(throttleKeys)
        if (wasLimited) {
            await recordAuditLog({
                actor: authAuditActor,
                action: 'LOGIN_THROTTLE_UNLOCK',
                targetType: 'Authentication',
                summary: 'ログイン成功により試行制限を解除しました。',
            })
        }
    } catch {
        console.error('ログイン処理に失敗しました。')
        trace.finish('failure')
        return { success: false, error: 'ログイン処理中にエラーが発生しました。時間をおいて、もう一度お試しください。' }
    }

    trace.finish()
    return { success: true }
}

export async function logout() {
    await clearSessionCookie()
    redirect('/login')
}

export async function register(formData: FormData): Promise<RegisterActionResult> {
    const trace = performanceTrace('user.register')
    const lastName = String(formData.get('lastName') || '').trim()
    const firstName = String(formData.get('firstName') || '').trim()
    const lastNameKana = String(formData.get('lastNameKana') || '').trim()
    const firstNameKana = String(formData.get('firstNameKana') || '').trim()
    const employeeId = String(formData.get('employeeId') || '').trim()
    const registrationType = String(formData.get('registrationType') || '').trim()
    const affiliationType = String(formData.get('affiliationType') || '').trim()
    const mailingList = registrationType === 'UNIVERSITY' && formData.get('mailingList') === 'true'
    const email = normalizeEmail(formData.get('email'))
    const department = String(formData.get('department') || '').trim()
    const laboratory = String(formData.get('laboratory') || '').trim()
    const extension = String(formData.get('extension') || '').trim()
    const guestInstitution = String(formData.get('guestInstitution') || '').trim()
    const guestPurpose = String(formData.get('guestPurpose') || '').trim()
    const guestHostName = String(formData.get('guestHostName') || '').trim()
    const guestValidUntilInput = String(formData.get('guestValidUntil') || '').trim()

    if (!['UNIVERSITY', 'GUEST'].includes(registrationType)) {
        return { success: false, error: '登録区分を選択してください。' }
    }
    if (!lastName || !firstName || !lastNameKana || !firstNameKana || (registrationType === 'UNIVERSITY' && !employeeId) || !affiliationType || !email || !department || !laboratory) {
        return { success: false, error: '必須項目を入力してください。' }
    }
    if (registrationType === 'UNIVERSITY' && !isKitasatoEmail(email)) {
        return { success: false, error: KITASATO_EMAIL_ERROR }
    }
    if (registrationType === 'GUEST' && isKitasatoEmail(email)) {
        return { success: false, error: '北里大学所属を選択して、KID\'sアカウントのメールアドレスを入力してください。' }
    }
    if (registrationType === 'GUEST' && (!guestInstitution || !guestPurpose || !guestHostName || !guestValidUntilInput)) {
        return { success: false, error: '学外ゲストの所属機関、利用目的、受入担当者、利用期限を入力してください。' }
    }
    const guestValidUntil = registrationType === 'GUEST' ? new Date(`${guestValidUntilInput}T23:59:59.999+09:00`) : null
    if (registrationType === 'GUEST' && (!guestValidUntil || Number.isNaN(guestValidUntil.getTime()) || guestValidUntil.getTime() < Date.now())) {
        return { success: false, error: '利用期限は今日以降の日付を入力してください。' }
    }
    if (!['FACULTY_STAFF', 'GRADUATE_STUDENT', 'UNDERGRADUATE_STUDENT'].includes(affiliationType)) {
        return { success: false, error: '所属区分を選択してください。' }
    }

    const name = `${lastName} ${firstName}`
    const nameKana = `${lastNameKana} ${firstNameKana}`

    const existingUser = await trace.measure('prismaQuery', () => prisma.user.findUnique({
        where: { email },
        select: {
            id: true,
            role: true,
            enrollmentStatus: true,
            resetArchive: { select: { id: true, mailingList: true, microsoftDirectoryUserId: true, microsoftGroupSyncStatus: true, microsoftGroupSyncAt: true } },
        },
    }))

    const existingArchive = existingUser?.resetArchive ?? await prisma.userResetArchive.findFirst({
        where: { email },
        orderBy: { resetAt: 'desc' },
        select: { id: true, mailingList: true, microsoftDirectoryUserId: true, microsoftGroupSyncStatus: true, microsoftGroupSyncAt: true },
    })

    const isResetUserReRegistration = existingUser?.role === 'USER'
        && existingUser.enrollmentStatus !== 'ACTIVE'
        && existingArchive !== null
    const isDetachedUserReRegistration = !existingUser && existingArchive !== null
    const isReRegistration = isResetUserReRegistration || isDetachedUserReRegistration

    if (existingUser && !isResetUserReRegistration) {
        return { success: false, error: 'このメールアドレスはLab Managerに利用者登録済みです。ログイン画面からお試しください。' }
    }

    // Preview uses its isolated database, so allow test registrations without
    // requiring access to the university directory. Production keeps the
    // Microsoft directory verification path unchanged.
    const allowPreviewTestRegistration = process.env.VERCEL_ENV === 'preview'
    const directoryUser = registrationType === 'UNIVERSITY' && !allowPreviewTestRegistration
        ? await trace.measure('externalApi', () => verifyMicrosoftDirectoryUser(email))
        : null
    if (registrationType === 'UNIVERSITY' && directoryUser && !directoryUser.ok) {
        await recordAuditLog({
            actor: authAuditActor,
            action: 'USER_REGISTER_DIRECTORY_VERIFICATION_FAILURE',
            targetType: 'Authentication',
            summary: '新規利用者登録時のMicrosoft Entraユーザー確認に失敗しました。',
            metadata: { result: 'failure', errorCode: directoryUser.errorCode },
        })
        return {
            success: false,
            error: directoryUser.errorCode === 'DIRECTORY_USER_NOT_FOUND'
                ? '北里大学のKID\'sアカウントを確認できませんでした。学内メールアドレスを確認してください。'
                : '大学アカウントの確認に失敗しました。時間をおいて、もう一度お試しください。',
        }
    }

    // A reset user keeps the Lab Manager-side Microsoft 365 linkage. Reuse it
    // without asking Graph to remove or overwrite group membership.
    const effectiveMailingList = isReRegistration ? existingArchive!.mailingList : mailingList
    let mailingListAlreadyRegistered = isReRegistration && effectiveMailingList
    if (effectiveMailingList && !isReRegistration) {
        try {
            mailingListAlreadyRegistered = await trace.measure('externalApi', () => getMicrosoftGroupMembershipStatus(email)) === 'member'
        } catch {
            // Graph確認に失敗しても、Lab Manager側の利用者登録は継続する。
        }
    }

    const generatedPassword = generateTemporaryPassword()
    const passwordHash = await hashPassword(generatedPassword)
    let user: { id: string }
    try {
        user = await trace.measure('prismaQuery', () => isResetUserReRegistration
            ? prisma.user.update({
                where: { id: existingUser.id },
                data: {
                    name,
                    nameKana,
                    employeeId,
                    affiliationType,
                    registrationType,
                    guestInstitution: registrationType === 'GUEST' ? guestInstitution : null,
                    guestPurpose: registrationType === 'GUEST' ? guestPurpose : null,
                    guestHostName: registrationType === 'GUEST' ? guestHostName : null,
                    guestValidUntil,
                    guestApproved: registrationType === 'UNIVERSITY',
                    mailingList: effectiveMailingList,
                    email,
                    password: passwordHash,
                    passwordResetTokenHash: null,
                    passwordResetTokenExpiresAt: null,
                    enrollmentStatus: 'ACTIVE',
                    department,
                    laboratory,
                    extension,
                },
                select: { id: true },
            })
            : prisma.user.create({
            data: {
                name,
                nameKana,
                employeeId,
                affiliationType,
                registrationType,
                guestInstitution: registrationType === 'GUEST' ? guestInstitution : null,
                guestPurpose: registrationType === 'GUEST' ? guestPurpose : null,
                guestHostName: registrationType === 'GUEST' ? guestHostName : null,
                guestValidUntil,
                guestApproved: registrationType === 'UNIVERSITY',
                mailingList: effectiveMailingList,
                email,
                password: passwordHash,
                department,
                laboratory,
                extension,
                    ...(isDetachedUserReRegistration ? {
                        microsoftDirectoryUserId: existingArchive!.microsoftDirectoryUserId,
                        microsoftGroupSyncStatus: existingArchive!.microsoftGroupSyncStatus,
                        microsoftGroupSyncAt: existingArchive!.microsoftGroupSyncAt,
                    } : {}),
            },
            select: { id: true },
        }))
    } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            return { success: false, error: 'このメールアドレスはLab Managerに利用者登録済みです。ログイン画面からお試しください。' }
        }
        throw error
    }

    if (isReRegistration) {
        await prisma.userResetArchive.update({
            where: { id: existingArchive!.id },
            data: { userId: user.id, restoredAt: new Date(), restoredById: null },
        })
    }

    await recordAuditLog({
        actor: authAuditActor,
        action: isReRegistration ? 'USER_REREGISTER' : (registrationType === 'GUEST' ? 'GUEST_REGISTER' : 'USER_REGISTER'),
        targetType: 'User',
        targetId: user.id,
        summary: '新規利用者を登録しました。',
        metadata: { registrationType, affiliationType, mailingList: effectiveMailingList, ...(isReRegistration ? { reusedResetMailingList: true } : {}), ...(allowPreviewTestRegistration ? { previewDirectoryVerificationSkipped: true } : {}), ...(registrationType === 'GUEST' ? { guestApproved: false } : {}) },
    })

    // 通知の作成失敗で、利用者登録そのものをロールバックしない。
    // 通知テーブルのマイグレーション未反映や一時的なDB障害があっても、
    // 登録済み利用者がログインできなくなることを防ぐ。
    try {
        let notification: { id: string }
        try {
            notification = await prisma.adminNotification.upsert({
                where: { dedupeKey: `NEW_USER_REGISTRATION:${user.id}` },
                create: {
                    type: registrationType === 'GUEST' ? 'GUEST_REGISTRATION' : 'NEW_USER_REGISTRATION',
                    targetUserId: user.id,
                    name,
                    department,
                    laboratory,
                    employeeId,
                    dedupeKey: `NEW_USER_REGISTRATION:${user.id}`,
                },
                update: {},
                select: { id: true },
            })
        } catch (error) {
            // Preview DBへdedupeKeyマイグレーションが未適用でも通知を止めない。
            if (!(error && typeof error === 'object' && 'code' in error && error.code === 'P2022')) throw error
            const existing = await prisma.adminNotification.findFirst({
                where: { type: 'NEW_USER_REGISTRATION', targetUserId: user.id },
                select: { id: true },
            })
            notification = existing ?? await prisma.adminNotification.create({
                data: { type: registrationType === 'GUEST' ? 'GUEST_REGISTRATION' : 'NEW_USER_REGISTRATION', targetUserId: user.id, name, department, laboratory, employeeId },
                select: { id: true },
            })
        }
        await recordAuditLog({
            action: 'ADMIN_NOTIFICATION_CREATE',
            targetType: 'AdminNotification',
            targetId: notification.id,
            summary: '新規利用者登録の管理者通知を作成しました。',
        })
    } catch {
        await recordAuditLog({
            action: 'ADMIN_NOTIFICATION_CREATE_FAILURE',
            targetType: 'AdminNotification',
            targetId: user.id,
            summary: '新規利用者登録時の管理者通知作成に失敗しました。',
        })
        console.error('新規利用者登録通知の作成に失敗しました。登録処理は完了しています。')
    }

    if (registrationType === 'UNIVERSITY' && effectiveMailingList && !isResetUserReRegistration) {
        try {
            await syncUserMicrosoftGroupMembership({ userId: user.id, name, email, enabled: true })
        } catch {
            await recordAuditLog({
                action: 'MICROSOFT_GROUP_MEMBER_ADD',
                targetType: 'User',
                targetId: user.id,
                targetLabel: name,
                summary: 'Microsoft 365グループ同期の記録に失敗しました。登録処理は完了しています。',
                metadata: { result: 'failure', errorCode: 'SYNC_RECORD_FAILED' },
            })
        }
    }

    if (registrationType === 'GUEST') {
        trace.finish()
        return { success: true, generatedPassword, pendingApproval: true, notice: '登録を受け付けました。管理者の承認後にログインできます。' }
    }

    await setSessionCookie(user.id)
    trace.finish()
    return {
        success: true,
        generatedPassword,
        ...(mailingListAlreadyRegistered
            ? { notice: 'このメールアドレスはMicrosoft 365メーリングリストに登録済みです。Lab Managerの利用者登録は完了しました。' }
            : {}),
    }
}

const passwordResetIdentityErrorMessage = '職員番号またはメールアドレスが正しくありません。'
const invalidPasswordResetCodeMessage = 'リセットコードが無効、または有効期限が切れています。'
const PASSWORD_RESET_CODE_MAX_ATTEMPTS = 5

export async function requestPasswordReset(formData: FormData) {
    const employeeId = String(formData.get('employeeId') || '').trim()
    const email = normalizeEmail(String(formData.get('email') || ''))
    if (!employeeId || !email) return { success: false as const, error: passwordResetIdentityErrorMessage }

    try {
        const throttle = await registerPasswordResetRequest(await getAuthThrottleKeys(`${employeeId}:${email}`, 'PASSWORD_RESET'))
        if (!throttle.allowed) return { success: false as const, error: '試行回数が上限に達しました。15分ほど待ってから、もう一度お試しください。' }

        const user = await prisma.user.findFirst({ where: { employeeId, email }, select: { id: true } })
        if (!user) {
            await recordAuditLog({ actor: authAuditActor, action: 'RESET_FAILED', targetType: 'Authentication', summary: '本人確認に失敗しました。' })
            return { success: false as const, error: passwordResetIdentityErrorMessage }
        }

        const generatedPassword = generateTemporaryPassword()
        const passwordHash = await hashPassword(generatedPassword)
        await prisma.$transaction([
            prisma.user.update({
                where: { id: user.id },
                data: { password: passwordHash, passwordResetTokenHash: null, passwordResetTokenExpiresAt: null },
            }),
            prisma.passwordResetRequest.updateMany({
                where: { userId: user.id, usedAt: null, invalidatedAt: null },
                data: { invalidatedAt: new Date() },
            }),
        ])
        await recordAuditLog({ actor: authAuditActor, action: 'RESET_COMPLETED', targetType: 'User', targetId: user.id, summary: '本人確認後にパスワードを再発行しました。' })
        return { success: true as const, generatedPassword }
    } catch (error) {
        console.error('パスワード再設定依頼の処理に失敗しました。', error)
        return { success: false as const, error: 'パスワード再発行中にエラーが発生しました。時間をおいて、もう一度お試しください。' }
    }
}

// 既存画面からの呼び出し名を維持する互換ラッパー。メールは送信しない。
export async function remindPassword(formData: FormData) {
    return requestPasswordReset(formData)
}

export async function getPasswordResetRequests() {
    await requireAdmin()
    try {
        return await prisma.passwordResetRequest.findMany({
            where: { usedAt: null, invalidatedAt: null },
            select: {
                id: true,
                createdAt: true,
                issuedAt: true,
                codeExpiresAt: true,
                attempts: true,
                user: { select: { id: true, name: true, department: true, laboratory: true, employeeId: true } },
            },
            orderBy: { createdAt: 'asc' },
            take: 50,
        })
    } catch (error) {
        // マイグレーション適用前の環境でも、既存の管理画面を停止させない。
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2021') return []
        throw error
    }
}

export async function issuePasswordResetCode(requestId: string) {
    const admin = await requireAdmin()
    const resetCode = createAdminPasswordResetCode()
    const request = await prisma.passwordResetRequest.findFirst({
        where: { id: requestId, usedAt: null, invalidatedAt: null },
        select: { id: true, userId: true },
    })
    if (!request) throw new Error('再設定依頼が見つからないか、すでに処理されています。')

    await prisma.$transaction([
        prisma.passwordResetRequest.updateMany({ where: { userId: request.userId, id: { not: request.id }, usedAt: null, invalidatedAt: null }, data: { invalidatedAt: new Date() } }),
        prisma.passwordResetRequest.update({ where: { id: request.id }, data: { codeHash: resetCode.codeHash, codeExpiresAt: resetCode.expiresAt, issuedAt: new Date(), attempts: 0 } }),
    ])
    await recordAuditLog({ actor: admin, action: 'RESET_CODE_ISSUED', targetType: 'User', targetId: request.userId, summary: 'パスワード再設定コードを発行しました。' })
    return { code: resetCode.code, expiresAt: resetCode.expiresAt.toISOString() }
}

export async function resetPasswordWithCode(code: string) {
    if (!code.trim()) {
        await recordAuditLog({ actor: authAuditActor, action: 'RESET_FAILED', targetType: 'Authentication', summary: 'パスワード再設定に失敗しました。' })
        throw new Error(invalidPasswordResetCodeMessage)
    }

    const now = new Date()
    const attemptThrottle = await registerPasswordResetCodeAttempt(await getAuthThrottleKeys('RESET_CODE', 'PASSWORD_RESET'), now)
    if (!attemptThrottle.allowed) {
        await recordAuditLog({ actor: authAuditActor, action: 'RESET_FAILED', targetType: 'Authentication', summary: 'パスワード再設定の試行回数制限に達しました。' })
        throw new Error(invalidPasswordResetCodeMessage)
    }
    const codeHash = hashPasswordResetToken(code.trim())
    const generatedPassword = generateTemporaryPassword()
    const passwordHash = await hashPassword(generatedPassword)
    try {
        const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            const request = await tx.passwordResetRequest.findFirst({ where: { codeHash, usedAt: null, invalidatedAt: null }, select: { id: true, userId: true, codeExpiresAt: true, attempts: true } })
            if (!request) throw new Error(invalidPasswordResetCodeMessage)
            if (!request.codeExpiresAt || request.codeExpiresAt <= now) {
                await tx.passwordResetRequest.update({ where: { id: request.id }, data: { invalidatedAt: now } })
                throw new Error('RESET_EXPIRED')
            }
            if (request.attempts >= PASSWORD_RESET_CODE_MAX_ATTEMPTS) {
                await tx.passwordResetRequest.update({ where: { id: request.id }, data: { invalidatedAt: now } })
                throw new Error(invalidPasswordResetCodeMessage)
            }
            await tx.passwordResetRequest.update({ where: { id: request.id }, data: { usedAt: now } })
            const user = await tx.user.update({ where: { id: request.userId }, data: { password: passwordHash, passwordResetTokenHash: null, passwordResetTokenExpiresAt: null }, select: { id: true } })
            return user
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })

        await recordAuditLog({ actor: authAuditActor, action: 'RESET_COMPLETED', targetType: 'User', targetId: result.id, summary: 'パスワードを変更しました。' })
        return { generatedPassword }
    } catch (error) {
        const expired = error instanceof Error && error.message === 'RESET_EXPIRED'
        await recordAuditLog({ actor: authAuditActor, action: expired ? 'RESET_EXPIRED' : 'RESET_FAILED', targetType: 'Authentication', summary: expired ? '期限切れのリセットコードを使用しました。' : 'パスワード再設定に失敗しました。' })
        throw new Error(invalidPasswordResetCodeMessage)
    }
}

export async function deleteUser(userId: string) {
    const currentUser = await requireAdmin()

    // Prevent self-deletion
    if (currentUser.id === userId) {
        throw new Error('自分自身を削除することはできません。')
    }

    const targetUser = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, role: true, email: true, enrollmentStatus: true, laboratory: true, extension: true, department: true } })
    if (!targetUser) throw new Error('ユーザーが見つかりません。')
    if (targetUser.role === 'USER') {
        await prisma.$transaction(async (tx) => {
            await tx.reservation.updateMany({ where: { userId }, data: { userNameSnapshot: targetUser.name, userLaboratorySnapshot: targetUser.laboratory, userExtensionSnapshot: targetUser.extension, userId: null } })
            await tx.usageLog.updateMany({ where: { userId }, data: { userNameSnapshot: targetUser.name, userId: null } })
            await tx.invoice.updateMany({ where: { userId }, data: { userNameSnapshot: targetUser.name, userDepartmentSnapshot: targetUser.department, userLaboratorySnapshot: targetUser.laboratory, userId: null } })
            await tx.invoice.updateMany({ where: { sealedBy: userId }, data: { sealedBy: null } })
            await tx.userAffiliationChange.updateMany({ where: { userId }, data: { userId: null } })
            await tx.adminNotification.updateMany({ where: { targetUserId: userId }, data: { targetUserId: null } })
            await tx.userResetArchive.updateMany({ where: { userId }, data: { userId: null } })
            await tx.passwordResetRequest.deleteMany({ where: { userId } })
            await tx.user.delete({ where: { id: userId } })
            await tx.auditLog.create({ data: { actorId: currentUser.id, actorName: currentUser.name, actorRole: currentUser.role, action: 'USER_DETACH_DELETE', targetType: 'User', targetId: userId, targetLabel: targetUser.name, summary: '一般利用者を物理削除し、履歴を切り離しました。Microsoft 365は変更していません。', metadata: { previewOnly: process.env.VERCEL_ENV !== 'production', microsoft365Changed: false } } })
        }, { timeout: 30000 })
        revalidatePath('/admin/users')
        return
    }

    await recordAuditLog({
        actor: currentUser,
        action: 'ADMIN_USER_DELETE_START',
        targetType: 'User',
        targetId: userId,
        targetLabel: targetUser.name,
        summary: '管理者によるユーザー削除を開始しました。',
    })

    try {
        await syncUserMicrosoftGroupMembership({
            userId,
            name: targetUser.name,
            email: targetUser.email,
            enabled: false,
            actor: currentUser,
            preserveFailureNotification: true,
            context: 'USER_DELETE',
        })
    } catch {
        await recordAuditLog({
            actor: currentUser,
            action: 'MICROSOFT_GROUP_MEMBER_REMOVE_FAILURE',
            targetType: 'User',
            targetId: userId,
            targetLabel: targetUser.name,
            summary: 'ユーザー削除前のMicrosoft 365グループ同期記録に失敗しました。',
            metadata: { result: 'failure', errorCode: 'SYNC_RECORD_FAILED' },
        })
        await recordAuditLog({
            actor: currentUser,
            action: 'MICROSOFT_GROUP_SYNC_RETRY_PENDING',
            targetType: 'User',
            targetId: userId,
            targetLabel: targetUser.name,
            summary: 'Microsoft 365グループからの削除を再試行待ちにしました。',
            metadata: { result: 'pending', errorCode: 'SYNC_RECORD_FAILED' },
        })
    }

    await prisma.user.delete({
        where: { id: userId },
    })

    await recordAuditLog({
        actor: currentUser,
        action: 'USER_DELETE',
        targetType: 'User',
        targetId: userId,
        targetLabel: targetUser.name,
        summary: 'ユーザーを削除しました。',
        metadata: { role: targetUser.role },
    })

    revalidatePath('/admin/users')
}

export async function withdrawCurrentUser() {
    const currentUser = await requireUser()
    if (currentUser.role !== 'USER') {
        throw new Error('一般利用者のみ退会できます。')
    }

    const targetUser = await prisma.user.findUnique({
        where: { id: currentUser.id },
        select: {
            id: true,
            name: true,
            role: true,
            email: true,
            employeeId: true,
            laboratory: true,
            extension: true,
            department: true,
        },
    })
    if (!targetUser || targetUser.role !== 'USER') {
        throw new Error('退会対象の一般利用者アカウントが見つかりません。')
    }

    try {
        await syncUserMicrosoftGroupMembership({
            userId: targetUser.id,
            name: targetUser.name,
            email: targetUser.email,
            employeeId: targetUser.employeeId,
            enabled: false,
            actor: currentUser,
            preserveFailureNotification: true,
            context: 'USER_DELETE',
        })
    } catch {
        await recordAuditLog({
            actor: currentUser,
            action: 'MICROSOFT_GROUP_SYNC_RETRY_PENDING',
            targetType: 'User',
            targetId: targetUser.id,
            summary: '退会に伴うMicrosoft 365メーリングリストからの削除を再試行待ちにしました。',
            result: 'pending',
            errorCode: 'SYNC_RECORD_FAILED',
        })
    }

    await prisma.$transaction(async (tx) => {
        await tx.reservation.updateMany({ where: { userId: targetUser.id }, data: { userNameSnapshot: targetUser.name, userLaboratorySnapshot: targetUser.laboratory, userExtensionSnapshot: targetUser.extension, userId: null } })
        await tx.usageLog.updateMany({ where: { userId: targetUser.id }, data: { userNameSnapshot: targetUser.name, userId: null } })
        await tx.invoice.updateMany({ where: { userId: targetUser.id }, data: { userNameSnapshot: targetUser.name, userDepartmentSnapshot: targetUser.department, userLaboratorySnapshot: targetUser.laboratory, userId: null } })
        await tx.invoice.updateMany({ where: { sealedBy: targetUser.id }, data: { sealedBy: null } })
        await tx.userAffiliationChange.updateMany({ where: { userId: targetUser.id }, data: { userId: null } })
        await tx.adminNotification.updateMany({ where: { targetUserId: targetUser.id }, data: { targetUserId: null } })
        await tx.userResetArchive.updateMany({ where: { userId: targetUser.id }, data: { userId: null } })
        await tx.passwordResetRequest.deleteMany({ where: { userId: targetUser.id } })
        await tx.adminNotification.create({
            data: {
                type: 'USER_WITHDRAWAL',
                targetUserId: null,
                name: targetUser.name,
                department: targetUser.department,
                laboratory: targetUser.laboratory,
                employeeId: targetUser.employeeId,
            },
        })
        await tx.auditLog.create({
            data: {
                actorId: targetUser.id,
                actorName: targetUser.name,
                actorRole: targetUser.role,
                action: 'USER_SELF_WITHDRAWAL',
                targetType: 'User',
                targetId: targetUser.id,
                summary: '利用者本人が退会し、アカウントを削除しました。',
                metadata: { microsoft365RemovalRequested: true },
            },
        })
        await tx.user.delete({ where: { id: targetUser.id } })
    }, { timeout: 30000 })

    await clearSessionCookie()
    revalidatePath('/')
    revalidatePath('/mypage')
    return { success: true }
}

export async function updateProfile(
    userId: string,
    data: {
        department?: string
        laboratory?: string
        extension?: string
        mailingList?: boolean
    }
) {
    const currentUser = await requireUser()

    if (currentUser.id !== userId) {
        throw new Error('他のユーザーのプロフィールは変更できません。')
    }

    // Prepare update data
    const updateData: any = {}
    if (data.department !== undefined) updateData.department = data.department
    if (data.laboratory !== undefined) updateData.laboratory = data.laboratory
    if (data.extension !== undefined) updateData.extension = data.extension
    if (data.mailingList !== undefined) {
        if (typeof data.mailingList !== 'boolean') {
            throw new Error('メーリングリスト設定が不正です。')
        }
        updateData.mailingList = data.mailingList
    }

    const previousProfile = await prisma.user.findUnique({
        where: { id: userId },
        select: { mailingList: true },
    })
    if (!previousProfile) {
        throw new Error('ユーザーが見つかりません。')
    }

    await prisma.user.update({
        where: { id: userId },
        data: updateData,
    })

    const mailingListChanged = data.mailingList !== undefined && previousProfile.mailingList !== data.mailingList
    await recordAuditLog({
        actor: currentUser,
        action: 'PROFILE_UPDATE',
        targetType: 'User',
        targetId: userId,
        targetLabel: currentUser.name,
        summary: 'プロフィール情報を更新しました。',
        ...(mailingListChanged
            ? { metadata: { mailingList: { previous: previousProfile.mailingList, next: data.mailingList } } }
            : {}),
    })

    if (mailingListChanged) {
        try {
            await syncUserMicrosoftGroupMembership({
                userId,
                name: currentUser.name,
                email: currentUser.email,
                enabled: data.mailingList === true,
                actor: currentUser,
            })
        } catch {
            await recordAuditLog({
                actor: currentUser,
                action: data.mailingList === true ? 'MICROSOFT_GROUP_MEMBER_ADD' : 'MICROSOFT_GROUP_MEMBER_REMOVE',
                targetType: 'User',
                targetId: userId,
                targetLabel: currentUser.name,
                summary: 'Microsoft 365グループ同期の記録に失敗しました。プロフィール更新は完了しています。',
                metadata: { result: 'failure', errorCode: 'SYNC_RECORD_FAILED' },
            })
        }
    }

    revalidatePath('/mypage')
}

export async function sealInvoice(invoiceId: string, requestId?: string, reissue = false) {
    const currentUser = await requireCenterDirector()

    const recordSealFailure = async (reason: string, message: string): Promise<never> => {
        await recordAuditLog({
            actor: currentUser,
            action: 'INVOICE_SEAL',
            targetType: 'Invoice',
            targetId: typeof invoiceId === 'string' && invoiceId.length <= 64 ? invoiceId : null,
            summary: '請求書の押印に失敗しました。',
            metadata: {
                invoiceId: typeof invoiceId === 'string' && invoiceId.length <= 64 ? invoiceId : null,
                ...(requestId ? { requestId } : {}),
                result: 'failure',
                reason,
            },
        })
        throw new Error(message)
    }

    if (typeof invoiceId !== 'string' || invoiceId.length === 0 || invoiceId.length > 64) {
        return recordSealFailure('INVALID_INVOICE_ID', '請求書IDが正しくありません。')
    }

    const director = await prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { sealImage: true },
    })
    if (!director?.sealImage) {
        return recordSealFailure('SEAL_IMAGE_NOT_REGISTERED', 'センター長の電子印が登録されていないため、押印できません。管理者に電子印の登録を依頼してください。')
    }

    const invoice = await prisma.invoice.findUnique({
        where: { id: invoiceId },
        select: {
            id: true,
            status: true,
            sealedAt: true,
            sealedBy: true,
            invoiceNumber: true,
            fiscalYear: true,
            quarter: true,
            totalAmount: true,
            issuedDate: true,
            annualRegistrationFee: true,
            annualRegistrationPeriodStart: true,
            annualRegistrationPeriodEnd: true,
            budgetDepartment: true,
            budgetCategory: true,
            budgetCode: true,
            userNameSnapshot: true,
            userDepartmentSnapshot: true,
            userLaboratorySnapshot: true,
            user: { select: { name: true, department: true, laboratory: true } },
            items: {
                select: { date: true, itemName: true, unitPrice: true, quantity: true, amount: true },
                orderBy: { date: 'asc' },
            },
        },
    })

    if (!invoice) {
        return recordSealFailure('INVOICE_NOT_FOUND', '請求書が見つかりません。')
    }

    if (invoice.status === 'rejected') {
        return recordSealFailure('INVOICE_REJECTED', '却下済みの請求書には押印できません。')
    }

    if (invoice.status !== 'issued') {
        return recordSealFailure('INVALID_INVOICE_STATUS', '発行済みの請求書以外には押印できません。')
    }

    if (!reissue && (invoice.sealedAt || invoice.sealedBy)) {
        return recordSealFailure('INVOICE_ALREADY_SEALED', 'この請求書はすでに押印済みです。')
    }

    const sealedAt = new Date()
    let canonicalPdf: Buffer
    try {
        canonicalPdf = await generateInvoicePdf({
            invoiceNumber: invoice.invoiceNumber,
            fiscalYear: invoice.fiscalYear,
            quarter: invoice.quarter,
            totalAmount: invoice.totalAmount,
            issuedDate: invoice.issuedDate,
            annualRegistrationFee: invoice.annualRegistrationFee,
            annualRegistrationPeriodStart: invoice.annualRegistrationPeriodStart,
            annualRegistrationPeriodEnd: invoice.annualRegistrationPeriodEnd,
            budgetDepartment: invoice.budgetDepartment,
            budgetCategory: invoice.budgetCategory,
            budgetCode: invoice.budgetCode,
            user: invoice.user ?? { name: invoice.userNameSnapshot ?? '削除済み利用者', department: invoice.userDepartmentSnapshot, laboratory: invoice.userLaboratorySnapshot },
            items: invoice.items,
            sealedAt,
            sealer: { name: currentUser.name, sealImage: director.sealImage },
        })
        validateGeneratedInvoicePdf(canonicalPdf)
    } catch (error) {
        const isTooLarge = error instanceof Error && error.message === 'PDF_TOO_LARGE'
        return recordSealFailure(
            isTooLarge ? 'PDF_TOO_LARGE' : 'PDF_GENERATION_FAILED',
            isTooLarge ? '生成されたPDFが10MBを超えています。' : '押印対象PDFを生成できませんでした。時間をおいて、もう一度お試しください。',
        )
    }

    const pdfSha256 = sha256Pdf(canonicalPdf)
    try {
        const result = await prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
            const updated = await transaction.invoice.updateMany({
                where: reissue
                    ? { id: invoiceId, sealedAt: { not: null }, sealedBy: { not: null } }
                    : { id: invoiceId, sealedAt: null, sealedBy: null },
                data: {
                    sealedBy: currentUser.id,
                    sealedAt,
                },
            })

            if (updated.count === 0) return 0

            await transaction.auditLog.create({
                data: {
                    actorId: currentUser.id,
                    actorName: currentUser.id,
                    actorRole: currentUser.role,
                    action: 'INVOICE_SEAL',
                    targetType: 'Invoice',
                    targetId: invoiceId,
                    summary: reissue ? '請求書に電子印を再押印しました。' : '請求書に電子印を押しました。',
                    metadata: {
                        invoiceId,
                        ...(requestId ? { requestId } : {}),
                        sealedAt: sealedAt.toISOString(),
                        executedAt: new Date().toISOString(),
                        fileSize: canonicalPdf.length,
                        pdfSha256,
                        operation: reissue ? 'RESEAL' : 'SEAL',
                        result: 'success',
                    },
                    result: 'success',
                },
            })

            return updated.count
        })

        if (result === 0) {
            return recordSealFailure('INVOICE_ALREADY_SEALED', 'この請求書はすでに押印済みです。')
        }
    } catch {
        console.error('請求書の押印処理に失敗しました。')
        return recordSealFailure('TRANSACTION_FAILED', '押印処理に失敗しました。時間をおいて、もう一度お試しください。')
    }

    revalidatePath(`/invoices/${invoiceId}`)
    revalidatePath('/invoices')
}

export async function sealInvoices(invoiceIds: string[], requestId?: string) {
    await requireCenterDirector()

    const uniqueInvoiceIds = [...new Set(invoiceIds.filter((invoiceId): invoiceId is string => typeof invoiceId === 'string'))]
    if (uniqueInvoiceIds.length === 0) throw new Error('押印する請求書を選択してください。')
    if (uniqueInvoiceIds.length > 100) throw new Error('一度に押印できる請求書は100件までです。')

    const results: Array<{ invoiceId: string; success: boolean; message?: string }> = []
    for (const invoiceId of uniqueInvoiceIds) {
        try {
            await sealInvoice(invoiceId, requestId)
            results.push({ invoiceId, success: true })
        } catch (error) {
            results.push({
                invoiceId,
                success: false,
                message: error instanceof Error ? error.message : '押印に失敗しました。',
            })
        }
    }

    revalidatePath('/admin/invoices')
    return { results }
}

export async function updateUserRole(userId: string, role: string) {
    const currentUser = await requireAdmin()

    if (!['USER', 'ADMIN', 'CENTER_DIRECTOR'].includes(role)) {
        throw new Error('無効な権限です。')
    }

    // Prevent self-demotion from ADMIN (optional, but good practice)
    if (currentUser.id === userId && role !== 'ADMIN') {
        throw new Error('自分自身の管理者権限を外すことはできません。')
    }

    const targetUser = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, role: true } })
    if (!targetUser) throw new Error('ユーザーが見つかりません。')
    if (targetUser.role === role) return
    await prisma.user.update({
        where: { id: userId },
        data: { role },
    })

    await recordAuditLog({
        actor: currentUser,
        action: 'USER_ROLE_UPDATE',
        targetType: 'User',
        targetId: userId,
        targetLabel: targetUser.name,
        summary: 'ユーザー権限を変更しました。',
        metadata: { previousRole: targetUser.role, newRole: role },
    })

    revalidatePath('/admin/users')
}

export async function updateUserProfileByAdmin(
    userId: string,
    data: {
        role?: string
        employeeId?: string | null
        mailingList?: boolean
        affiliationType?: string
        enrollmentStatus?: string
        guestApproved?: boolean
    },
) {
    const currentUser = await requireAdmin()

    const targetUser = await prisma.user.findUnique({
        where: { id: userId },
        select: { name: true, email: true, role: true, employeeId: true, mailingList: true, affiliationType: true, enrollmentStatus: true, registrationType: true, guestApproved: true },
    })
    if (!targetUser) throw new Error('ユーザーが見つかりません。')

    if (targetUser.registrationType === 'GUEST' && data.mailingList === true) {
        throw new Error('学外ゲストはMicrosoft 365グループへ追加できません。')
    }

    if (data.role !== undefined && !['USER', 'ADMIN', 'CENTER_DIRECTOR'].includes(data.role)) {
        throw new Error('無効な権限です。')
    }
    if (currentUser.id === userId && data.role !== undefined && data.role !== 'ADMIN') {
        throw new Error('自分自身の管理者権限を外すことはできません。')
    }
    if (data.employeeId !== undefined && data.employeeId !== null && typeof data.employeeId !== 'string') {
        throw new Error('職員番号が不正です。')
    }
    if (data.mailingList !== undefined && typeof data.mailingList !== 'boolean') {
        throw new Error('メーリングリスト設定が不正です。')
    }
    if (data.affiliationType !== undefined && !AFFILIATION_TYPES.includes(data.affiliationType as typeof AFFILIATION_TYPES[number])) {
        throw new Error('無効な所属区分です。')
    }
    if (data.enrollmentStatus !== undefined && !ENROLLMENT_STATUSES.includes(data.enrollmentStatus as typeof ENROLLMENT_STATUSES[number])) {
        throw new Error('無効な在籍状態です。')
    }
    if (data.guestApproved !== undefined && typeof data.guestApproved !== 'boolean') {
        throw new Error('ゲスト承認設定が不正です。')
    }

    const normalizedEmployeeId = data.employeeId === undefined
        ? undefined
        : (data.employeeId?.trim() || null)
    if (normalizedEmployeeId !== undefined && normalizedEmployeeId !== null && normalizedEmployeeId.length > 100) {
        throw new Error('職員番号は100文字以内で入力してください。')
    }

    const nextRole = data.role ?? targetUser.role
    const roleChanged = nextRole !== targetUser.role
    const employeeIdChanged = normalizedEmployeeId !== undefined && normalizedEmployeeId !== targetUser.employeeId
    const mailingListChanged = data.mailingList !== undefined && data.mailingList !== targetUser.mailingList
    const nextAffiliationType = data.affiliationType ?? targetUser.affiliationType
    const nextEnrollmentStatus = data.enrollmentStatus ?? targetUser.enrollmentStatus
    const affiliationChanged = nextAffiliationType !== targetUser.affiliationType
    const enrollmentStatusChanged = nextEnrollmentStatus !== targetUser.enrollmentStatus
    const guestApprovalChanged = data.guestApproved !== undefined && data.guestApproved !== targetUser.guestApproved
    const shouldDisableMailingList = nextEnrollmentStatus !== 'ACTIVE' && (targetUser.mailingList || data.mailingList === true)

    if (!roleChanged && !employeeIdChanged && !mailingListChanged && !affiliationChanged && !enrollmentStatusChanged && !guestApprovalChanged) return

    const updateData: { role?: string; employeeId?: string | null; mailingList?: boolean; affiliationType?: string; enrollmentStatus?: string; guestApproved?: boolean } = {}
    if (roleChanged) updateData.role = nextRole
    if (employeeIdChanged) updateData.employeeId = normalizedEmployeeId
    if (mailingListChanged) updateData.mailingList = data.mailingList
    if (affiliationChanged) updateData.affiliationType = nextAffiliationType
    if (enrollmentStatusChanged) updateData.enrollmentStatus = nextEnrollmentStatus
    if (guestApprovalChanged) updateData.guestApproved = data.guestApproved
    if (shouldDisableMailingList) updateData.mailingList = false

    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        await tx.user.update({ where: { id: userId }, data: updateData })

        if (roleChanged) {
            await tx.auditLog.create({
                data: {
                    actorId: currentUser.id,
                    actorName: currentUser.id,
                    actorRole: currentUser.role,
                    action: 'USER_ROLE_UPDATE',
                    targetType: 'User',
                    targetId: userId,
                    targetLabel: null,
                    summary: 'ユーザー権限を変更しました。',
                    metadata: { previousRole: targetUser.role, newRole: nextRole },
                },
            })
        }

        if (employeeIdChanged || mailingListChanged) {
            await tx.auditLog.create({
                data: {
                    actorId: currentUser.id,
                    actorName: currentUser.id,
                    actorRole: currentUser.role,
                    action: 'USER_PROFILE_UPDATE',
                    targetType: 'User',
                    targetId: userId,
                    targetLabel: null,
                    summary: '管理者がユーザープロフィールを変更しました。',
                    metadata: {
                        ...(employeeIdChanged ? { changedFields: ['employeeId'] } : {}),
                        ...(mailingListChanged
                            ? { mailingList: { previous: targetUser.mailingList, next: data.mailingList } }
                            : {}),
                    },
                },
            })
        }

        if (affiliationChanged) {
            await tx.userAffiliationChange.create({
                data: {
                    userId,
                    previousType: targetUser.affiliationType,
                    nextType: nextAffiliationType,
                    effectiveFrom: new Date(),
                    changedById: currentUser.id,
                    changedByName: currentUser.name,
                },
            })
            await tx.auditLog.create({
                data: {
                    actorId: currentUser.id,
                    actorName: currentUser.id,
                    actorRole: currentUser.role,
                    action: 'USER_AFFILIATION_UPDATE',
                    targetType: 'User',
                    targetId: userId,
                    targetLabel: null,
                    summary: '所属区分を変更しました。',
                    metadata: { previousType: targetUser.affiliationType, nextType: nextAffiliationType },
                },
            })
        }

        if (enrollmentStatusChanged) {
            await tx.auditLog.create({
                data: {
                    actorId: currentUser.id,
                    actorName: currentUser.id,
                    actorRole: currentUser.role,
                    action: 'USER_ENROLLMENT_STATUS_UPDATE',
                    targetType: 'User',
                    targetId: userId,
                    targetLabel: null,
                    summary: '在籍状態を変更しました。',
                    metadata: { previousStatus: targetUser.enrollmentStatus, nextStatus: nextEnrollmentStatus },
                },
            })
        }

        if (guestApprovalChanged) {
            await tx.auditLog.create({
                data: {
                    actorId: currentUser.id,
                    actorName: currentUser.id,
                    actorRole: currentUser.role,
                    action: 'GUEST_APPROVAL_UPDATE',
                    targetType: 'User',
                    targetId: userId,
                    targetLabel: null,
                    summary: data.guestApproved ? '学外ゲストを承認しました。' : '学外ゲストの承認を取り消しました。',
                    metadata: { previousApproved: targetUser.guestApproved, nextApproved: data.guestApproved },
                },
            })
        }
    })

    if (mailingListChanged && !shouldDisableMailingList) {
        try {
            await syncUserMicrosoftGroupMembership({
                userId,
                name: targetUser.name,
                email: targetUser.email,
                enabled: data.mailingList === true,
                actor: currentUser,
            })
        } catch {
            await recordAuditLog({
                actor: currentUser,
                action: data.mailingList === true ? 'MICROSOFT_GROUP_MEMBER_ADD' : 'MICROSOFT_GROUP_MEMBER_REMOVE',
                targetType: 'User',
                targetId: userId,
                targetLabel: targetUser.name,
                summary: 'Microsoft 365グループ同期の記録に失敗しました。プロフィール更新は完了しています。',
                metadata: { result: 'failure', errorCode: 'SYNC_RECORD_FAILED' },
            })
        }
    }

    if (shouldDisableMailingList) {
        try {
            await syncUserMicrosoftGroupMembership({
                userId,
                name: targetUser.name,
                email: targetUser.email,
                enabled: false,
                actor: currentUser,
                preserveFailureNotification: true,
                context: 'USER_STATUS_CHANGE',
            })
        } catch {
            await recordAuditLog({
                actor: currentUser,
                action: 'MICROSOFT_GROUP_SYNC_RETRY_PENDING',
                targetType: 'User',
                targetId: userId,
                targetLabel: targetUser.name,
                summary: '在籍状態変更後のMicrosoft 365グループ削除を再試行待ちにしました。',
                metadata: { result: 'pending', errorCode: 'SYNC_RECORD_FAILED' },
            })
        }
    }

    revalidatePath('/admin/users')
    revalidatePath('/mypage')
}

export async function adminSetUserPassword(userId: string) {
    const currentUser = await requireAdmin()
    const generatedPassword = generateTemporaryPassword()
    await prisma.user.update({
        where: { id: userId },
        data: {
            password: await hashPassword(generatedPassword),
            passwordResetTokenHash: null,
            passwordResetTokenExpiresAt: null,
        },
    })

    await recordAuditLog({
        actor: currentUser,
        action: 'ADMIN_PASSWORD_RESET',
        targetType: 'User',
        targetId: userId,
        summary: '管理者がユーザーのパスワードを再設定しました。',
    })

    revalidatePath('/admin/users')
    return { generatedPassword }

}

export async function uploadSeal(formData: FormData) {
    const currentUser = await requireCenterDirector()

    const file = formData.get('file')
    if (!(file instanceof File) || file.size === 0) {
        throw new Error('ファイルが選択されていません。')
    }

    if (!file.type.startsWith('image/')) {
        throw new Error('画像ファイルを選択してください。')
    }

    const maxFileSize = 1024 * 1024
    if (file.size > maxFileSize) {
        throw new Error('画像ファイルは1MB以下にしてください。')
    }

    const base64 = Buffer.from(await file.arrayBuffer()).toString('base64')
    const sealImage = `data:${file.type};base64,${base64}`

    await prisma.user.update({
        where: { id: currentUser.id },
        data: { sealImage },
    })

    await recordAuditLog({
        actor: currentUser,
        action: 'SEAL_UPLOAD',
        targetType: 'User',
        targetId: currentUser.id,
        targetLabel: currentUser.name,
        summary: '電子印をアップロードしました。',
        metadata: { contentType: file.type, size: file.size },
    })

    revalidatePath('/')
}
