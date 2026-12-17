'use client'

import { register } from '@/app/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardFooter } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import Link from 'next/link'
import { showError, showInfo } from '@/lib/error-notifier'
import { useState } from 'react'
import Image from 'next/image'
import { isKitasatoEmail, KITASATO_EMAIL_ERROR, KITASATO_EMAIL_HINT, normalizeEmail } from '@/lib/university-email'
import AnnualRegistrationFeeNotice from '@/components/AnnualRegistrationFeeNotice'

type RegistrationType = 'UNIVERSITY' | 'GUEST'

export default function RegisterPage() {
    const [mailingList, setMailingList] = useState(true)
    const [registrationType, setRegistrationType] = useState<RegistrationType>('UNIVERSITY')
    const [generatedPassword, setGeneratedPassword] = useState<string | null>(null)
    const [passwordCopied, setPasswordCopied] = useState(false)

    async function handleSubmit(formData: FormData) {
        try {
            const email = normalizeEmail(formData.get('email'))
            formData.set('email', email)
            const type = formData.get('registrationType')
            if (type === 'UNIVERSITY' && !isKitasatoEmail(email)) {
                showError(KITASATO_EMAIL_ERROR)
                return
            }
            const result = await register(formData)
            if (!result.success) {
                showError(result.error)
                return
            }
            setGeneratedPassword(result.generatedPassword)
            setPasswordCopied(false)
            if (result.notice) showInfo(result.notice)
        } catch (error) {
            console.error('利用者登録に失敗しました。', error)
            showError('登録処理中にエラーが発生しました。時間をおいて、もう一度お試しください。')
        }
    }

    return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
            <Card className="w-full max-w-xl overflow-hidden rounded-2xl border-slate-200 shadow-[0_16px_48px_rgba(30,64,175,0.10)]">
                <CardHeader className="space-y-3 bg-blue-700 py-7 text-center">
                    <div className="flex justify-center">
                        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white p-1">
                            <Image
                                src="/images/kitasato-logo.png"
                                alt="Kitasato University Logo"
                                className="w-full h-full rounded-full"
                                width={64}
                                height={64}
                            />
                        </div>
                    </div>
                    <div className="text-xl font-semibold tracking-wide text-white">
                        分子生物実験センター
                    </div>
                    <div className="text-sm font-medium text-blue-100">
                        利用者登録
                    </div>
                </CardHeader>
                <form action={handleSubmit}>
                    <CardContent className="flex flex-col gap-5 px-6 py-7 md:px-8">
                        <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="lastName">氏名（姓）</Label>
                                <Input id="lastName" name="lastName" required placeholder="北里" className="h-11 rounded-xl border-slate-300 text-base" />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="firstName">氏名（名）</Label>
                                <Input id="firstName" name="firstName" required placeholder="太郎" className="h-11 rounded-xl border-slate-300 text-base" />
                            </div>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="lastNameKana">ふりがな（せい）</Label>
                                <Input id="lastNameKana" name="lastNameKana" required placeholder="きたさと" className="h-11 rounded-xl border-slate-300 text-base" />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="firstNameKana">ふりがな（めい）</Label>
                                <Input id="firstNameKana" name="firstNameKana" required placeholder="たろう" className="h-11 rounded-xl border-slate-300 text-base" />
                            </div>
                        </div>
                        {registrationType === 'UNIVERSITY' && <AnnualRegistrationFeeNotice compact />}
                        <div className="space-y-2">
                            <Label htmlFor="registrationType">登録区分</Label>
                            <Select name="registrationType" value={registrationType} onValueChange={(value) => setRegistrationType(value as RegistrationType)} required>
                                <SelectTrigger id="registrationType" className="h-11 rounded-xl border-slate-300 text-base">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="UNIVERSITY">北里大学所属</SelectItem>
                                    <SelectItem value="GUEST">学外ゲスト</SelectItem>
                                </SelectContent>
                            </Select>
                            <p className="text-sm leading-6 text-slate-600">
                                {registrationType === 'UNIVERSITY'
                                    ? "KID'sアカウントのメールアドレス（@kitasato-u.ac.jp）で登録してください。"
                                    : '学外ゲストは管理者の承認後に利用できます。'}
                            </p>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="employeeId">職員番号/学籍番号</Label>
                            <Input id="employeeId" name="employeeId" required={registrationType === 'UNIVERSITY'} placeholder={registrationType === 'UNIVERSITY' ? '12345678' : 'ゲストは不要'} className="h-11 rounded-xl border-slate-300 text-base" />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="affiliationType">所属区分</Label>
                            <Select name="affiliationType" required>
                                <SelectTrigger id="affiliationType" className="h-11 rounded-xl border-slate-300 text-base">
                                    <SelectValue placeholder="所属区分を選択" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="FACULTY_STAFF">教職員</SelectItem>
                                    <SelectItem value="GRADUATE_STUDENT">大学院生</SelectItem>
                                    <SelectItem value="UNDERGRADUATE_STUDENT">学部学生</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="email">メールアドレス</Label>
                            <Input id="email" name="email" type="email" required placeholder={registrationType === 'UNIVERSITY' ? 'user@kitasato-u.ac.jp' : 'guest@example.com'} className="h-11 rounded-xl border-slate-300 text-base" />
                            <p className="text-sm leading-6 text-slate-600">
                                {registrationType === 'UNIVERSITY'
                                    ? <>{KITASATO_EMAIL_HINT}<br />メールアドレスのドメインが kitasato-u.ac.jp で終わるもの以外では登録できません。</>
                                    : <>学外ゲストは管理者の承認後に利用できます。<br />所属機関、利用目的、受入担当者、利用期限を入力してください。</>}
                            </p>
                        </div>
                        {registrationType === 'GUEST' && (
                            <div className="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
                                <div className="space-y-2">
                                    <Label htmlFor="guestInstitution">所属機関</Label>
                                    <Input id="guestInstitution" name="guestInstitution" required placeholder="〇〇大学・〇〇研究所" className="h-11 rounded-xl border-slate-300 bg-white text-base" />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="guestPurpose">利用目的</Label>
                                    <Input id="guestPurpose" name="guestPurpose" required placeholder="共同研究・見学など" className="h-11 rounded-xl border-slate-300 bg-white text-base" />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="guestHostName">受入担当者</Label>
                                    <Input id="guestHostName" name="guestHostName" required placeholder="北里 太郎" className="h-11 rounded-xl border-slate-300 bg-white text-base" />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="guestValidUntil">利用期限</Label>
                                    <Input id="guestValidUntil" name="guestValidUntil" type="date" required className="h-11 rounded-xl border-slate-300 bg-white text-base" />
                                </div>
                            </div>
                        )}
                        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-700">
                            パスワードは安全のため、ご自身では設定できません。<br />
                            登録完了後に一度だけ表示されるため、必ず保存してください。
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="department">学部など</Label>
                            <Select name="department" required>
                                <SelectTrigger className="h-11 rounded-xl border-slate-300 text-base">
                                    <SelectValue placeholder="学部を選択" />
                                </SelectTrigger>
                                <SelectContent side="bottom" sideOffset={5} align="start" avoidCollisions={false}>
                                    <SelectItem value="医学部">医学部</SelectItem>
                                    <SelectItem value="医療衛生学部">医療衛生学部</SelectItem>
                                    <SelectItem value="理学部">理学部</SelectItem>
                                    <SelectItem value="海洋生命学部">海洋生命学部</SelectItem>
                                    <SelectItem value="獣医学部">獣医学部</SelectItem>
                                    <SelectItem value="未来工学部">未来工学部</SelectItem>
                                    <SelectItem value="薬学部">薬学部</SelectItem>
                                    <SelectItem value="一般教育学部">一般教育学部</SelectItem>
                                    <SelectItem value="KMC">KMC</SelectItem>
                                    <SelectItem value="新潟">新潟</SelectItem>
                                    <SelectItem value="その他">その他</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="laboratory">研究室</Label>
                                <Input id="laboratory" name="laboratory" placeholder="〇〇研究室" required className="h-11 rounded-xl border-slate-300 text-base" />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="extension">内線</Label>
                                <Input id="extension" name="extension" placeholder="590-1234" className="h-11 rounded-xl border-slate-300 text-base" />
                            </div>
                        </div>

                        <div className="space-y-3 pt-2">
                            <Label className="text-base">メーリングリスト登録</Label>
                            <div className="flex min-h-12 items-center gap-10">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input
                                        type="radio"
                                        name="mailingListRadio"
                                        checked={mailingList === true}
                                        onChange={() => setMailingList(true)}
                                        className="w-5 h-5 text-blue-600 border-gray-300 focus:ring-blue-500"
                                    />
                                    <span className="text-lg">はい</span>
                                </label>
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input
                                        type="radio"
                                        name="mailingListRadio"
                                        checked={mailingList === false}
                                        onChange={() => setMailingList(false)}
                                        className="w-5 h-5 text-blue-600 border-gray-300 focus:ring-blue-500"
                                    />
                                    <span className="text-lg">いいえ</span>
                                </label>
                            </div>
                            <p className="text-sm font-medium text-red-600">
                                現在メーリングリストに登録されている場合、いいえを選ぶと登録が抹消されます
                            </p>
                            <input type="hidden" name="mailingList" value={mailingList.toString()} />
                        </div>
                    </CardContent>
                    <CardFooter className="flex flex-col space-y-4 px-6 pb-7 md:px-8">
                        {generatedPassword && (
                            <div className="w-full rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950">
                                <p className="font-semibold">登録が完了しました。</p>
                                <p className="mt-2 text-sm">あなたのパスワード（この画面を離れると再表示できません）</p>
                                <div className="mt-2 flex items-center gap-2">
                                    <code className="min-w-0 flex-1 break-all rounded-lg bg-white px-3 py-2 font-mono text-lg tracking-wider">{generatedPassword}</code>
                                    <Button type="button" variant="outline" onClick={async () => { await navigator.clipboard.writeText(generatedPassword); setPasswordCopied(true) }}>
                                        {passwordCopied ? 'コピー済み' : 'コピー'}
                                    </Button>
                                </div>
                                {resultPendingApprovalMessage(registrationType) && <p className="mt-2 text-sm">{resultPendingApprovalMessage(registrationType)}</p>}
                            </div>
                        )}
                        {!generatedPassword && <Button type="submit" className="h-12 w-full rounded-xl bg-blue-700 text-base font-semibold text-white hover:bg-blue-800">
                            登録する
                        </Button>}
                        {generatedPassword && <Link href="/login" className="w-full rounded-xl bg-blue-700 py-3 text-center text-base font-semibold text-white hover:bg-blue-800">ログイン画面へ</Link>}
                        <div className="text-sm text-center text-gray-600">
                            既にアカウントをお持ちの方は{' '}
                            <Link href="/login" className="text-blue-600 hover:text-blue-700 font-medium hover:underline">
                                ログイン
                            </Link>
                        </div>
                    </CardFooter>
                </form>
            </Card>
        </div>
    )
}

function resultPendingApprovalMessage(registrationType: RegistrationType) {
    return registrationType === 'GUEST' ? '学外ゲストは管理者の承認後にログインできます。' : ''
}
