import { prisma } from '@/lib/prisma'

export const INVOICE_SEAL_MODES = ['PAUSED', 'ENABLED'] as const
export type InvoiceSealMode = typeof INVOICE_SEAL_MODES[number]
export const DEFAULT_INVOICE_SEAL_MODE: InvoiceSealMode = 'PAUSED'

export async function getInvoiceSealMode(): Promise<InvoiceSealMode> {
    const setting = await prisma.invoiceSettings.findUnique({ where: { id: 'invoice-settings' }, select: { sealMode: true } })
    return setting?.sealMode === 'ENABLED' ? 'ENABLED' : DEFAULT_INVOICE_SEAL_MODE
}
