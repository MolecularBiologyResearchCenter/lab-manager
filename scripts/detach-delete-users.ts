import { createHash, randomBytes } from 'node:crypto'
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { execFile as execFileCallback } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'

const execFile = promisify(execFileCallback)
const prisma = new PrismaClient()
const BACKUP_DIR = process.env.USER_DELETE_BACKUP_DIR || '/private/tmp/lab-manager-user-delete-backups'

type Manifest = {
  version: 1
  batchId: string
  createdAt: string
  confirmationCodeHash: string
  targetUserIds: string[]
  counts: Record<string, number>
  databaseDumpPath: string
  databaseDumpSha256: string
  publicBackupPath: string
}

const hasFlag = (flag: string) => process.argv.includes(flag)
const arg = (name: string) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const confirmationCode = () => randomBytes(8).toString('hex').toUpperCase()

async function backup(batchId: string) {
  const dir = resolve(arg('--backup-dir') || BACKUP_DIR)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const dump = join(dir, `lab-manager-${batchId}.dump`)
  const publicBackup = join(dir, `public-${batchId}`)
  const url = (process.env.BACKUP_DATABASE_URL || process.env.DIRECT_URL || process.env.DATABASE_URL)?.trim()
  if (!url) throw new Error('バックアップ用DATABASE_URLがありません。変更を中止します。')
  await execFile('pg_dump', [url, '--format=custom', '--file', dump, '--no-owner', '--no-privileges'])
  const dumpStat = await stat(dump)
  if (!dumpStat.isFile() || dumpStat.size === 0) throw new Error('DBバックアップを検証できません。変更を中止します。')
  await cp(resolve('public'), publicBackup, { recursive: true, force: false, errorOnExist: false })
  const seals = await stat(join(publicBackup, 'seals'))
  if (!seals.isDirectory()) throw new Error('電子印画像バックアップを検証できません。変更を中止します。')
  return { dir, dump, publicBackup, dumpSha256: sha256(await readFile(dump)) }
}

async function collect() {
  const [suspended, active, admins, directors, otherManagement] = await Promise.all([
    prisma.user.findMany({ where: { role: 'USER', enrollmentStatus: 'SUSPENDED' }, select: { id: true, mailingList: true } }),
    prisma.user.count({ where: { role: 'USER', enrollmentStatus: 'ACTIVE' } }),
    prisma.user.count({ where: { role: 'ADMIN' } }),
    prisma.user.count({ where: { role: 'CENTER_DIRECTOR' } }),
    prisma.user.count({ where: { role: { notIn: ['USER', 'ADMIN', 'CENTER_DIRECTOR'] } } }),
  ])
  const ids = suspended.map((u) => u.id)
  const [reservations, invoices, invoiceItems, usageLogs, audits, affiliationChanges, notifications, archives] = ids.length === 0 ? [0, 0, 0, 0, 0, 0, 0, 0] : await Promise.all([
    prisma.reservation.count({ where: { userId: { in: ids } } }),
    prisma.invoice.count({ where: { userId: { in: ids } } }),
    prisma.invoiceItem.count({ where: { invoice: { userId: { in: ids } } } }),
    prisma.usageLog.count({ where: { userId: { in: ids } } }),
    prisma.auditLog.count({ where: { OR: [{ actorId: { in: ids } }, { targetId: { in: ids } }] } }),
    prisma.userAffiliationChange.count({ where: { userId: { in: ids } } }),
    prisma.adminNotification.count({ where: { targetUserId: { in: ids } } }),
    prisma.userResetArchive.count({ where: { userId: { in: ids } } }),
  ])
  return {
    ids,
    counts: { targetUsers: ids.length, activeUsersNotSelected: active, administrators: admins, centerDirectors: directors, otherManagement, reservations, invoices, invoiceItems, usageLogs, audits, affiliationChanges, notifications, archives, mailingListRegistered: suspended.filter((u) => u.mailingList).length },
  }
}

function print(mode: string, counts: Record<string, number>, backupVerified: boolean) {
  console.log(JSON.stringify({ mode, 対象: { 利用停止中の一般利用者: counts.targetUsers, 新規に有効な一般利用者: counts.activeUsersNotSelected }, 除外: { 管理者: counts.administrators, センター長: counts.centerDirectors, その他の管理系ロール: counts.otherManagement }, 切断対象の履歴: { 予約: counts.reservations, 請求書: counts.invoices, 請求書明細: counts.invoiceItems, 有料サービス利用記録: counts.usageLogs, 監査ログ: counts.audits, 所属変更履歴: counts.affiliationChanges, 通知: counts.notifications }, メーリングリスト: { LabManager側の保持: counts.mailingListRegistered, Microsoft365: '変更しない' }, バックアップ: backupVerified ? '完了' : '未完了', 処理: ['履歴の表示用スナップショットを保存', '履歴のuserIdをNULLに変更', '認証・リセット情報を削除', 'USERレコードを物理削除'] }, null, 2))
}

async function dryRun() {
  const batchId = `USER-DELETE-${new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')}-${randomBytes(3).toString('hex')}`
  const backupInfo = await backup(batchId)
  const result = await collect()
  if (result.counts.activeUsersNotSelected > 0 && !hasFlag('--include-active')) throw new Error(`有効な一般利用者が${result.counts.activeUsersNotSelected}名います。新規登録者を誤削除しないため停止しました。必要なら --include-active を明示してください。`)
  const code = confirmationCode()
  const manifest: Manifest = { version: 1, batchId, createdAt: new Date().toISOString(), confirmationCodeHash: sha256(code), targetUserIds: result.ids, counts: result.counts, databaseDumpPath: backupInfo.dump, databaseDumpSha256: backupInfo.dumpSha256, publicBackupPath: backupInfo.publicBackup }
  const path = join(backupInfo.dir, `${batchId}.manifest.json`)
  await writeFile(path, JSON.stringify(manifest, null, 2), { mode: 0o600 })
  print('DRY_RUN', result.counts, true)
  console.log(`バックアップ識別子: ${batchId}`)
  console.log(`確認コード（この画面でのみ表示）: ${code}`)
  console.log(`実行方法: npx tsx scripts/detach-delete-users.ts --execute --manifest "${path}" --confirm-code ${code} --actor-id <ADMINのUser ID>`)
}

async function execute() {
  const manifestPath = arg('--manifest')
  const code = arg('--confirm-code')?.trim().toUpperCase()
  const actorId = arg('--actor-id')
  if (!manifestPath || !code || !actorId) throw new Error('--manifest、--confirm-code、--actor-idが必要です。')
  const manifest = JSON.parse(await readFile(resolve(manifestPath), 'utf8')) as Manifest
  if (sha256(code) !== manifest.confirmationCodeHash || manifest.databaseDumpSha256 !== sha256(await readFile(manifest.databaseDumpPath))) throw new Error('確認コードまたはバックアップ検証に失敗しました。変更を中止します。')
  const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { id: true, name: true, role: true } })
  if (!actor || actor.role !== 'ADMIN') throw new Error('ADMINの実行者が必要です。')
  const current = await collect()
  if (sha256(JSON.stringify(current.ids)) !== sha256(JSON.stringify(manifest.targetUserIds))) throw new Error('対象者がドライラン後に変化しています。再度ドライランしてください。')
  print('EXECUTE_PRECHECK', current.counts, true)
  await prisma.$transaction(async (tx) => {
    for (const userId of manifest.targetUserIds) {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true, name: true, laboratory: true, extension: true, department: true } })
      if (!user || user.role !== 'USER') throw new Error('対象者のロールがUSERではありません。変更を中止しました。')
      await tx.reservation.updateMany({ where: { userId }, data: { userNameSnapshot: user.name, userLaboratorySnapshot: user.laboratory, userExtensionSnapshot: user.extension, userId: null } })
      await tx.usageLog.updateMany({ where: { userId }, data: { userNameSnapshot: user.name, userId: null } })
      await tx.invoice.updateMany({ where: { userId }, data: { userNameSnapshot: user.name, userDepartmentSnapshot: user.department, userLaboratorySnapshot: user.laboratory, userId: null } })
      await tx.invoice.updateMany({ where: { sealedBy: userId }, data: { sealedBy: null } })
      await tx.userAffiliationChange.updateMany({ where: { userId }, data: { userId: null } })
      await tx.adminNotification.updateMany({ where: { targetUserId: userId }, data: { targetUserId: null } })
      await tx.userResetArchive.updateMany({ where: { userId }, data: { userId: null } })
      await tx.passwordResetRequest.deleteMany({ where: { userId } })
      await tx.user.delete({ where: { id: userId } })
    }
    await tx.auditLog.create({ data: { actorId: actor.id, actorName: actor.name, actorRole: actor.role, action: 'GENERAL_USERS_DETACH_DELETE', targetType: 'UserDeleteBatch', targetId: manifest.batchId, summary: '一般利用者を物理削除し、履歴を表示用スナップショットに切り離しました。Microsoft 365は変更していません。', metadata: { ...manifest.counts, batchId: manifest.batchId, microsoft365Changed: false, backupVerified: true } } })
  }, { timeout: 120000 })
  console.log(`実行完了: ${manifest.batchId}`)
  console.log('Microsoft 365メーリングリスト、予約、請求書、利用履歴、既存監査ログは削除していません。')
}

async function main() {
  try { if (hasFlag('--execute')) await execute(); else await dryRun() } finally { await prisma.$disconnect() }
}
main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 })
