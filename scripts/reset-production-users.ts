import { createHash, randomBytes } from 'node:crypto'
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { execFile as execFileCallback } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { generateTemporaryPassword, hashPassword } from '../src/lib/password'

const execFile = promisify(execFileCallback)
const prisma = new PrismaClient()
const CONFIRMATION_CODE_LENGTH = 12
const BACKUP_DIR = process.env.USER_RESET_BACKUP_DIR || '/private/tmp/lab-manager-user-reset-backups'

type Manifest = {
    version: 1
    batchId: string
    createdAt: string
    confirmationCodeHash: string
    targetUserIds: string[]
    counts: Counts
    databaseDumpPath: string
    databaseDumpSha256: string
    publicBackupPath: string
    publicBackupVerified: boolean
  restoreConfirmationCodeHash?: string
}

type Counts = {
    targetUsers: number
    alreadyInactiveTargetUsers: number
    administrators: number
    centerDirectors: number
    otherRoles: number
    reservations: number
    invoices: number
    invoiceItems: number
    usageLogs: number
    auditLogs: number
    mailingListRegistered: number
}

function hasFlag(flag: string) {
    return process.argv.includes(flag)
}

function argValue(name: string) {
    const index = process.argv.indexOf(name)
    return index >= 0 ? process.argv[index + 1] : undefined
}

function sha256(value: string | Buffer) {
    return createHash('sha256').update(value).digest('hex')
}

function makeCode() {
    return randomBytes(Math.ceil(CONFIRMATION_CODE_LENGTH / 2)).toString('hex').slice(0, CONFIRMATION_CODE_LENGTH).toUpperCase()
}

function normalizeCode(value: string | undefined) {
    return value?.trim().toUpperCase() || ''
}

async function fileSha256(path: string) {
    const bytes = await readFile(path)
    return sha256(bytes)
}

async function createBackup(batchId: string) {
    const backupDir = resolve(argValue('--backup-dir') || BACKUP_DIR)
    await mkdir(backupDir, { recursive: true, mode: 0o700 })
    const databaseDumpPath = join(backupDir, `lab-manager-${batchId}.dump`)
    const publicBackupPath = join(backupDir, `public-${batchId}`)
    const databaseUrl = (process.env.BACKUP_DATABASE_URL || process.env.DIRECT_URL || process.env.DATABASE_URL)?.trim()
    if (!databaseUrl) throw new Error('DATABASE_URLが設定されていません。バックアップを作成できないため停止します。')

    // pg_dump is intentionally invoked only from this explicit maintenance
    // script. The URI is never printed or written to the manifest.
    await execFile('pg_dump', [databaseUrl, '--format=custom', '--file', databaseDumpPath, '--no-owner', '--no-privileges'], {
        maxBuffer: 1024 * 1024,
    })
    const dumpStat = await stat(databaseDumpPath)
    if (!dumpStat.isFile() || dumpStat.size === 0) throw new Error('DBバックアップの検証に失敗しました。変更を実行しません。')

    const publicPath = resolve('public')
    await cp(publicPath, publicBackupPath, { recursive: true, force: false, errorOnExist: false })
    const sealsPath = join(publicBackupPath, 'seals')
    const sealsStat = await stat(sealsPath)
    if (!sealsStat.isDirectory()) throw new Error('電子印画像バックアップの検証に失敗しました。変更を実行しません。')

    return {
        backupDir,
        databaseDumpPath,
        databaseDumpSha256: await fileSha256(databaseDumpPath),
        publicBackupPath,
    }
}

async function collectCounts(): Promise<{ counts: Counts; targetUserIds: string[] }> {
    const [targetUsers, administrators, centerDirectors, nonUserUsers] = await Promise.all([
        prisma.user.findMany({ where: { role: 'USER' }, select: { id: true, enrollmentStatus: true, mailingList: true } }),
        prisma.user.count({ where: { role: 'ADMIN' } }),
        prisma.user.count({ where: { role: 'CENTER_DIRECTOR' } }),
        prisma.user.count({ where: { role: { not: 'USER' } } }),
    ])
    const targetUserIds = targetUsers.map((user) => user.id)
    const [reservations, invoices, usageLogs, auditLogs, invoiceItems] = targetUserIds.length === 0
        ? [0, 0, 0, 0, 0]
        : await Promise.all([
            prisma.reservation.count({ where: { userId: { in: targetUserIds } } }),
            prisma.invoice.count({ where: { userId: { in: targetUserIds } } }),
            prisma.usageLog.count({ where: { userId: { in: targetUserIds } } }),
            prisma.auditLog.count({ where: { OR: [{ actorId: { in: targetUserIds } }, { targetId: { in: targetUserIds } }] } }),
            prisma.invoiceItem.count({ where: { invoice: { userId: { in: targetUserIds } } } }),
        ])

    return {
        targetUserIds,
        counts: {
            targetUsers: targetUsers.length,
            alreadyInactiveTargetUsers: targetUsers.filter((user) => user.enrollmentStatus !== 'ACTIVE').length,
            administrators,
            centerDirectors,
            otherRoles: Math.max(0, nonUserUsers - administrators - centerDirectors),
            reservations,
            invoices,
            invoiceItems,
            usageLogs,
            auditLogs,
            mailingListRegistered: targetUsers.filter((user) => user.mailingList).length,
        },
    }
}

function printReport(counts: Counts, backupVerified: boolean, mode: string) {
    console.log(JSON.stringify({
        mode,
        対象: { 一般利用者: counts.targetUsers, 既に利用停止: counts.alreadyInactiveTargetUsers },
        除外: { 管理者: counts.administrators, センター長: counts.centerDirectors, その他の管理系ロール: counts.otherRoles },
        関連記録: { 予約: counts.reservations, 請求書: counts.invoices, 請求書明細: counts.invoiceItems, 有料サービス利用記録: counts.usageLogs, 監査ログ: counts.auditLogs },
        メーリングリスト: { LabManager側の登録情報: counts.mailingListRegistered, Microsoft365: '変更しない' },
        バックアップ: backupVerified ? '完了' : '未完了',
        変更内容: ['enrollmentStatus=SUSPENDED', 'passwordを使用不能なハッシュへ置換', 'passwordResetTokenを無効化', '予約・請求書・利用履歴・監査ログは削除しない'],
    }, null, 2))
}

async function dryRun() {
    const batchId = `USER-RESET-${new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')}-${randomBytes(3).toString('hex')}`
    const backup = await createBackup(batchId)
    const { counts, targetUserIds } = await collectCounts()
    const confirmationCode = makeCode()
    const manifest: Manifest = {
        version: 1,
        batchId,
        createdAt: new Date().toISOString(),
        confirmationCodeHash: sha256(confirmationCode),
        targetUserIds,
        counts,
        databaseDumpPath: backup.databaseDumpPath,
        databaseDumpSha256: backup.databaseDumpSha256,
        publicBackupPath: backup.publicBackupPath,
        publicBackupVerified: true,
    }
    const manifestPath = join(backup.backupDir, `${batchId}.manifest.json`)
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600 })
    printReport(counts, true, 'DRY_RUN')
    console.log(`バックアップ識別子: ${batchId}`)
    console.log(`確認コード（この画面でのみ表示）: ${confirmationCode}`)
    console.log(`実行方法: npx tsx scripts/reset-production-users.ts --execute --manifest "${manifestPath}" --confirm-code ${confirmationCode}`)
}

async function readManifest() {
    const manifestPath = argValue('--manifest')
    if (!manifestPath) throw new Error('--manifestが必要です。ドライランで作成したmanifestを指定してください。')
    const manifest = JSON.parse(await readFile(resolve(manifestPath), 'utf8')) as Manifest
    if (manifest.version !== 1 || !manifest.publicBackupVerified) throw new Error('バックアップ検証済みのmanifestではありません。変更を実行しません。')
    if (manifest.databaseDumpSha256 !== await fileSha256(manifest.databaseDumpPath)) throw new Error('DBバックアップのハッシュが変わっています。変更を実行しません。')
    return { manifest, manifestPath: resolve(manifestPath) }
}

async function executeReset() {
    const { manifest } = await readManifest()
    const suppliedCode = normalizeCode(argValue('--confirm-code'))
    if (!suppliedCode || sha256(suppliedCode) !== manifest.confirmationCodeHash) throw new Error('確認コードが一致しません。変更を実行しません。')
    const actorId = argValue('--actor-id')
    if (!actorId) throw new Error('--actor-idにADMINのUser IDを指定してください。')
    const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { id: true, name: true, role: true } })
    if (!actor || actor.role !== 'ADMIN') throw new Error('本番リセットにはADMINのUser IDが必要です。')
    const current = await collectCounts()
    if (sha256(JSON.stringify(current.targetUserIds)) !== sha256(JSON.stringify(manifest.targetUserIds))) throw new Error('対象ユーザーがドライラン後に変化しています。再度ドライランしてください。')
    printReport(current.counts, true, 'EXECUTE_PRECHECK')

    const now = new Date()
    await prisma.$transaction(async (tx) => {
        for (const userId of manifest.targetUserIds) {
            const user = await tx.user.findUnique({ where: { id: userId }, select: { role: true, email: true, mailingList: true, microsoftDirectoryUserId: true, microsoftGroupSyncStatus: true, microsoftGroupSyncAt: true, enrollmentStatus: true } })
            if (!user || user.role !== 'USER') throw new Error('対象ユーザーの権限が変わっています。変更を中止しました。')
            await tx.userResetArchive.upsert({
                where: { userId },
                create: { userId, resetBatchId: manifest.batchId, email: user.email, mailingList: user.mailingList, microsoftDirectoryUserId: user.microsoftDirectoryUserId, microsoftGroupSyncStatus: user.microsoftGroupSyncStatus, microsoftGroupSyncAt: user.microsoftGroupSyncAt, originalEnrollmentStatus: user.enrollmentStatus },
                update: { resetBatchId: manifest.batchId, email: user.email, mailingList: user.mailingList, microsoftDirectoryUserId: user.microsoftDirectoryUserId, microsoftGroupSyncStatus: user.microsoftGroupSyncStatus, microsoftGroupSyncAt: user.microsoftGroupSyncAt, originalEnrollmentStatus: user.enrollmentStatus, resetAt: now, restoredAt: null, restoredById: null },
            })
            await tx.user.update({ where: { id: userId }, data: { enrollmentStatus: 'SUSPENDED', password: await hashPassword(randomBytes(48).toString('base64url')), passwordResetTokenHash: null, passwordResetTokenExpiresAt: null } })
            await tx.passwordResetRequest.updateMany({ where: { userId, usedAt: null, invalidatedAt: null }, data: { invalidatedAt: now } })
        }
        await tx.auditLog.create({ data: { actorId: actor.id, actorName: actor.name, actorRole: actor.role, action: 'GENERAL_USERS_RESET', targetType: 'UserResetBatch', targetId: manifest.batchId, summary: '一般利用者を一時利用停止にしました。管理系ロールとMicrosoft 365メーリングリストは変更していません。', metadata: { batchId: manifest.batchId, targetUsers: manifest.counts.targetUsers, administratorsExcluded: manifest.counts.administrators, centerDirectorsExcluded: manifest.counts.centerDirectors, mailingListChanged: false, backupVerified: true, dryRunCompleted: true, errorCount: 0 } } })
    }, { timeout: 30000 })
    console.log(`実行完了: ${manifest.batchId}`)
    console.log('Microsoft 365メーリングリスト、予約、請求書、利用履歴、既存監査ログは変更していません。')
}

async function restoreDryRun() {
    const { manifest, manifestPath } = await readManifest()
    const archives = await prisma.userResetArchive.findMany({ where: { resetBatchId: manifest.batchId, restoredAt: null, userId: { not: null } }, select: { userId: true, email: true, mailingList: true, user: { select: { role: true, enrollmentStatus: true } } } })
    if (archives.some((archive) => !archive.user || archive.user.role !== 'USER')) throw new Error('復元対象にUSER以外のロールが含まれています。停止します。')
    const confirmationCode = makeCode()
    await writeFile(manifestPath, JSON.stringify({ ...manifest, restoreConfirmationCodeHash: sha256(confirmationCode) }, null, 2), { mode: 0o600 })
    console.log(JSON.stringify({ mode: 'RESTORE_DRY_RUN', 対象: archives.length, Microsoft365メーリングリスト: '変更しない', 変更: 'ACTIVEへ戻し、新しい一時パスワードを発行', 予約請求書監査ログ: '削除しない', バックアップ: '完了' }, null, 2))
    console.log(`確認コード（この画面でのみ表示）: ${confirmationCode}`)
    console.log(`実行方法: npx tsx scripts/reset-production-users.ts --restore-execute --manifest "${manifestPath}" --confirm-code ${confirmationCode} --actor-id <ADMINのUser ID>`)
}

async function restoreExecute() {
    const { manifest } = await readManifest()
    const suppliedCode = normalizeCode(argValue('--confirm-code'))
    if (!manifest.restoreConfirmationCodeHash || !suppliedCode || sha256(suppliedCode) !== manifest.restoreConfirmationCodeHash) throw new Error('復元確認コードが一致しません。変更を実行しません。')
    const actorId = argValue('--actor-id')
    if (!actorId) throw new Error('--actor-idにADMINのUser IDを指定してください。')
    const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { id: true, name: true, role: true } })
    if (!actor || actor.role !== 'ADMIN') throw new Error('復元操作にはADMINのUser IDが必要です。')
    const archives = await prisma.userResetArchive.findMany({ where: { resetBatchId: manifest.batchId, restoredAt: null, userId: { not: null } }, select: { userId: true, email: true, mailingList: true, user: { select: { role: true } } } })
    const issued: Array<{ email: string; password: string }> = []
    await prisma.$transaction(async (tx) => {
        for (const archive of archives) {
            if (!archive.user || archive.user.role !== 'USER' || !archive.userId) throw new Error('復元対象のロールがUSERではありません。')
            const password = generateTemporaryPassword()
            await tx.user.update({ where: { id: archive.userId }, data: { enrollmentStatus: 'ACTIVE', password: await hashPassword(password), passwordResetTokenHash: null, passwordResetTokenExpiresAt: null } })
            await tx.userResetArchive.update({ where: { userId: archive.userId }, data: { restoredAt: new Date(), restoredById: actor.id } })
            issued.push({ email: archive.email, password })
        }
        await tx.auditLog.create({ data: { actorId: actor.id, actorName: actor.name, actorRole: actor.role, action: 'GENERAL_USERS_RESET_RESTORE', targetType: 'UserResetBatch', targetId: manifest.batchId, summary: '一般利用者の利用停止を解除し、新しい一時パスワードを発行しました。Microsoft 365メーリングリストは変更していません。', metadata: { batchId: manifest.batchId, restoredUsers: archives.length, mailingListChanged: false, errorCount: 0 } } })
    }, { timeout: 30000 })
    console.log('復元完了。以下のパスワードはこの実行結果でのみ表示します。')
    console.log(JSON.stringify(issued, null, 2))
}

async function main() {
    if (hasFlag('--restore-execute')) await restoreExecute()
    else if (hasFlag('--restore-dry-run')) await restoreDryRun()
    else if (hasFlag('--execute')) await executeReset()
    else await dryRun()
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : '処理に失敗しました。')
    process.exitCode = 1
}).finally(async () => { await prisma.$disconnect() })
