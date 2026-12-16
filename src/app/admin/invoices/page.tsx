import { getCurrentUser } from '@/app/actions'
import { prisma } from '@/lib/prisma'
import { getAnnualRegistrationFee, getCurrentQuarter, getPeriodKey, getQuarterDates, getTokyoDateParts, parsePeriodKey } from '@/lib/invoice'
import { redirect } from 'next/navigation'
import InvoiceManager from './InvoiceManager'
import { performanceTrace } from '@/lib/performance'
import { getInvoiceSealMode } from '@/lib/invoice-settings'

export default async function AdminInvoicesPage(props: { searchParams: Promise<{ period?: string }> }) {
    const trace = performanceTrace('page.admin.invoices')
    const searchParams = await props.searchParams
    const user = await trace.measure('auth', getCurrentUser)
    if (!user || (user.role !== 'ADMIN' && user.role !== 'CENTER_DIRECTOR')) redirect('/')

    const now = new Date()
    const todayTokyo = getTokyoDateParts(now)
    const currentPeriodKey = getPeriodKey(todayTokyo.year, getCurrentQuarter(now))
    const [invoiceRows, usageYears, reservationYears, sealMode] = await Promise.all([
        prisma.invoice.findMany({ select: { id: true, userId: true, fiscalYear: true, quarter: true, invoiceNumber: true, totalAmount: true, status: true, sealedAt: true, sealedBy: true, userNameSnapshot: true, userDepartmentSnapshot: true, userLaboratorySnapshot: true, user: { select: { name: true, department: true, laboratory: true } } }, orderBy: [{ fiscalYear: 'desc' }, { quarter: 'desc' }] }),
        prisma.usageLog.findMany({ select: { date: true }, distinct: ['date'] }),
        prisma.reservation.findMany({ select: { startTime: true }, distinct: ['startTime'] }),
        getInvoiceSealMode(),
    ])
    const invoices = invoiceRows.map((invoice) => ({ ...invoice, user: { name: invoice.user?.name ?? invoice.userNameSnapshot ?? '削除済み利用者', department: invoice.user?.department ?? invoice.userDepartmentSnapshot, laboratory: invoice.user?.laboratory ?? invoice.userLaboratorySnapshot } }))
    const years = new Set<number>([todayTokyo.year])
    invoices.forEach((invoice) => years.add(invoice.fiscalYear))
    usageYears.forEach(({ date }) => years.add(getTokyoDateParts(date).year))
    reservationYears.forEach(({ startTime }) => years.add(getTokyoDateParts(startTime).year))
    const periods = [...years]
        .sort((a, b) => a - b)
        .flatMap((year) => [1, 2, 3].map((quarter) => ({ key: getPeriodKey(year, quarter), year, quarter })))
        .slice(-6)
    const requested = parsePeriodKey(searchParams.period ?? '')
    const selectedPeriod = requested && periods.some((period) => period.key === getPeriodKey(requested.year, requested.quarter))
        ? { key: getPeriodKey(requested.year, requested.quarter), year: requested.year, quarter: requested.quarter }
        : periods.find((period) => period.key === currentPeriodKey) ?? periods[periods.length - 1]
    const { start, end } = getQuarterDates(selectedPeriod.year, selectedPeriod.quarter)
    const [usageLogRows, reservationRows, activeUsers] = await trace.measure('prismaQuery', () => Promise.all([
        prisma.usageLog.findMany({ where: { date: { gte: start, lt: end } }, select: { id: true, date: true, quantity: true, totalCost: true, userNameSnapshot: true, user: { select: { id: true, name: true, role: true } }, reagent: { select: { name: true } } }, orderBy: { date: 'desc' } }),
        prisma.reservation.findMany({ where: { startTime: { lt: end }, endTime: { gt: start } }, select: { id: true, startTime: true, endTime: true, status: true, userNameSnapshot: true, user: { select: { name: true } }, equipment: { select: { name: true } } }, orderBy: { startTime: 'desc' } }),
        prisma.user.findMany({ where: { role: 'USER', enrollmentStatus: 'ACTIVE' }, select: { id: true, affiliationType: true, createdAt: true } }),
    ]))
    const usageLogs = usageLogRows.map((log) => ({ ...log, user: log.user ?? { id: '', name: log.userNameSnapshot ?? '削除済み利用者', role: 'DELETED' } }))
    const reservations = reservationRows.map((reservation) => ({ ...reservation, user: reservation.user ?? { name: reservation.userNameSnapshot ?? '削除済み利用者' } }))
    const eligibleUsageUserIds = [...new Set(usageLogs.filter((log) => log.user.role === 'USER').map((log) => log.user.id).filter(Boolean))]
    const annualFeeUserIds = activeUsers.filter((user) => getAnnualRegistrationFee(user.affiliationType, user.createdAt, selectedPeriod.year, selectedPeriod.quarter) > 0).map((user) => user.id)
    const generationTargetUserIds = [...new Set([...eligibleUsageUserIds, ...annualFeeUserIds])]
    const generationComplete = generationTargetUserIds.length > 0 && generationTargetUserIds.every((userId) => invoices.some((invoice) => invoice.userId === userId && invoice.fiscalYear === selectedPeriod.year && invoice.quarter === selectedPeriod.quarter))
    trace.finish()
    return <InvoiceManager invoices={invoices} periods={periods} selectedPeriod={selectedPeriod} usageLogs={usageLogs} reservations={reservations} canGenerate={user.role === 'ADMIN' || user.role === 'CENTER_DIRECTOR'} canBulkSeal={user.role === 'CENTER_DIRECTOR'} canBulkDownload={user.role === 'ADMIN'} generationComplete={generationComplete} hasGenerationTargets={generationTargetUserIds.length > 0} sealMode={sealMode} canChangeSealMode={user.role === 'ADMIN'} />
}
