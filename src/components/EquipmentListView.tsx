'use client'
// Last updated: 2025-11-25 09:34

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { createReservation } from '@/app/actions'
import { showError, showSuccess } from '@/lib/error-notifier'
import { useRouter } from 'next/navigation'
import { useUserLanguage } from '@/components/UserLanguageProvider'
import ProcessingOverlay from '@/components/ProcessingOverlay'
import { isBeforeLabOperationStart, LAB_OPERATION_NOTICE } from '@/lib/lab-operation-policy'

interface Equipment {
    id: string
    name: string
    description?: string | null
    icon?: string | null
}

interface User {
    id: string
    name: string
    extension?: string
}

interface EquipmentListViewProps {
    equipmentList: Equipment[]
    currentUser: User
    reservations: any[]
}

export default function EquipmentListView({ equipmentList, currentUser, reservations }: EquipmentListViewProps) {
    const router = useRouter()
    const { t } = useUserLanguage()
    const displayEquipmentName = (name: string) => t('equipmentList') === 'Equipment List' && name.includes('安キャビ') ? 'Biosafety Cabinet' : name
    const [selectedEquipment, setSelectedEquipment] = useState<string | null>(null)
    const [isDialogOpen, setIsDialogOpen] = useState(false)
    const [startTime, setStartTime] = useState<Date | null>(null)
    const [endTime, setEndTime] = useState<Date | null>(null)
    const [phoneNumber, setPhoneNumber] = useState<string>('')
    const [submitting, setSubmitting] = useState(false)

    const handleOpenDialog = (equipmentId: string) => {
        setSelectedEquipment(equipmentId)
        // Set default times: now to 1 hour from now
        const now = new Date()
        const oneHourLater = new Date(now.getTime() + 60 * 60 * 1000)
        setStartTime(now)
        setEndTime(oneHourLater)
        setPhoneNumber(currentUser.extension || '')
        setIsDialogOpen(true)
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()

        if (!selectedEquipment || !startTime || !endTime) {
            showError(t('completeFields'))
            return
        }
        if (isBeforeLabOperationStart(startTime)) {
            // Close the reservation dialog before showing the global notice.
            // Keeping it mounted underneath lets a mobile tap on OK fall
            // through and submit the same pre-launch reservation again.
            setIsDialogOpen(false)
            showError(LAB_OPERATION_NOTICE)
            return
        }

        setSubmitting(true)
        try {
            const result = await createReservation(selectedEquipment, currentUser.id, startTime, endTime, phoneNumber, crypto.randomUUID())
            if (!result.success) {
                showError(t('bookingFailed') + ': ' + result.error)
                return
            }
            showSuccess(t('bookingCompleted'))
            setIsDialogOpen(false)
            router.refresh()
        } catch {
            showError(t('bookingFailed'))
        } finally {
            setSubmitting(false)
        }
    }

    const isEquipmentAvailable = (equipmentId: string) => {
        const now = new Date()
        const equipmentReservations = reservations.filter(r => r.equipmentId === equipmentId)

        return !equipmentReservations.some(r => {
            const start = new Date(r.startTime)
            const end = new Date(r.endTime)
            return now >= start && now < end
        })
    }

    return (
        <div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                {equipmentList.map((equipment) => {
                    // Use icon from database, or fallback to default
                    const imagePath = equipment.icon || '/icons-blue/3500xL.jpg'

                    const isAvailable = isEquipmentAvailable(equipment.id)

                    return (
                        <div
                            key={equipment.id}
                            className="app-surface flex min-w-0 flex-col justify-between p-3 transition-shadow hover:shadow-md"
                        >
                            <div>
                                {/* Left: Icon */}
                                <div className="mb-3 grid h-16 place-items-center rounded-xl bg-slate-50 md:h-20">
                                    {/* Equipment icons may be configured with external storage URLs. */}
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                        src={imagePath}
                                        alt={equipment.name}
                                        className="h-14 w-14 object-contain mix-blend-multiply md:h-16 md:w-16"
                                    />
                                </div>

                                <div className="min-w-0">
                                    <h3 className="w-full truncate text-sm font-semibold leading-tight text-slate-800 md:text-base">
                                        {displayEquipmentName(equipment.name)}
                                    </h3>

                                    <div className="mt-2 flex min-h-5 items-center">
                                        {isAvailable ? (
                                            <div className="flex items-center whitespace-nowrap text-xs font-medium text-slate-600">
                                                <div
                                                    className="rounded-full"
                                                    style={{ width: '16px', height: '16px', minWidth: '16px', marginRight: '0.7rem', backgroundColor: '#22c55e' }}
                                                ></div>
                                                {t('available')}
                                            </div>
                                        ) : (
                                            <div className="flex items-center whitespace-nowrap text-xs font-medium text-slate-600">
                                                <div
                                                    className="rounded-full"
                                                    style={{ width: '16px', height: '16px', minWidth: '16px', marginRight: '0.7rem', backgroundColor: '#ef4444' }}
                                                ></div>
                                                {t('inUse')}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Reserve Button - Bottom */}
                            <div className="mt-4">
                                <Button
                                    onClick={() => handleOpenDialog(equipment.id)}
                                    className="h-10 w-full rounded-xl bg-blue-700 text-sm font-semibold text-white hover:bg-blue-800"
                                >
                                    {t('booking')}
                                </Button>
                            </div>
                        </div>
                    )
                })}
            </div>

            <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
                <DialogContent className="max-w-sm rounded-2xl border border-slate-200 bg-white shadow-xl">
                    <DialogHeader>
                        <DialogTitle>{t('newReservation')}</DialogTitle>
                    </DialogHeader>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="space-y-2">
                            <Label>{t('booker')}</Label>
                            <div className="p-2 bg-gray-50 rounded border border-gray-200 text-gray-700">
                                {currentUser.name}
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label>{t('equipmentList')}</Label>
                            <Select onValueChange={setSelectedEquipment} value={selectedEquipment || undefined} required>
                                <SelectTrigger>
                                    <SelectValue placeholder={t('chooseEquipment')} />
                                </SelectTrigger>
                                <SelectContent side="bottom" sideOffset={5} align="start" avoidCollisions={false} style={{ maxHeight: '400px', backgroundColor: 'white' }}>
                                    {equipmentList.map((eq) => (
                                        <SelectItem key={eq.id} value={eq.id} style={{ padding: '0.625rem 0.75rem', minHeight: '40px', display: 'flex', alignItems: 'center' }}>
                                            {displayEquipmentName(eq.name)}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        <div className="space-y-4">
                            <div>
                                <Label className="text-base">{t('startDateTime')}</Label>
                                <input
                                    type="datetime-local"
                                    value={startTime ? new Date(startTime.getTime() - startTime.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''}
                                    onChange={(e) => setStartTime(e.target.value ? new Date(e.target.value) : null)}
                                    className="w-full p-2 border border-gray-300 rounded-md focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                                    style={{ fontSize: '1rem', height: '2.5rem' }}
                                    required
                                />
                            </div>
                            <div>
                                <Label className="text-base">{t('endDateTime')}</Label>
                                <input
                                    type="datetime-local"
                                    value={endTime ? new Date(endTime.getTime() - endTime.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''}
                                    onChange={(e) => setEndTime(e.target.value ? new Date(e.target.value) : null)}
                                    className="w-full p-2 border border-gray-300 rounded-md focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                                    style={{ fontSize: '1rem', height: '2.5rem' }}
                                    required
                                />
                            </div>
                        </div>

                        <div className="flex gap-2">
                            <Button type="submit" disabled={submitting} className="h-11 flex-1 rounded-xl bg-blue-700 font-semibold text-white hover:bg-blue-800">
                                {t('book')}
                            </Button>
                        </div>
                    </form>
                </DialogContent>
            </Dialog>
            {submitting && <ProcessingOverlay />}
        </div>
    )
}
