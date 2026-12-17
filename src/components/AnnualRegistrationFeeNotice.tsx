export default function AnnualRegistrationFeeNotice({ compact = false }: { compact?: boolean }) {
    return (
        <div className={`rounded-xl border border-blue-100 bg-blue-50 text-blue-900 ${compact ? 'p-3 text-xs leading-5' : 'p-4 text-sm leading-6'}`}>
            <p className="font-semibold">年間登録料</p>
            <p>教職員：年額5,000円／大学院生：無料（0円）／学部学生：無料（0円）</p>
            {!compact && <p className="mt-1 text-blue-800">請求書発行の対象期間・在籍条件は従来どおりです。過去に発行済みの請求書は変更されません。</p>}
        </div>
    )
}
