'use client'

import { getCurrentUserSealImage, getDashboardData, getCurrentUser, uploadSeal } from './actions'
import Link from 'next/link'
import {
    CalendarDays,
    ChevronDown,
    ChevronRight,
    ChevronUp,
    ExternalLink,
    FileCheck,

    FileText,
    FlaskConical,
    Settings,
    Upload,

} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { showError, showInfo, showSuccess } from '@/lib/error-notifier'
import { useUserLanguage } from '@/components/UserLanguageProvider'


export default function HomePage() {
    const router = useRouter()
    const { t, language } = useUserLanguage()
    const [user, setUser] = useState<any>(null)
    const [totalCost, setTotalCost] = useState(0)
    const [annualRegistrationFee, setAnnualRegistrationFee] = useState(0)
    const [todayReservations, setTodayReservations] = useState<any[]>([])
    const [futureReservations, setFutureReservations] = useState<any[]>([])
    const [showFutureReservations, setShowFutureReservations] = useState(false)
    const [showDetails, setShowDetails] = useState(false)
    const [usageLogs, setUsageLogs] = useState<any[]>([])
    const [periodLabel, setPeriodLabel] = useState('')
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        async function loadData() {
            try {
                const currentUser = await getCurrentUser()
                if (!currentUser) {
                    router.push('/login')
                    return
                }
                if (currentUser.role === 'ADMIN') {
                    router.replace('/admin')
                    return
                }
                setUser(currentUser)
                if (currentUser.role === 'CENTER_DIRECTOR') {
                    const sealImage = await getCurrentUserSealImage()
                    setUser({ ...currentUser, sealImage })
                }

                const {
                    upcomingReservations,
                    usageLogs: fetchedUsageLogs,
                    totalCost: fetchedTotalCost,
                    annualRegistrationFee: fetchedAnnualRegistrationFee,
                    fiscalYear,
                    quarterLabel,
                } = await getDashboardData()
                setPeriodLabel(language === 'en' ? `${fiscalYear} ${quarterLabel}` : `${fiscalYear}年 ${quarterLabel}`)

                setUsageLogs(fetchedUsageLogs)
                setTotalCost(fetchedTotalCost)
                setAnnualRegistrationFee(fetchedAnnualRegistrationFee)

                const today = new Date()
                today.setHours(0, 0, 0, 0)
                const tomorrow = new Date(today)
                tomorrow.setDate(tomorrow.getDate() + 1)

                setTodayReservations(upcomingReservations.filter((reservation: any) => {
                    const start = new Date(reservation.startTime)
                    return start >= today && start < tomorrow
                }))
                setFutureReservations(upcomingReservations.filter((reservation: any) => new Date(reservation.startTime) >= tomorrow))
            } catch (err) {
                console.error('Failed to load dashboard data:', err)
                setError((err as Error).message)
            }
        }
        loadData()
    }, [language, router])

    if (error) {
        return (
            <div className="content-wrapper app-page text-center">
                <div className="app-surface mx-auto max-w-lg p-8">
                    <h1 className="text-xl font-bold text-red-600">{t('errorOccurred')}</h1>
                    <p className="mt-2 text-sm text-slate-600">{error}</p>
                    <button onClick={() => window.location.reload()} className="mt-5 rounded-xl bg-blue-700 px-4 py-2 text-sm font-medium text-white">
                        {t('reload')}
                    </button>
                </div>
            </div>
        )
    }

    if (!user) return null

    const hourInJapan = Number(new Intl.DateTimeFormat('en-US', {
        hour: 'numeric',
        hourCycle: 'h23',
        timeZone: 'Asia/Tokyo',
    }).format(new Date()))

    const greeting = hourInJapan >= 5 && hourInJapan < 11
        ? t('greetingMorning')
        : hourInJapan >= 11 && hourInJapan < 18
            ? t('greetingDay')
            : t('greetingEvening')

    const formatTime = (date: string | Date) => new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'ja-JP', {
        timeZone: 'Asia/Tokyo',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).format(new Date(date))

    const formatDate = (date: string | Date) => new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'ja-JP', {
        timeZone: 'Asia/Tokyo',
        month: 'numeric',
        day: 'numeric',
    }).format(new Date(date))

    async function handleSealUpload(file?: File) {
        if (!file) return

        const formData = new FormData()
        formData.append('file', file)

        try {
            showInfo(t('uploadInProgress'))
            await uploadSeal(formData)
            const currentUser = await getCurrentUser()
            const sealImage = await getCurrentUserSealImage()
            setUser(currentUser ? { ...currentUser, sealImage } : null)
            router.refresh()
            showSuccess(t('sealRegistered'))
        } catch (error) {
            showError(t('uploadFailed') + (error as Error).message)
        }
    }

    const menuItems = [
        { href: '/reservations', label: t('equipmentReservation'), description: t('todaySchedule'), icon: CalendarDays },
        { href: '/reagents', label: t('paidServices'), description: t('recordUsage'), icon: FlaskConical },
        { href: '/invoices', label: t('invoices'), description: t('checkInvoice'), icon: FileText },
    ]

    return (
        <div className="content-wrapper app-page">
            <div className="mb-6">
                <h1 className="app-page-title">{greeting}{language === 'en' ? ', ' : '、'}{user.name}{language === 'en' ? '' : 'さん'}</h1>
                <p className="app-page-description">{t('todaySchedule')}</p>
            </div>

            <div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
                <section className="app-surface p-5 md:p-6">
                    <div className="mb-3 flex items-center justify-between gap-3">
                        <h2 className="font-semibold text-slate-800">{t('todaysReservations')}</h2>
                        <Link href="/reservations?view=calendar" className="text-xs font-medium text-blue-700 hover:underline">
                            {t('seeAll')}
                        </Link>
                    </div>

                    {todayReservations.length === 0 ? (
                        <div className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
                            {t('noTodaysReservations')}
                        </div>
                    ) : (
                        <div className="divide-y divide-slate-100">
                            {todayReservations.map((reservation) => (
                                <div key={reservation.id} className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-3 py-3">
                                    <span className="font-semibold text-blue-700">{formatTime(reservation.startTime)}</span>
                                    <div className="min-w-0">
                                        <p className="truncate text-sm font-medium text-slate-800">{reservation.equipment.name}</p>
                                        <p className="mt-0.5 text-xs text-slate-500">{formatTime(reservation.startTime)}–{formatTime(reservation.endTime)}</p>
                                    </div>
                                    <ChevronRight className="h-4 w-4 text-slate-400" />
                                </div>
                            ))}
                        </div>
                    )}

                    <div className="mt-4 border-t border-slate-100 pt-4">
                        <button
                            type="button"
                            onClick={() => setShowFutureReservations(!showFutureReservations)}
                            className="flex min-h-10 w-full items-center justify-between rounded-lg px-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
                            aria-expanded={showFutureReservations}
                        >
                            <span>{t('futureReservations')}</span>
                            <span className="flex items-center gap-2 text-xs text-slate-500">
                                {futureReservations.length}{language === 'en' ? ` ${t('itemsCount')}` : t('itemsCount')}
                                {showFutureReservations ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                            </span>
                        </button>
                        {showFutureReservations && (
                            <div className="mt-2 divide-y divide-slate-100">
                                {futureReservations.length === 0 ? (
                                    <p className="py-4 text-center text-sm text-slate-500">{t('noReservations')}</p>
                                ) : futureReservations.map((reservation) => (
                                    <div key={reservation.id} className="grid grid-cols-[4rem_1fr_auto] gap-3 px-2 py-3 text-sm">
                                        <span className="text-slate-500">{formatDate(reservation.startTime)}</span>
                                        <span className="truncate font-medium text-slate-700">{reservation.equipment.name}</span>
                                        <span className="text-slate-500">{formatTime(reservation.startTime)}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </section>

                <section className="app-surface p-5 md:p-6">
                    <div className="flex items-start justify-between gap-3">
                        <div>
                            <h2 className="font-semibold text-slate-800">{t('currentPeriodCost')}</h2>
                            <p className="mt-1 text-xs text-slate-500">{periodLabel}</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowDetails(!showDetails)}
                            className="flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-medium text-blue-700 hover:bg-blue-50"
                            aria-expanded={showDetails}
                        >
                            {t('breakdown')}
                            {showDetails ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </button>
                    </div>
                    <p className="mt-5 text-3xl font-bold tracking-tight text-slate-800 md:text-4xl">{language === 'en' ? '¥' : ''}{totalCost.toLocaleString()}{language === 'en' ? '' : t('currency')}</p>

                    {showDetails && (
                        <div className="mt-5 border-t border-slate-100 pt-3">
                            {usageLogs.length === 0 && annualRegistrationFee === 0 ? (
                                <p className="py-3 text-center text-sm text-slate-500">{t('noUsageHistory')}</p>
                            ) : (
                                <div className="max-h-[320px] overflow-y-auto divide-y divide-slate-100">
                                    {annualRegistrationFee > 0 && (
                                        <div className="grid grid-cols-[4.5rem_1fr_auto] gap-2 py-2 text-xs">
                                            <span className="text-slate-500">—</span>
                                            <span className="truncate text-slate-700">{t('annualRegistrationFee')}</span>
                                            <span className="font-medium text-slate-700">{language === 'en' ? '¥' : ''}{annualRegistrationFee.toLocaleString()}{language === 'en' ? '' : t('currency')}</span>
                                        </div>
                                    )}
                                    {usageLogs.map((log: any) => (
                                        <div key={log.id} className="grid grid-cols-[4.5rem_1fr_auto] gap-2 py-2 text-xs">
                                            <span className="text-slate-500">{formatDate(log.date)}</span>
                                            <span className="truncate text-slate-700">{log.reagent.name}</span>
                                            <span className="font-medium text-slate-700">{language === 'en' ? '¥' : ''}{log.totalCost.toLocaleString()}{language === 'en' ? '' : t('currency')}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </section>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {menuItems.map(({ href, label, description, icon: Icon }) => (
                    <Link key={href} href={href} className="app-surface group flex min-h-24 items-center gap-4 p-4 transition hover:-translate-y-0.5 hover:shadow-md">
                        <span className="grid h-11 w-11 flex-shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">
                            <Icon className="h-5 w-5" />
                        </span>
                        <span className="min-w-0">
                            <span className="block text-sm font-semibold text-slate-800">{label}</span>
                            <span className="mt-1 block text-xs text-slate-500">{description}</span>
                        </span>
                    </Link>
                ))}
                <a href="https://www.med.kitasato-u.ac.jp/lab/dnalab/home/" target="_blank" rel="noopener noreferrer" className="app-surface group flex min-h-24 items-center gap-4 p-4 transition hover:-translate-y-0.5 hover:shadow-md">
                    <span className="grid h-11 w-11 flex-shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">
                        <ExternalLink className="h-5 w-5" />
                    </span>
                    <span>
                        <span className="block text-sm font-semibold text-slate-800">{t('centerWebsite')}</span>
                        <span className="mt-1 block text-xs text-slate-500">{t('openOfficialSite')}</span>
                    </span>
                </a>
            </div>

            {user.role === 'CENTER_DIRECTOR' && (
                <section className="mt-6">
                    <h2 className="mb-3 text-sm font-semibold text-slate-800">{t('directorMenu')}</h2>
                    <div className="grid gap-3 md:grid-cols-2">
                        <Link href="/admin/invoices" className="app-surface flex min-h-20 items-center gap-4 p-4 transition hover:shadow-md">
                            <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-50 text-blue-700"><FileCheck className="h-5 w-5" /></span>
                            <span><strong className="block text-sm font-semibold text-slate-800">{t('invoiceApproval')}</strong><span className="mt-1 block text-xs text-slate-500">{t('approveInvoice')}</span></span>
                        </Link>
                        <label className="app-surface flex min-h-20 cursor-pointer items-center gap-4 p-4 transition hover:shadow-md">
                            <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-50 text-blue-700"><Upload className="h-5 w-5" /></span>
                            <span><strong className="block text-sm font-semibold text-slate-800">{t('registerSeal')}</strong><span className="mt-1 block text-xs text-slate-500">{t('sealImageDescription')}</span></span>
                            <input type="file" accept="image/*" className="hidden" onChange={event => handleSealUpload(event.target.files?.[0])} />
                        </label>
                    </div>
                    {user.sealImage && (
                        <div className="app-surface mt-3 flex items-center gap-4 p-4">
                            {/* Seal images may be stored as data URLs or in external storage. */}
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={user.sealImage} alt={t('currentSealImage')} className="h-14 w-14 object-contain" />
                            <span className="text-sm text-slate-600">{t('currentSealImage')}</span>
                        </div>
                    )}
                </section>
            )}

            {user.role === 'ADMIN' && (
                <Link href="/admin" className="app-surface mt-3 flex min-h-16 items-center gap-4 p-4 transition hover:shadow-md">
                    <span className="grid h-10 w-10 place-items-center rounded-xl bg-slate-100 text-slate-700"><Settings className="h-5 w-5" /></span>
                    <span className="text-sm font-semibold text-slate-800">{t('adminConsole')}</span>
                    <ChevronRight className="ml-auto h-4 w-4 text-slate-400" />
                </Link>
            )}
        </div>
    )
}
