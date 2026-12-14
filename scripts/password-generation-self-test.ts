import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { generateTemporaryPassword, hashPassword, verifyPassword } from '../src/lib/password'

async function main() {
    const registerPage = await readFile('src/app/register/page.tsx', 'utf8')
    const resetPage = await readFile('src/app/reset-password/page.tsx', 'utf8')
    assert.doesNotMatch(registerPage, /name=["']password["']/)
    assert.doesNotMatch(resetPage, /name=["'](?:password|confirmation)["']/)

    for (let index = 0; index < 100; index += 1) {
        const password = generateTemporaryPassword()
        assert.equal(password.length, 10)
        assert.match(password, /[A-Z]/)
        assert.match(password, /[a-z]/)
        assert.match(password, /[0-9]/)
        const hash = await hashPassword(password)
        assert.match(hash, /^scrypt\$/)
        assert.equal(await verifyPassword(password, hash), true)
        assert.equal(await verifyPassword(`${password}x`, hash), false)
    }

    console.log('password generation self-test passed')
}

void main()
