'use client'

import { requestPasswordReset } from '@/app/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardFooter } from '@/components/ui/card'
import Link from 'next/link'
import { showError, showSuccess } from '@/lib/error-notifier'
import { useState } from 'react'
import Image from 'next/image'

export default function ForgotPasswordPage() {
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [generatedPassword, setGeneratedPassword] = useState<string | null>(null)
    const [passwordCopied, setPasswordCopied] = useState(false)

    const handleSubmit = async (formData: FormData) => {
        setIsSubmitting(true)
        try {
            const result = await requestPasswordReset(formData)
            if (!result.success) {
                showError(result.error)
                return
            }
            setGeneratedPassword(result.generatedPassword)
            showSuccess('パスワードを再発行しました。表示されたパスワードを保存してください。')
        } catch (error) {
            showError((error as Error).message)
        } finally {
            setIsSubmitting(false)
        }
    }

    return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
            <Card className="w-full max-w-md overflow-hidden rounded-2xl border-slate-200 shadow-[0_16px_48px_rgba(30,64,175,0.10)]">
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
                        パスワード通知
                    </div>
                </CardHeader>
                <form action={handleSubmit}>
                    <CardContent className="space-y-5 px-6 py-7">
                        <CardDescription className="text-center text-gray-600">
                            職員番号と登録メールアドレスを確認し、パスワードを再発行します。
                        </CardDescription>
                        <div className="space-y-2">
                            <Label htmlFor="employeeId">職員番号/学籍番号</Label>
                            <Input
                                id="employeeId"
                                name="employeeId"
                                required
                                placeholder="12345678"
                                className="h-11 rounded-xl border-slate-300 text-base"
                                disabled={isSubmitting}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="email">登録メールアドレス</Label>
                            <Input
                                id="email"
                                name="email"
                                type="email"
                                required
                                placeholder="user@kitasato-u.ac.jp"
                                className="h-11 rounded-xl border-slate-300 text-base"
                                disabled={isSubmitting}
                            />
                        </div>
                        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-700">
                            新しいパスワードはシステムが自動生成します。表示されたら必ず保存してください。
                        </p>
                        {generatedPassword && (
                            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950">
                                <p className="font-semibold">新しいパスワード</p>
                                <div className="mt-2 flex items-center gap-2">
                                    <code className="min-w-0 flex-1 break-all rounded-lg bg-white px-3 py-2 font-mono text-lg tracking-wider">{generatedPassword}</code>
                                    <Button type="button" variant="outline" onClick={async () => { await navigator.clipboard.writeText(generatedPassword); setPasswordCopied(true) }}>
                                        {passwordCopied ? 'コピー済み' : 'コピー'}
                                    </Button>
                                </div>
                                <p className="mt-2 text-sm">この画面を離れると再表示できません。</p>
                            </div>
                        )}
                    </CardContent>
                    <CardFooter className="flex flex-col space-y-4 px-6 pb-7">
                        <Button
                            type="submit"
                            className="h-12 w-full rounded-xl bg-blue-700 text-base font-semibold text-white hover:bg-blue-800"
                            disabled={isSubmitting || generatedPassword !== null}
                        >
                            {isSubmitting ? '再発行中...' : generatedPassword ? '再発行済み' : 'パスワードを再発行する'}
                        </Button>
                        <div className="text-sm text-center text-gray-600">
                            <Link href="/login" className="text-blue-600 hover:text-blue-700 font-medium hover:underline">
                                ログイン画面に戻る
                            </Link>
                        </div>
                    </CardFooter>
                </form>
            </Card>
        </div>
    )
}
