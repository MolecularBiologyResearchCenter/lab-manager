import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'

async function main() {
    const script = await readFile('scripts/reset-production-users.ts', 'utf8')
    const schema = await readFile('prisma/schema.prisma', 'utf8')
    const registration = await readFile('src/app/actions.ts', 'utf8')

    assert.match(script, /where: \{ role: 'USER' \}/)
    assert.match(script, /user\.role !== 'USER'/)
    assert.match(script, /enrollmentStatus: 'SUSPENDED'/)
    assert.match(script, /passwordResetTokenHash: null/)
    assert.match(script, /passwordResetRequest\.updateMany/)
    assert.match(script, /pg_dump/)
    assert.match(script, /publicBackupPath = join\(backupDir, `public-\$\{batchId\}`\)/)
    assert.match(script, /publicBackupPath: backup\.publicBackupPath/)
    assert.match(script, /mailingListChanged: false/)
    assert.doesNotMatch(script, /syncUserMicrosoftGroupMembership/)
    assert.doesNotMatch(script, /user\.(delete|deleteMany)/)
    assert.match(schema, /model UserResetArchive \{/)
    const archiveStart = schema.indexOf('model UserResetArchive')
    const archiveEnd = schema.indexOf('\nmodel ', archiveStart + 1)
    assert.doesNotMatch(schema.slice(archiveStart, archiveEnd < 0 ? undefined : archiveEnd), /password|token/i)
    assert.match(registration, /isResetUserReRegistration/)
    assert.match(registration, /reusedResetMailingList: true/)

    console.log('user reset safety self-test passed')
}

main().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
