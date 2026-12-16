import { NextRequest } from 'next/server'
import { getCurrentUser } from '@/app/actions'
import { prisma } from '@/lib/prisma'
import { API_ERROR_CODES, apiErrorResponse, apiSuccessResponse, createRequestId } from '@/lib/api-response'
import { performanceTrace } from '@/lib/performance'
import { recordAuthorizationFailure } from '@/lib/audit'
import { getInvoiceSealMode } from '@/lib/invoice-settings'

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const requestId = createRequestId()
    const trace = performanceTrace('api.invoice.detail', requestId)
    try {
        const user = await trace.measure('auth', getCurrentUser)
        if (!user) {
            return apiErrorResponse(401, API_ERROR_CODES.AUTH_REQUIRED, 'ログインが必要です。', 'ログインしてから、もう一度お試しください。', requestId)
        }

        const { id } = await params

        const ownership = await trace.measure('prismaQuery', () => prisma.invoice.findUnique({
            where: { id },
            select: { userId: true },
        }))

        if (!ownership) {
            return apiErrorResponse(404, API_ERROR_CODES.NOT_FOUND, '請求書が見つかりません。', '請求書一覧から対象を選び直してください。', requestId)
        }

        if (ownership.userId !== user.id && user.role !== 'ADMIN' && user.role !== 'CENTER_DIRECTOR') {
            await recordAuthorizationFailure(user, 'INVOICE_OWNER_OR_ADMIN_OR_CENTER_DIRECTOR')
            return apiErrorResponse(403, API_ERROR_CODES.FORBIDDEN, 'この請求書を閲覧する権限がありません。', '自分の請求書を選ぶか、管理者へ確認してください。', requestId)
        }

        const invoice = await trace.measure('prismaQuery', () => prisma.invoice.findUnique({
            where: { id },
            select: {
                id: true,
                status: true,
                fiscalYear: true,
                quarter: true,
                totalAmount: true,
                annualRegistrationFee: true,
                annualRegistrationPeriodStart: true,
                annualRegistrationPeriodEnd: true,
                issuedDate: true,
                budgetDepartment: true,
                budgetCategory: true,
                budgetCode: true,
                userNameSnapshot: true,
                userDepartmentSnapshot: true,
                userLaboratorySnapshot: true,
                user: {
                    select: { name: true, department: true, laboratory: true },
                },
                sealer: {
                    select: {
                        name: true,
                        sealImage: true,
                    }
                },
                items: {
                    select: {
                        id: true,
                        date: true,
                        itemName: true,
                        unitPrice: true,
                        quantity: true,
                        amount: true,
                    },
                    orderBy: {
                        date: 'asc',
                    },
                },
                sealedBy: true,
                sealedAt: true,
            },
        }))

        if (!invoice) {
            return apiErrorResponse(404, API_ERROR_CODES.NOT_FOUND, '請求書が見つかりません。', '請求書一覧から対象を選び直してください。', requestId)
        }

        trace.finish()
        const safeSealer = invoice.sealer
            ? {
                name: invoice.sealer.name,
                ...(user.role === 'CENTER_DIRECTOR' ? { sealImage: invoice.sealer.sealImage } : {}),
            }
            : null

        return apiSuccessResponse({
            ...invoice,
            user: invoice.user ?? { name: invoice.userNameSnapshot ?? '削除済み利用者', department: invoice.userDepartmentSnapshot, laboratory: invoice.userLaboratorySnapshot },
            sealer: safeSealer,
            viewerRole: user.role,
            sealMode: await getInvoiceSealMode(),
        }, requestId)
    } catch (error) {
        trace.finish('failure')
        console.error(`[${requestId}] 請求書の取得に失敗しました。`, error)
        return apiErrorResponse(500, API_ERROR_CODES.INTERNAL_ERROR, '請求書を取得できませんでした。', '時間をおいて、もう一度お試しください。', requestId)
    }
}
