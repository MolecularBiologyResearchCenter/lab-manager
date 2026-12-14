'use client'

import { Suspense, useState } from 'react'
import { resetPasswordWithCode } from '@/app/actions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { showError, showSuccess } from '@/lib/error-notifier'

function ResetPasswordForm() {
    const [submitting, setSubmitting] = useState(false)
    const [generatedPassword, setGeneratedPassword] = useState<string | null>(null)
    const [passwordCopied, setPasswordCopied] = useState(false)

    async function handleSubmit(formData: FormData) {
        const code = String(formData.get('code') || '')
        setSubmitting(true)
        try {
            const result = await resetPasswordWithCode(code)
            setGeneratedPassword(result.generatedPassword)
            showSuccess('パスワードを変更しました。表示されたパスワードを保存してください。')
        } catch (error) {
            showError((error as Error).message)
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
            <Card className="w-full max-w-md overflow-hidden rounded-2xl border-slate-200">
                <CardHeader className="bg-blue-700 py-7 text-center text-xl font-semibold text-white">
                    パスワード再設定
                </CardHeader>
                <form action={handleSubmit}>
                    <CardContent className="space-y-5 px-6 py-7">
                        <p className="text-sm text-slate-600">本人確認後、管理者から受け取ったリセットコードを入力してください。新しいパスワードはサーバーが安全な乱数で自動生成します。</p>
                        <div className="space-y-2">
                            <Label htmlFor="code">リセットコード</Label>
                            <Input id="code" name="code" type="text" required disabled={submitting} autoComplete="one-time-code" />
                        </div>
                        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-700">パスワードはご自身で入力できません。表示されたパスワードは、この画面を離れると再表示できません。必ず安全な場所に保存してください。紛失した場合は管理者へ再発行を依頼してください。</p>
                        {generatedPassword && (
                            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950">
                                <p className="font-semibold">新しいパスワード</p>
                                <div className="mt-2 flex items-center gap-2">
                                    <code className="min-w-0 flex-1 break-all rounded-lg bg-white px-3 py-2 font-mono text-lg tracking-wider">{generatedPassword}</code>
                                    <Button type="button" variant="outline" onClick={async () => { await navigator.clipboard.writeText(generatedPassword); setPasswordCopied(true) }}>
                                        {passwordCopied ? 'コピー済み' : 'コピー'}
                                    </Button>
                                </div>
                            </div>
                        )}
                    </CardContent>
                    <CardFooter className="px-6 pb-7">
                        <Button type="submit" disabled={submitting || generatedPassword !== null} className="h-12 w-full bg-blue-700 text-white hover:bg-blue-800">
                            {submitting ? '再設定中...' : generatedPassword ? '再設定済み' : 'パスワードを再設定する'}
                        </Button>
                    </CardFooter>
                </form>
            </Card>
        </div>
    )
}

export default function ResetPasswordPage() {
    return (
        <Suspense fallback={<div className="flex min-h-screen items-center justify-center">読み込み中...</div>}>
            <ResetPasswordForm />
        </Suspense>
    )
}
