'use client'

import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { ArrowLeft, Download, KeyRound, Trash2 } from 'lucide-react'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import { adminSetUserPassword, deleteUser, updateUserProfileByAdmin } from '@/app/actions'
import { showError, showSuccess } from '@/lib/error-notifier'
import { useRouter } from 'next/navigation'
import { useState, useEffect } from 'react'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Pencil } from 'lucide-react'
import { ApiClientError, formatApiError, readApiError } from '@/lib/api-client'
import { affiliationLabels, enrollmentStatusLabels, AFFILIATION_TYPES, ENROLLMENT_STATUSES } from '@/lib/user-lifecycle'

interface User {
    id: string
    name: string
    email: string
    employeeId: string | null
    mailingList: boolean
    registrationType: string
    guestInstitution: string | null
    guestPurpose: string | null
    guestHostName: string | null
    guestValidUntil: Date | string | null
    guestApproved: boolean
    affiliationType: string
    enrollmentStatus: string
    role: string
    department: string | null
    laboratory: string | null
    extension: string | null
    createdAt: Date
    affiliationChanges?: Array<{ id: string; previousType: string; nextType: string; effectiveFrom: Date; changedByName: string; changedAt: Date }>
}

const roleLabels: Record<string, string> = {
    ADMIN: '管理者',
    CENTER_DIRECTOR: 'センター長',
    USER: '一般利用者',
}

export default function UsersPage() {
    const router = useRouter()
    const [users, setUsers] = useState<User[]>([])
    const [loading, setLoading] = useState(true)

    // Delete dialog state
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
    const [userToDelete, setUserToDelete] = useState<{ id: string; name: string; email: string } | null>(null)
    const [deleteNameConfirmation, setDeleteNameConfirmation] = useState('')

    // Edit dialog state
    const [editDialogOpen, setEditDialogOpen] = useState(false)
    const [userToEdit, setUserToEdit] = useState<User | null>(null)
    const [selectedRole, setSelectedRole] = useState<string>('USER')
    const [employeeId, setEmployeeId] = useState('')
    const [mailingList, setMailingList] = useState(false)
    const [selectedAffiliationType, setSelectedAffiliationType] = useState('FACULTY_STAFF')
    const [selectedEnrollmentStatus, setSelectedEnrollmentStatus] = useState('ACTIVE')
    const [guestApproved, setGuestApproved] = useState(false)
    const [search, setSearch] = useState('')
    const [affiliationFilter, setAffiliationFilter] = useState('ALL')
    const [statusFilter, setStatusFilter] = useState('ALL')
    const [csvDialogOpen, setCsvDialogOpen] = useState(false)
    const [csvStartNo, setCsvStartNo] = useState('1')
    const [csvEndNo, setCsvEndNo] = useState('')
    const [csvError, setCsvError] = useState('')
    const [resetDialogOpen, setResetDialogOpen] = useState(false)
    const [userToReset, setUserToReset] = useState<User | null>(null)
    const [resetPassword, setResetPassword] = useState<string | null>(null)
    const [resetPasswordCopied, setResetPasswordCopied] = useState(false)
    const [resetting, setResetting] = useState(false)

    useEffect(() => {
        fetchUsers()
    }, [])

    const fetchUsers = async () => {
        try {
            const response = await fetch('/api/users')
            if (!response.ok) {
                const apiError = await readApiError(response, '利用者一覧を取得できませんでした。')
                console.error('利用者一覧の取得に失敗しました。', apiError)
                showError(formatApiError(apiError))
                return
            }
            const data = await response.json()
            setUsers(data)
        } catch (error) {
            console.error('Failed to fetch users:', error)
            const apiError = new ApiClientError({
                error: '利用者一覧を取得できませんでした。',
                guidance: 'ネットワーク接続を確認して、もう一度お試しください。',
                requestId: '問い合わせ番号を取得できませんでした',
            })
            showError(formatApiError(apiError))
        } finally {
            setLoading(false)
        }
    }

    const openDeleteDialog = (e: React.MouseEvent, user: User) => {
        e.preventDefault()
        e.stopPropagation()
        setUserToDelete({ id: user.id, name: user.name, email: user.email })
        setDeleteNameConfirmation('')
        setDeleteDialogOpen(true)
    }

    const openEditDialog = (e: React.MouseEvent, user: User) => {
        e.preventDefault()
        e.stopPropagation()
        setUserToEdit(user)
        setSelectedRole(user.role)
        setEmployeeId(user.employeeId || '')
        setMailingList(user.mailingList)
        setSelectedAffiliationType(user.affiliationType)
        setSelectedEnrollmentStatus(user.enrollmentStatus)
        setGuestApproved(user.guestApproved)
        setEditDialogOpen(true)
    }

    const openResetDialog = (e: React.MouseEvent, user: User) => {
        e.preventDefault()
        e.stopPropagation()
        setUserToReset(user)
        setResetPassword(null)
        setResetPasswordCopied(false)
        setResetDialogOpen(true)
    }

    const confirmReset = async () => {
        if (!userToReset) return
        setResetting(true)
        try {
            const result = await adminSetUserPassword(userToReset.id)
            setResetPassword(result.generatedPassword)
        } catch (error) {
            showError('パスワードの再発行に失敗しました: ' + (error as Error).message)
        } finally {
            setResetting(false)
        }
    }

    const confirmDelete = async () => {
        if (!userToDelete || deleteNameConfirmation !== userToDelete.name) return

        try {
            await deleteUser(userToDelete.id)
            showSuccess('ユーザーを削除しました')
            // Refresh the page to show updated list
            router.refresh()
            // Also refetch to update local state
            fetchUsers()
        } catch (error) {
            showError('削除に失敗しました: ' + (error as Error).message)
        }

        setDeleteDialogOpen(false)
        setUserToDelete(null)
        setDeleteNameConfirmation('')
    }

    const confirmUpdate = async () => {
        if (!userToEdit) return

        try {
            await updateUserProfileByAdmin(userToEdit.id, { role: selectedRole, employeeId, mailingList, affiliationType: selectedAffiliationType, enrollmentStatus: selectedEnrollmentStatus, guestApproved })
            showSuccess('利用者情報を更新しました')
            router.refresh()
            fetchUsers()
        } catch (error) {
            showError('更新に失敗しました: ' + (error as Error).message)
        }

        setEditDialogOpen(false)
        setUserToEdit(null)
        setEmployeeId('')
        setMailingList(false)
        setSelectedAffiliationType('FACULTY_STAFF')
        setSelectedEnrollmentStatus('ACTIVE')
        setGuestApproved(false)
    }

    const cancelDelete = () => {
        setDeleteDialogOpen(false)
        setUserToDelete(null)
        setDeleteNameConfirmation('')
    }

    const cancelEdit = () => {
        setEditDialogOpen(false)
        setUserToEdit(null)
    }

    const openCsvDialog = () => {
        setCsvStartNo('1')
        setCsvEndNo(String(Math.min(10, users.length)))
        setCsvError('')
        setCsvDialogOpen(true)
    }

    const filteredUsers = users.filter((user) => {
        const query = search.trim().toLowerCase()
        const matchesSearch = !query || [user.name, user.email, user.employeeId || ''].some((value) => value.toLowerCase().includes(query))
        return matchesSearch && (affiliationFilter === 'ALL' || user.affiliationType === affiliationFilter) && (statusFilter === 'ALL' || user.enrollmentStatus === statusFilter)
    })

    const downloadCsv = async () => {
        const start = Number(csvStartNo)
        const end = Number(csvEndNo)
        if (!/^\d+$/.test(csvStartNo) || !/^\d+$/.test(csvEndNo) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
            setCsvError('開始Noと終了Noを整数で入力してください。')
            return
        }
        if (start < 1 || end < 1) {
            setCsvError('Noは1以上で入力してください。')
            return
        }
        if (start > end) {
            setCsvError('開始Noは終了No以下で入力してください。')
            return
        }
        if (end > users.length) {
            setCsvError(`指定したNoは存在しません。登録ユーザーは${users.length}人です。`)
            return
        }
        if (end - start + 1 > 500) {
            setCsvError('一度にダウンロードできるのは500人までです。')
            return
        }

        try {
            const response = await fetch(`/api/admin/users/export?startNo=${start}&endNo=${end}`, { cache: 'no-store' })
            if (!response.ok) {
                const apiError = await readApiError(response, '利用者情報CSVを作成できませんでした。')
                setCsvError(formatApiError(apiError))
                return
            }
            const blob = await response.blob()
            const objectUrl = URL.createObjectURL(blob)
            const anchor = document.createElement('a')
            anchor.href = objectUrl
            anchor.download = `user-employee-list-${start}-${end}.csv`
            document.body.appendChild(anchor)
            anchor.click()
            anchor.remove()
            URL.revokeObjectURL(objectUrl)
            setCsvDialogOpen(false)
        } catch (error) {
            console.error('利用者情報CSVのダウンロードに失敗しました。', error)
            setCsvError('CSVをダウンロードできませんでした。時間をおいて、もう一度お試しください。')
        }
    }

    if (loading) {
        return (
            <div className="content-wrapper space-y-8 py-8">
                <div className="flex items-center gap-4">
                    <Link href="/admin">
                        <Button variant="ghost" size="icon">
                            <ArrowLeft className="h-4 w-4" />
                        </Button>
                    </Link>
                    <h1>利用者一覧</h1>
                </div>
                <Card>
                    <CardContent className="py-8">
                        <p className="text-center text-gray-500">読み込み中...</p>
                    </CardContent>
                </Card>
            </div>
        )
    }

    return (
        <div className="content-wrapper space-y-8 py-8">
            <div className="flex items-center gap-4">
                <Link href="/admin">
                    <Button variant="ghost" size="icon">
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                </Link>
                <div>
                    <h1>利用者一覧</h1>
                    <p className="mt-2 text-sm text-slate-500">登録情報と管理権限を確認・変更できます</p>
                </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
                {(['ADMIN', 'CENTER_DIRECTOR', 'USER'] as const).map((role) => (
                    <Card key={role} className="card-elevated">
                        <CardContent className="p-5">
                            <p className="text-sm text-slate-500">{roleLabels[role]}</p>
                            <p className="mt-2 text-3xl font-bold text-slate-800">
                                {users.filter((user) => user.role === role).length}名
                            </p>
                        </CardContent>
                    </Card>
                ))}
            </div>

            <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-4">
                    <CardTitle>登録ユーザー ({filteredUsers.length}/{users.length}名)</CardTitle>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={openCsvDialog}
                        className="shrink-0"
                    >
                        <Download className="mr-2 h-4 w-4" />
                        職員番号CSVをダウンロード
                    </Button>
                </CardHeader>
                <CardContent>
                    <div className="mb-4 grid gap-3 md:grid-cols-3">
                        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="氏名・メール・職員番号で検索" className="h-10 rounded-md border border-slate-300 px-3 text-sm" />
                        <Select value={affiliationFilter} onValueChange={setAffiliationFilter}>
                            <SelectTrigger><SelectValue placeholder="所属区分で絞り込み" /></SelectTrigger>
                            <SelectContent><SelectItem value="ALL">所属区分：すべて</SelectItem>{AFFILIATION_TYPES.map((type) => <SelectItem key={type} value={type}>{affiliationLabels[type]}</SelectItem>)}</SelectContent>
                        </Select>
                        <Select value={statusFilter} onValueChange={setStatusFilter}>
                            <SelectTrigger><SelectValue placeholder="在籍状態で絞り込み" /></SelectTrigger>
                            <SelectContent><SelectItem value="ALL">在籍状態：すべて</SelectItem>{ENROLLMENT_STATUSES.map((status) => <SelectItem key={status} value={status}>{enrollmentStatusLabels[status]}</SelectItem>)}</SelectContent>
                        </Select>
                    </div>
                    <div className="max-h-[38rem] overflow-auto">
                        <Table>
                            <TableHeader className="sticky top-0 z-10 bg-white">
                                <TableRow>
                                    <TableHead>No.</TableHead>
                                    <TableHead>名前</TableHead>
                                    <TableHead>メールアドレス</TableHead>
                                    <TableHead>登録区分</TableHead>
                                    <TableHead>職員番号</TableHead>
                                    <TableHead>メーリングリスト</TableHead>
                                    <TableHead>権限</TableHead>
                                    <TableHead>所属区分</TableHead>
                                    <TableHead>在籍状態</TableHead>
                                    <TableHead>所属</TableHead>
                                    <TableHead>研究室</TableHead>
                                    <TableHead>内線</TableHead>
                                    <TableHead>登録日</TableHead>
                                    <TableHead className="text-center">操作</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {filteredUsers.map((user, index) => (
                                    <TableRow key={user.id} style={index % 2 === 1 ? { backgroundColor: '#f3f4f6' } : { backgroundColor: '#ffffff' }}>
                                        <TableCell>{index + 1}</TableCell>
                                        <TableCell className="font-medium">{user.name}</TableCell>
                                        <TableCell>{user.email}</TableCell>
                                        <TableCell>{user.registrationType === 'GUEST' ? '学外ゲスト' : '北里大学所属'}</TableCell>
                                        <TableCell>{user.employeeId || '未登録'}</TableCell>
                                        <TableCell>{user.mailingList ? '参加する' : '参加しない'}</TableCell>
                                        <TableCell>
                                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${user.role === 'ADMIN' ? 'bg-red-100 text-red-800' :
                                                    user.role === 'CENTER_DIRECTOR' ? 'bg-purple-100 text-purple-800' :
                                                        'bg-blue-100 text-blue-800'
                                                }`}>
                                                {roleLabels[user.role] ?? '一般利用者'}
                                            </span>
                                        </TableCell>
                                        <TableCell>{affiliationLabels[user.affiliationType as keyof typeof affiliationLabels] ?? user.affiliationType}</TableCell>
                                        <TableCell><span className={user.enrollmentStatus === 'ACTIVE' ? 'text-green-700' : 'font-medium text-red-700'}>{enrollmentStatusLabels[user.enrollmentStatus as keyof typeof enrollmentStatusLabels] ?? user.enrollmentStatus}</span></TableCell>
                                        <TableCell>{user.department || '-'}</TableCell>
                                        <TableCell>{user.laboratory || '-'}</TableCell>
                                        <TableCell>{user.extension || '-'}</TableCell>
                                        <TableCell>
                                            {new Date(user.createdAt).toLocaleDateString('ja-JP', {
                                                year: 'numeric',
                                                month: '2-digit',
                                                day: '2-digit'
                                            })}
                                        </TableCell>
                                        <TableCell className="text-center">
                                            <div className="flex justify-center gap-2">
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={(e) => openEditDialog(e, user)}
                                                    className="text-blue-600 hover:text-blue-800 hover:bg-blue-50"
                                                >
                                                    <Pencil className="h-4 w-4" />
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={(e) => openResetDialog(e, user)}
                                                    className="text-amber-600 hover:text-amber-800 hover:bg-amber-50"
                                                    title="パスワードを再発行"
                                                >
                                                    <KeyRound className="h-4 w-4" />
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={(e) => openDeleteDialog(e, user)}
                                                    className="text-red-600 hover:text-red-800 hover:bg-red-50"
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                </CardContent>
            </Card>

            <Dialog open={csvDialogOpen} onOpenChange={setCsvDialogOpen}>
                <DialogContent className="max-w-md rounded-2xl border-slate-200 bg-white">
                    <DialogHeader>
                        <DialogTitle>職員番号CSVをダウンロード</DialogTitle>
                        <DialogDescription>
                            現在の登録ユーザー一覧のNo番号を基準に範囲を指定してください。
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                        <div className="flex items-center gap-2 text-base font-medium text-slate-800">
                            <span>No</span>
                            <input
                                aria-label="開始No"
                                inputMode="numeric"
                                value={csvStartNo}
                                onChange={(event) => setCsvStartNo(event.target.value)}
                                className="h-10 w-24 rounded-md border border-slate-300 px-3 text-center outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
                            />
                            <span>〜</span>
                            <input
                                aria-label="終了No"
                                inputMode="numeric"
                                value={csvEndNo}
                                onChange={(event) => setCsvEndNo(event.target.value)}
                                className="h-10 w-24 rounded-md border border-slate-300 px-3 text-center outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
                            />
                            <span>をダウンロードする</span>
                        </div>
                        {csvError && (
                            <p className="whitespace-pre-line rounded-lg bg-red-50 p-3 text-sm text-red-700">{csvError}</p>
                        )}
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setCsvDialogOpen(false)}>キャンセル</Button>
                        <Button onClick={downloadCsv} className="bg-blue-600 text-white hover:bg-blue-700">ダウンロード</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Edit User Dialog */}
            <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
                <DialogContent className="max-w-md rounded-2xl border-slate-200 bg-white">
                    <DialogHeader>
                        <DialogTitle>利用者情報の変更</DialogTitle>
                        <DialogDescription>
                            {userToEdit?.name} さんの職員番号、メーリングリスト、権限を変更します。
                        </DialogDescription>
                    </DialogHeader>
                    <div className="py-4 space-y-4">
                        <div className="rounded-xl bg-slate-50 p-4 text-sm">
                            <p className="font-medium text-slate-800">変更前 → 変更後</p>
                            <p className="mt-1 text-slate-600">{userToEdit && roleLabels[userToEdit.role]} → {roleLabels[selectedRole]}</p>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="affiliation-type">所属区分</Label>
                            <Select value={selectedAffiliationType} onValueChange={setSelectedAffiliationType}>
                                <SelectTrigger id="affiliation-type"><SelectValue /></SelectTrigger>
                                <SelectContent>{AFFILIATION_TYPES.map((type) => <SelectItem key={type} value={type}>{affiliationLabels[type]}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="enrollment-status">在籍状態</Label>
                            <Select value={selectedEnrollmentStatus} onValueChange={setSelectedEnrollmentStatus}>
                                <SelectTrigger id="enrollment-status"><SelectValue /></SelectTrigger>
                                <SelectContent>{ENROLLMENT_STATUSES.map((status) => <SelectItem key={status} value={status}>{enrollmentStatusLabels[status]}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                        {userToEdit?.affiliationChanges && userToEdit.affiliationChanges.length > 0 && (
                            <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-sm">
                                <p className="font-medium">所属区分の変更履歴</p>
                                {userToEdit.affiliationChanges.map((change) => <p key={change.id} className="text-slate-600">{affiliationLabels[change.previousType as keyof typeof affiliationLabels] ?? change.previousType} → {affiliationLabels[change.nextType as keyof typeof affiliationLabels] ?? change.nextType}（{new Date(change.effectiveFrom).toLocaleDateString('ja-JP')}・{change.changedByName}）</p>)}
                            </div>
                        )}
                        <div className="space-y-2">
                            <Label htmlFor="admin-employee-id">職員番号</Label>
                            <input
                                id="admin-employee-id"
                                value={employeeId}
                                onChange={(event) => setEmployeeId(event.target.value)}
                                placeholder="未登録"
                                maxLength={100}
                                className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
                            />
                        </div>
                        <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 p-3">
                            <Label htmlFor="admin-mailing-list">メーリングリスト</Label>
                            <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                                <input
                                    id="admin-mailing-list"
                                    type="checkbox"
                                    checked={mailingList}
                                    onChange={(event) => setMailingList(event.target.checked)}
                                    className="h-4 w-4 accent-blue-700"
                                />
                                参加する
                            </label>
                        </div>
                        {userToEdit?.registrationType === 'GUEST' && (
                            <>
                                <div className="flex items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
                                    <div>
                                        <Label htmlFor="admin-guest-approved">学外ゲスト承認</Label>
                                        <p className="mt-1 text-xs text-slate-600">承認されるまでログイン・予約・有料サービスは利用できません。</p>
                                    </div>
                                    <input id="admin-guest-approved" type="checkbox" checked={guestApproved} onChange={(event) => setGuestApproved(event.target.checked)} className="h-4 w-4 accent-blue-700" />
                                </div>
                                <div className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
                                    <p>所属機関：{userToEdit.guestInstitution || '-'}</p>
                                    <p>利用目的：{userToEdit.guestPurpose || '-'}</p>
                                    <p>受入担当者：{userToEdit.guestHostName || '-'}</p>
                                    <p>利用期限：{userToEdit.guestValidUntil ? new Date(userToEdit.guestValidUntil).toLocaleDateString('ja-JP') : '-'}</p>
                                </div>
                            </>
                        )}
                        <div className="space-y-2">
                            <Label htmlFor="role">権限</Label>
                            <Select value={selectedRole} onValueChange={setSelectedRole}>
                                <SelectTrigger>
                                    <SelectValue placeholder="権限を選択" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="USER">一般利用者</SelectItem>
                                    <SelectItem value="CENTER_DIRECTOR">センター長</SelectItem>
                                    <SelectItem value="ADMIN">管理者</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <p className="text-sm leading-6 text-slate-600">
                            権限によってアクセスできる画面や実行できる操作が変わります。変更内容は監査ログに記録されます。
                        </p>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={cancelEdit}>
                            キャンセル
                        </Button>
                        <Button
                            onClick={confirmUpdate}
                            disabled={!userToEdit || (
                                selectedRole === userToEdit.role &&
                                employeeId === (userToEdit.employeeId || '') &&
                                mailingList === userToEdit.mailingList &&
                                guestApproved === userToEdit.guestApproved
                            )}
                            className="bg-blue-600 text-white hover:bg-blue-700"
                        >
                            保存
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={resetDialogOpen} onOpenChange={setResetDialogOpen}>
                <DialogContent className="max-w-md rounded-2xl border-slate-200 bg-white">
                    <DialogHeader>
                        <DialogTitle>パスワードを再発行</DialogTitle>
                        <DialogDescription>
                            {userToReset?.name} さんのパスワードを初期化し、サーバーで新しい乱数を生成します。
                        </DialogDescription>
                    </DialogHeader>
                    {!resetPassword ? (
                        <div className="space-y-4 py-4">
                            <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-700">現在のパスワードは無効になります。表示された新しいパスワードは今回だけ確認できます。必ず利用者へ安全に伝えてください。</p>
                            <DialogFooter>
                                <Button variant="outline" onClick={() => setResetDialogOpen(false)}>キャンセル</Button>
                                <Button onClick={confirmReset} disabled={resetting} className="bg-blue-600 text-white hover:bg-blue-700">{resetting ? '発行中...' : '再発行する'}</Button>
                            </DialogFooter>
                        </div>
                    ) : (
                        <div className="space-y-4 py-4">
                            <p className="font-semibold text-emerald-800">再発行が完了しました。このパスワードは再表示できません。</p>
                            <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3">
                                <code className="min-w-0 flex-1 break-all font-mono text-lg tracking-wider text-emerald-950">{resetPassword}</code>
                                <Button type="button" variant="outline" onClick={async () => { await navigator.clipboard.writeText(resetPassword); setResetPasswordCopied(true) }}>{resetPasswordCopied ? 'コピー済み' : 'コピー'}</Button>
                            </div>
                            <p className="text-sm leading-6 text-slate-600">パスワードそのものは監査ログやAPIには保存されません。安全な経路で利用者へ伝えてください。</p>
                            <DialogFooter><Button onClick={() => setResetDialogOpen(false)}>閉じる</Button></DialogFooter>
                        </div>
                    )}
                </DialogContent>
            </Dialog>

            {/* Delete Confirmation Dialog */}
            <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
                <DialogContent className="max-w-md rounded-2xl border-slate-200 bg-white">
                    <DialogHeader>
                        <DialogTitle>削除の確認</DialogTitle>
                        <DialogDescription>
                            本当に次の利用者を削除しますか？この操作は取り消せません。
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3 rounded-xl bg-slate-50 p-4 text-sm">
                        <p><span className="font-medium">氏名：</span>{userToDelete?.name}</p>
                        <p><span className="font-medium">メールアドレス：</span>{userToDelete?.email}</p>
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="delete-name-confirmation">確認のため氏名を入力してください</Label>
                        <input
                            id="delete-name-confirmation"
                            value={deleteNameConfirmation}
                            onChange={(event) => setDeleteNameConfirmation(event.target.value)}
                            placeholder={userToDelete?.name}
                            className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
                        />
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={cancelDelete}>
                            キャンセル
                        </Button>
                        <Button
                            onClick={confirmDelete}
                            disabled={!userToDelete || deleteNameConfirmation !== userToDelete.name}
                            className="border border-red-200 bg-white text-red-600 hover:bg-red-50 hover:text-red-700"
                        >
                            削除
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    )
}
