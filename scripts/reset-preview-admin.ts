import readline from 'node:readline'
import { PrismaClient } from '@prisma/client'
import { hashPassword, validatePassword } from '../src/lib/password'

function ask(label: string, hidden = false): Promise<string> {
    return new Promise((resolve) => {
        if (!hidden) {
            const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
            rl.question(label, (answer) => {
                rl.close()
                resolve(answer.trim())
            })
            return
        }

        process.stdout.write(`${label}\n`)
        process.stdin.setRawMode?.(true)
        process.stdin.resume()
        let value = ''
        const onData = (chunk: Buffer) => {
            const key = chunk.toString('utf8')
            if (key === '\u0003') process.exit(130)
            if (key === '\r' || key === '\n') {
                process.stdin.setRawMode?.(false)
                process.stdin.pause()
                process.stdin.off('data', onData)
                process.stdout.write('\n')
                resolve(value)
                return
            }
            if (key === '\u007f') {
                value = value.slice(0, -1)
                return
            }
            value += key
        }
        process.stdin.on('data', onData)
    })
}

async function main() {
    console.log('プレビューDBの管理者パスワードを再設定します。')
    console.log('入力内容は表示されません。本番DBの接続文字列は入力しないでください。\n')

    const databaseUrl = await ask('Preview DATABASE_URL（Transaction pooler URI）: ', true)
    const directUrl = await ask('Preview DIRECT_URL（Session poolerまたはDirect URI）: ', true)
    const password = await ask('admin@lab.com に設定するパスワード: ', true)
    const confirmation = await ask('同じパスワードをもう一度入力: ', true)

    if (!databaseUrl.startsWith('postgresql://') && !databaseUrl.startsWith('postgres://')) {
        throw new Error('DATABASE_URLはpostgresql://またはpostgres://で始まる必要があります。')
    }
    if (!directUrl.startsWith('postgresql://') && !directUrl.startsWith('postgres://')) {
        throw new Error('DIRECT_URLはpostgresql://またはpostgres://で始まる必要があります。')
    }
    if (!databaseUrl.includes('ncjkhfxvtmjdnwplwawi') || !directUrl.includes('ncjkhfxvtmjdnwplwawi')) {
        throw new Error('Preview DB（lab-manager-preview）の接続文字列だけを使用してください。本番DBは受け付けません。')
    }
    if (password !== confirmation) throw new Error('パスワードが一致しません。')
    if (!validatePassword(password)) throw new Error('パスワードは8文字以上で、英小文字と数字を含めてください。')

    process.env.DATABASE_URL = databaseUrl
    process.env.DIRECT_URL = directUrl

    const prisma = new PrismaClient()
    try {
        const existing = await prisma.user.findUnique({ where: { email: 'admin@lab.com' }, select: { id: true, role: true } })
        if (!existing) throw new Error('Preview DBに admin@lab.com が見つかりません。')
        if (existing.role !== 'ADMIN') throw new Error('admin@lab.com が管理者ではありません。')

        await prisma.user.update({
            where: { email: 'admin@lab.com' },
            data: { password: await hashPassword(password) },
        })
        console.log('PASSWORD_UPDATED: Preview DBのadmin@lab.comを更新しました。')
    } finally {
        await prisma.$disconnect()
    }
}

main().catch((error) => {
    console.error(`\n失敗: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
})
