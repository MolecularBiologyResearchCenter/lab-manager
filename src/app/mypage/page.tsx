'use client'

import { getCurrentUser, updateProfile, withdrawCurrentUser } from '@/app/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Building, Mail, Pencil, Phone, Save, Trash2, UserRound, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { showError, showSuccess } from '@/lib/error-notifier'
import { useUserLanguage } from '@/components/UserLanguageProvider'

type UserData = {
    id: string
    name: string
    email: string
    department: string
    laboratory: string
    extension: string | null
    employeeId: string | null
    mailingList: boolean
    role: string
    password?: string
}

export default function MyPage() {
    const router = useRouter()
    const { t } = useUserLanguage()
    const [user, setUser] = useState<UserData | null>(null)
    const [loading, setLoading] = useState(true)
    const [isEditing, setIsEditing] = useState(false)
    const [department, setDepartment] = useState('')
    const [laboratory, setLaboratory] = useState('')
    const [extension, setExtension] = useState('')
    const [mailingList, setMailingList] = useState(false)
    const [withdrawing, setWithdrawing] = useState(false)
    const [showWithdrawalConfirm, setShowWithdrawalConfirm] = useState(false)

    const loadUser = useCallback(async () => {
        try {
            const userData = await getCurrentUser()
            if (!userData) {
                router.push('/login')
                return
            }
            setUser(userData as UserData)
            setDepartment(userData.department || '')
            setLaboratory(userData.laboratory || '')
            setExtension(userData.extension || '')
            setMailingList(userData.mailingList)
        } catch (error) {
            console.error('Failed to load user:', error)
        } finally {
            setLoading(false)
        }
    }, [router])

    useEffect(() => {
        loadUser()
    }, [loadUser])

    function startEditing() {
        if (!user) return
        setDepartment(user.department || '')
        setLaboratory(user.laboratory || '')
        setExtension(user.extension || '')
        setMailingList(user.mailingList)
        setIsEditing(true)
    }

    function cancelEditing() {
        setIsEditing(false)
        if (!user) return
        setDepartment(user.department || '')
        setLaboratory(user.laboratory || '')
        setExtension(user.extension || '')
        setMailingList(user.mailingList)
    }

    async function handleSaveProfile() {
        if (!user) return
        try {
            await updateProfile(user.id, { department, laboratory, extension, mailingList })
            showSuccess(t('recorded'))
            setIsEditing(false)
            await loadUser()
            router.refresh()
        } catch (error) {
            showError('更新に失敗しました: ' + (error as Error).message)
        }
    }

    async function handleWithdraw() {
        if (withdrawing) return
        setShowWithdrawalConfirm(false)
        setWithdrawing(true)
        try {
            await withdrawCurrentUser()
            showSuccess(t('withdrawalAccepted'))
            router.replace('/login')
        } catch (error) {
            showError(t('withdrawalFailed') + (error as Error).message)
            setWithdrawing(false)
        }
    }

    if (loading) return <div className="content-wrapper app-page text-center text-sm text-slate-500">Loading...</div>
    if (!user) return null

    const departments = ['医学部', '医療衛生学部', '理学部', '海洋生命学部', '獣医学部', '未来工学部', '薬学部', '一般教育学部', 'KMC', '新潟', 'その他']

    return (
        <div className="content-wrapper app-page">
            <div className="app-page-header">
                <div>
                    <h1 className="app-page-title">{t('myPage')}</h1>
                    <p className="app-page-description">{t('profileSettings')}</p>
                </div>
                {!isEditing && (
                    <Button variant="outline" onClick={startEditing} className="h-10 rounded-xl border-slate-300 bg-white px-4 text-slate-700">
                        <Pencil className="h-4 w-4" />
                        {t('details')}
                    </Button>
                )}
            </div>

            <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
                <section className="app-surface p-6 text-center">
                    <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-blue-50 text-blue-700">
                        <UserRound className="h-9 w-9" />
                    </div>
                    <h2 className="mt-4 text-lg font-semibold text-slate-800">{user.name}</h2>
                    <p className="mt-1 text-xs text-slate-500">{user.role === 'ADMIN' ? t('roleAdmin') : user.role === 'CENTER_DIRECTOR' ? t('roleCenterDirector') : t('roleUser')}</p>
                </section>

                <section className="app-surface divide-y divide-slate-100 px-5 md:px-6">
                    <div className="grid gap-2 py-5 md:grid-cols-[9rem_1fr] md:items-center">
                        <span className="app-label flex items-center gap-2"><Building className="h-4 w-4 text-slate-400" />{t('department')}</span>
                        {isEditing ? (
                            <Select value={department} onValueChange={setDepartment}>
                                <SelectTrigger className="h-11 rounded-xl border-slate-300"><SelectValue placeholder={t('department')} /></SelectTrigger>
                                <SelectContent side="bottom" sideOffset={5} align="start" avoidCollisions={false} className="bg-white">
                                    {departments.map(item => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        ) : <strong className="text-sm font-medium text-slate-800">{user.department || t('notRegistered')}</strong>}
                    </div>

                    <div className="grid gap-2 py-5 md:grid-cols-[9rem_1fr] md:items-center">
                        <span className="app-label">{t('laboratory')}</span>
                        {isEditing ? <Input value={laboratory} onChange={e => setLaboratory(e.target.value)} placeholder={t('laboratory')} className="h-11 rounded-xl border-slate-300" /> : <strong className="text-sm font-medium text-slate-800">{user.laboratory || t('notRegistered')}</strong>}
                    </div>

                    <div className="grid gap-2 py-5 md:grid-cols-[9rem_1fr] md:items-center">
                        <span className="app-label flex items-center gap-2"><Phone className="h-4 w-4 text-slate-400" />{t('extension')}</span>
                        {isEditing ? <Input value={extension} onChange={e => setExtension(e.target.value)} placeholder={t('extension')} className="h-11 rounded-xl border-slate-300" /> : <strong className="text-sm font-medium text-slate-800">{user.extension || t('notRegistered')}</strong>}
                    </div>

                    <div className="grid gap-2 py-5 md:grid-cols-[9rem_1fr] md:items-center">
                        <span className="app-label flex items-center gap-2"><Mail className="h-4 w-4 text-slate-400" />{t('email')}</span>
                        <strong className="break-all text-sm font-medium text-slate-800">{user.email}</strong>
                    </div>

                    <div className="grid gap-2 py-5 md:grid-cols-[9rem_1fr] md:items-center">
                        <span className="app-label">{t('employeeId')}</span>
                        <strong className="text-sm font-medium text-slate-800">{user.employeeId || t('notRegistered')}</strong>
                    </div>

                    <div className="grid gap-3 py-5 md:grid-cols-[9rem_1fr] md:items-center">
                        <span className="app-label">{t('mailingList')}</span>
                        {isEditing ? (
                            <div className="flex flex-wrap items-center gap-5">
                                <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                                    <input
                                        type="radio"
                                        name="mypage-mailing-list"
                                        checked={mailingList}
                                        onChange={() => setMailingList(true)}
                                        className="h-4 w-4 accent-blue-700"
                                    />
                                    {t('joined')}
                                </label>
                                <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                                    <input
                                        type="radio"
                                        name="mypage-mailing-list"
                                        checked={!mailingList}
                                        onChange={() => setMailingList(false)}
                                        className="h-4 w-4 accent-blue-700"
                                    />
                                    {t('notJoined')}
                                </label>
                            </div>
                        ) : <strong className="text-sm font-medium text-slate-800">{user.mailingList ? t('joined') : t('notJoined')}</strong>}
                    </div>

                    {isEditing && (
                        <div className="flex justify-end gap-2 py-4">
                            <Button variant="outline" onClick={cancelEditing} className="rounded-xl border-slate-300"><X className="h-4 w-4" />{t('cancel')}</Button>
                            <Button onClick={handleSaveProfile} className="rounded-xl bg-blue-700 text-white hover:bg-blue-800"><Save className="h-4 w-4" />{t('save')}</Button>
                        </div>
                    )}
                </section>
            </div>

            {user.role === 'USER' && (
                <section className="mt-8 rounded-2xl border border-red-200 bg-red-50 p-5">
                    <h2 className="text-base font-semibold text-red-900">{t('withdrawal')}</h2>
                    <p className="mt-2 text-sm leading-6 text-red-800">{t('withdrawalDescription')}</p>
                    <Button type="button" variant="destructive" disabled={withdrawing} onClick={() => setShowWithdrawalConfirm(true)} className="mt-4 min-h-11 min-w-36 rounded-xl border border-red-800 !bg-red-700 px-5 font-semibold !text-white shadow-sm hover:!bg-red-800 focus-visible:ring-red-700">
                        <Trash2 className="h-4 w-4" />
                        {withdrawing ? t('withdrawalInProgress') : t('withdraw')}
                    </Button>
                </section>
            )}

            {showWithdrawalConfirm && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="presentation">
                    <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="withdrawal-confirm-title">
                        <h2 id="withdrawal-confirm-title" className="text-xl font-bold text-slate-900">{t('withdrawalConfirmTitle')}</h2>
                        <p className="mt-4 text-base leading-7 text-slate-700">{t('withdrawalConfirmMessage')}</p>
                        <div className="mt-6 flex justify-end gap-3">
                            <Button type="button" variant="outline" onClick={() => setShowWithdrawalConfirm(false)} className="rounded-xl border-slate-300 px-5">
                                {t('cancel')}
                            </Button>
                            <Button type="button" variant="destructive" onClick={handleWithdraw} className="rounded-xl border border-red-800 !bg-red-700 px-5 font-semibold !text-white hover:!bg-red-800">
                                {t('withdraw')}
                            </Button>
                        </div>
                    </div>
                </div>
            )}

        </div>
    )
}
