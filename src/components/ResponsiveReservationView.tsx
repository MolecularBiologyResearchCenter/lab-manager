'use client'

import { type ComponentProps } from 'react'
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
    const view = initialView ?? 'list'

    return (
        <>
            <ReservationViewToggle currentView={view} />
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

