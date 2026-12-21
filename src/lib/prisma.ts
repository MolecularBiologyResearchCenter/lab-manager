import { PrismaClient } from '@prisma/client'

const globalForPrisma = global as unknown as { prisma: PrismaClient }

function getDatabaseUrl() {
    const databaseUrl = process.env.DATABASE_URL
    if (!databaseUrl) return databaseUrl

    try {
        const url = new URL(databaseUrl)
        // Vercel serverless instances must not each open the default Prisma pool.
        // The production database pool is limited, so keep one connection per warm instance.
        if (!url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', '1')
        if (!url.searchParams.has('pool_timeout')) url.searchParams.set('pool_timeout', '20')
        return url.toString()
    } catch {
        return databaseUrl
    }
}

const databaseUrl = getDatabaseUrl()

export const prisma: PrismaClient = (globalForPrisma.prisma || new PrismaClient({
    // Query text and parameters are intentionally not printed. The event only
    // exposes safe timing metadata so credentials and personal data stay out of logs.
    ...(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : {}),
    log: [{ emit: 'event', level: 'query' }],
})) as PrismaClient

(prisma as unknown as { $on: (event: 'query', listener: (event: { duration: number }) => void) => void }).$on('query', (event) => {
    console.info(JSON.stringify({
        type: 'lab_manager_prisma_query',
        durationMs: event.duration,
    }))
})

globalForPrisma.prisma = prisma
