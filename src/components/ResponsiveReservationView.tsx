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

        // Some mobile browsers report a layout viewport wider than 767px.
        // Treat touch devices as mobile too so the equipment list remains the
        // practical default on phones and tablets.
        const mediaQuery = window.matchMedia('(max-width: 1023px), (pointer: coarse)')
        const updateView = () => setView(mediaQuery.matches ? 'list' : 'calendar')
        updateView()
        mediaQuery.addEventListener('change', updateView)
        return () => mediaQuery.removeEventListener('change', updateView)
    }, [initialView])

    return (
        <>
            <ReservationViewToggle currentView={view ?? 'list'} />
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

