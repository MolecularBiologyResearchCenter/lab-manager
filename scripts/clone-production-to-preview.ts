import { PrismaClient } from '@prisma/client'
import { mkdir, writeFile } from 'node:fs/promises'
import { generateTemporaryPassword, hashPassword } from '../src/lib/password'

const SOURCE_REF = 'hbbaiuokfsrxsxxrwjwm'
const TARGET_REF = 'ncjkhfxvtmjdnwplwawi'
const sourceUrl = process.env.SOURCE_DATABASE_URL ?? ''
const targetUrl = process.env.TARGET_DATABASE_URL ?? ''
const execute = process.argv.includes('--execute')

function assertConnectionUrls() {
    for (const [label, value] of [['SOURCE_DATABASE_URL', sourceUrl], ['TARGET_DATABASE_URL', targetUrl]] as const) {
        if (!value.startsWith('postgresql://') && !value.startsWith('postgres://')) throw new Error(`${label}がPostgreSQL URIではありません。`)
    }
    if (!sourceUrl.includes(SOURCE_REF)) throw new Error('本番URIが想定した本番Supabaseプロジェクトではありません。')
    if (!targetUrl.includes(TARGET_REF)) throw new Error('Preview URIが想定したPreview Supabaseプロジェクトではありません。')
}

async function main() {
    assertConnectionUrls()
    const source = new PrismaClient({ datasources: { db: { url: sourceUrl } } })
    const target = new PrismaClient({ datasources: { db: { url: targetUrl } } })
    try {
        const [sourceUsers, sourceEquipment, sourceReagents, sourceReservations, sourceUsageLogs, sourceInvoices, sourceInvoiceItems, sourceAudits, sourceAffiliationChanges, sourceNotifications, sourceNotificationReads, sourceInvoiceSettings] = await Promise.all([
            source.user.findMany(), source.equipment.findMany(), source.reagent.findMany(), source.reservation.findMany(), source.usageLog.findMany(), source.invoice.findMany(), source.invoiceItem.findMany(), source.auditLog.findMany(), source.userAffiliationChange.findMany(), source.adminNotification.findMany(), source.adminNotificationRead.findMany(), source.invoiceSettings.findMany(),
        ])
        const [targetUsers, targetEquipment, targetReagents, targetReservations, targetUsageLogs, targetInvoices, targetInvoiceItems, targetAudits] = await Promise.all([
            target.user.findMany(), target.equipment.findMany(), target.reagent.findMany(), target.reservation.findMany(), target.usageLog.findMany(), target.invoice.findMany(), target.invoiceItem.findMany(), target.auditLog.findMany(),
        ])
        const counts = {
            users: sourceUsers.length,
            equipment: sourceEquipment.length,
            reagents: sourceReagents.length,
            reservations: sourceReservations.length,
            usageLogs: sourceUsageLogs.length,
            invoices: sourceInvoices.length,
            invoiceItems: sourceInvoiceItems.length,
            auditLogs: sourceAudits.length,
        }
        console.log('接続確認成功（URIは表示していません）。')
        console.log('本番データ件数:', counts)
        console.log('現在のPreview件数:', { users: targetUsers.length, equipment: targetEquipment.length, reagents: targetReagents.length, reservations: targetReservations.length, usageLogs: targetUsageLogs.length, invoices: targetInvoices.length, invoiceItems: targetInvoiceItems.length, auditLogs: targetAudits.length })
        if (!execute) {
            console.log('確認のみで終了しました。実際に置き換える場合は --execute を付けて実行してください。')
            return
        }

        const backupDir = '/private/tmp/lab-manager-preview-backups'
        await mkdir(backupDir, { recursive: true, mode: 0o700 })
        const backupPath = `${backupDir}/preview-${new Date().toISOString().replaceAll(':', '-')}.json`
        const previewBackup = await Promise.all([
            target.user.findMany(), target.equipment.findMany(), target.reagent.findMany(), target.reservation.findMany(), target.usageLog.findMany(), target.invoice.findMany(), target.invoiceItem.findMany(), target.auditLog.findMany(), target.userAffiliationChange.findMany(), target.adminNotification.findMany(), target.adminNotificationRead.findMany(), target.invoiceSettings.findMany(),
        ])
        await writeFile(backupPath, JSON.stringify(previewBackup), { mode: 0o600 })
        console.log(`Previewのバックアップを作成しました: ${backupPath}`)

        const passwords: Array<{ email: string; password: string }> = []
        const users = await Promise.all(sourceUsers.map(async (user, index) => {
            const password = generateTemporaryPassword()
            const email = user.role === 'ADMIN' && !passwords.some((item) => item.email === 'admin@lab.com') ? 'admin@lab.com' : `preview-user-${String(index + 1).padStart(3, '0')}@example.invalid`
            if (user.role === 'ADMIN' && email === 'admin@lab.com') passwords.push({ email, password })
            return {
                ...user,
                name: user.role === 'ADMIN' ? 'Preview管理者' : `Preview利用者${String(index + 1).padStart(3, '0')}`,
                nameKana: null,
                employeeId: `PREVIEW-${String(index + 1).padStart(3, '0')}`,
                guestInstitution: null,
                guestPurpose: null,
                guestHostName: null,
                email,
                password: await hashPassword(password),
                passwordResetTokenHash: null,
                passwordResetTokenExpiresAt: null,
                department: 'Preview学部',
                laboratory: 'Preview研究室',
                extension: null,
                microsoftDirectoryUserId: null,
                microsoftGroupSyncErrorCode: null,
                microsoftGroupSyncAt: null,
                sealImage: null,
            }
        }))

        await target.$transaction(async (tx) => {
            await tx.adminNotificationRead.deleteMany(); await tx.adminNotification.deleteMany(); await tx.passwordResetRequest.deleteMany(); await tx.idempotencyKey.deleteMany(); await tx.authThrottle.deleteMany(); await tx.invoiceItem.deleteMany(); await tx.invoice.deleteMany(); await tx.usageLog.deleteMany(); await tx.reservation.deleteMany(); await tx.auditLog.deleteMany(); await tx.userAffiliationChange.deleteMany(); await tx.invoiceSettings.deleteMany(); await tx.reagent.deleteMany(); await tx.equipment.deleteMany(); await tx.user.deleteMany()
            await tx.user.createMany({ data: users }); await tx.equipment.createMany({ data: sourceEquipment }); await tx.reagent.createMany({ data: sourceReagents }); await tx.reservation.createMany({ data: sourceReservations }); await tx.usageLog.createMany({ data: sourceUsageLogs }); await tx.invoice.createMany({ data: sourceInvoices }); await tx.invoiceItem.createMany({ data: sourceInvoiceItems })
            await tx.userAffiliationChange.createMany({ data: sourceAffiliationChanges.map((row) => ({ ...row, changedByName: 'Preview管理者' })) })
            await tx.auditLog.createMany({ data: sourceAudits.map((row) => { const { metadata, ...rest } = row; return metadata == null ? { ...rest, actorName: 'Previewユーザー', targetLabel: null } : { ...rest, actorName: 'Previewユーザー', targetLabel: null, metadata } }) })
            await tx.invoiceSettings.createMany({ data: sourceInvoiceSettings })
            await tx.adminNotification.createMany({ data: sourceNotifications.map((row) => ({ ...row, name: 'Preview利用者', department: 'Preview学部', laboratory: 'Preview研究室', employeeId: null, microsoftDirectoryUserId: null, microsoftGroupSyncEmail: null })) }); await tx.adminNotificationRead.createMany({ data: sourceNotificationReads })
        }, { maxWait: 120_000, timeout: 300_000 })
        console.log('Preview DBの置き換えが完了しました。')
        console.log('Preview管理者ログイン:', passwords[0] ? `${passwords[0].email} / ${passwords[0].password}` : '管理者ユーザーが見つかりませんでした。')
        console.log('上記パスワードはこの実行結果で一度だけ確認してください。')
    } finally {
        await source.$disconnect(); await target.$disconnect()
    }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1 })
