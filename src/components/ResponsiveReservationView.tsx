'use client'

import { useEffect, useState, type ComponentProps } from 'react'
import EquipmentListView from '@/components/EquipmentListView'
import ReservationCalendar from '@/components/ReservationCalendar'
import ReservationViewToggle from '@/components/ReservationViewToggle'

type CalendarProps = ComponentProps<typeof ReservationCalendar>
type EquipmentListProps = ComponentProps<typeof EquipmentListView>

interface Props {
    initialView?: 'list' | 'calendar'
    equipmentList: EquipmentListProps['equipmentList']
    currentUser: CalendarProps['currentUser']
    reservations: CalendarProps['reservations']
    equipmentReservations: EquipmentListProps['reservations']
}

export default function ResponsiveReservationView({ initialView, equipmentList, currentUser, reservations, equipmentReservations }: Props) {
    const [view, setView] = useState<'list' | 'calendar' | null>(initialView ?? null)

    useEffect(() => {
        if (initialView) return

        // Keep this breakpoint in sync with ReservationCalendar's mobile
        // layout (window.innerWidth < 768).
        const updateView = () => setView(window.innerWidth < 768 ? 'list' : 'calendar')
        updateView()
        window.addEventListener('resize', updateView)
        return () => window.removeEventListener('resize', updateView)
    }, [initialView])

    return (
        <>
            {view && <ReservationViewToggle currentView={view} />}
            {view === 'list' ? (
                <EquipmentListView equipmentList={equipmentList} currentUser={currentUser} reservations={equipmentReservations} />
            ) : view === 'calendar' ? (
                <ReservationCalendar reservations={reservations} equipmentList={equipmentList} currentUser={currentUser} />
            ) : (
                <div className="min-h-80" aria-hidden="true" />
            )}
        </>
    )
}

