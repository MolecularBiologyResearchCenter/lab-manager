import Link from 'next/link'

export default function ResetPasswordPage() {
    return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
                <h1 className="text-xl font-semibold text-slate-900">パスワード再設定方法が変更されました</h1>
                <p className="mt-4 text-sm leading-6 text-slate-600">
                    リセットコードは使用しません。職員番号と登録メールアドレスを入力すると、新しいパスワードが一度だけ表示されます。
                </p>
                <Link href="/forgot-password" className="mt-6 block rounded-xl bg-blue-700 py-3 font-semibold text-white hover:bg-blue-800">
                    パスワード再発行画面へ
                </Link>
            </div>
        </div>
    )
}
