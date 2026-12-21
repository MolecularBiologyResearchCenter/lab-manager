'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { logReagentUsage } from '@/app/actions'
import { useRouter } from 'next/navigation'
import { showError, showSuccess } from '@/lib/error-notifier'
import { useUserLanguage } from '@/components/UserLanguageProvider'
import { isBeforeLabOperationStart, LAB_OPERATION_NOTICE } from '@/lib/lab-operation-policy'

interface Reagent {
    id: string
    name: string
    unitPrice: number
    stock: number | null
}

interface User {
    id: string
    name: string
    role: string
}

interface Props {
    reagents: Reagent[]
    currentUser: User
}

export default function ReagentLogger({ reagents, currentUser }: Props) {
    const [selectedReagent, setSelectedReagent] = useState<string>('')
    const [quantity, setQuantity] = useState<number>(1)
    const router = useRouter()
    const { t } = useUserLanguage()
    const displayReagentName = (name: string) => {
        if (t('services') === 'Services') {
            if (/tapestation 消耗品/i.test(name)) return name.replace(/tapestation 消耗品/i, 'TapeStation Supplies')
            if (name.includes('シーケンサー')) return name.replace('シーケンサー', 'Sequencer')
            if (name.includes('外注用')) return name.replace('外注用', 'External use')
        }
        return name
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!selectedReagent) return
        if (isBeforeLabOperationStart()) {
            showError(LAB_OPERATION_NOTICE)
            return
        }

        try {
            await logReagentUsage(currentUser.id, selectedReagent, quantity)
            showSuccess(t('recorded'))
            router.refresh()
            // Reset form
            setQuantity(1)
            setSelectedReagent('')
        } catch (error) {
            const message = (error as Error).message
            showError(t('recordFailed') + message)
        }
    }

    const currentReagent = reagents.find(r => r.id === selectedReagent)

    return (
        <section className="app-surface mx-auto max-w-lg overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-4 md:px-6">
                <h2 className="font-semibold text-slate-800">{t('newUsageRecord')}</h2>
                <p className="mt-1 text-xs text-slate-500">{t('user')}：{currentUser.name}</p>
            </div>
            <form onSubmit={handleSubmit}>
                <div className="space-y-5 px-5 py-5 md:px-6">
                    <div className="space-y-2">
                        <Label className="app-label">{t('serviceOrReagent')}</Label>
                        <Select onValueChange={setSelectedReagent} value={selectedReagent} required>
                            <SelectTrigger className="h-11 rounded-xl border-slate-300 bg-white text-base">
                            <SelectValue placeholder={t('choose')} />
                            </SelectTrigger>
                            <SelectContent side="bottom" sideOffset={5} align="start" avoidCollisions={false} className="max-h-[400px] bg-white">
                                {reagents.map((r) => (
                                    <SelectItem key={r.id} value={r.id} className="min-h-10 px-3 py-2 text-base">
                                        {displayReagentName(r.name)} (¥{r.unitPrice})
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="space-y-2">
                        <Label className="app-label">{t('quantity')}</Label>
                        <Input
                            type="number"
                            min="1"
                            value={quantity}
                            onChange={(e) => setQuantity(parseInt(e.target.value))}
                            required
                            className="h-11 w-full rounded-xl border-slate-300 bg-white text-base"
                        />
                        {currentReagent && (
                            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4">
                                <span className="text-sm text-slate-500">{t('total')}</span>
                                <strong className="text-xl font-semibold text-slate-800">¥{(currentReagent.unitPrice * quantity).toLocaleString()}</strong>
                            </div>
                        )}
                    </div>
                    <Button type="submit" className="h-12 w-full rounded-xl bg-blue-700 text-base font-semibold text-white hover:bg-blue-800">{t('record')}</Button>
                </div>
            </form>
        </section>
    )
}
