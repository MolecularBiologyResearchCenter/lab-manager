const textEncoder = new TextEncoder()

function crc32(bytes: Uint8Array) {
    let crc = 0xffffffff
    for (const byte of bytes) {
        crc ^= byte
        for (let bit = 0; bit < 8; bit += 1) {
            crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
        }
    }
    return (crc ^ 0xffffffff) >>> 0
}

function writeUint16(view: DataView, offset: number, value: number) {
    view.setUint16(offset, value, true)
}

function writeUint32(view: DataView, offset: number, value: number) {
    view.setUint32(offset, value, true)
}

export function createZip(files: Array<{ name: string; data: ArrayBuffer }>) {
    const localParts: Uint8Array[] = []
    const centralParts: Uint8Array[] = []
    let offset = 0

    for (const file of files) {
        const name = textEncoder.encode(file.name)
        const data = new Uint8Array(file.data)
        const checksum = crc32(data)
        const local = new Uint8Array(30 + name.length)
        const localView = new DataView(local.buffer)
        writeUint32(localView, 0, 0x04034b50)
        writeUint16(localView, 4, 20)
        writeUint16(localView, 6, 0)
        writeUint16(localView, 8, 0)
        writeUint16(localView, 10, 0)
        writeUint16(localView, 12, 0)
        writeUint32(localView, 14, checksum)
        writeUint32(localView, 18, data.byteLength)
        writeUint32(localView, 22, data.byteLength)
        writeUint16(localView, 26, name.length)
        writeUint16(localView, 28, 0)
        local.set(name, 30)
        localParts.push(local, data)

        const central = new Uint8Array(46 + name.length)
        const centralView = new DataView(central.buffer)
        writeUint32(centralView, 0, 0x02014b50)
        writeUint16(centralView, 4, 20)
        writeUint16(centralView, 6, 20)
        writeUint16(centralView, 8, 0)
        writeUint16(centralView, 10, 0)
        writeUint16(centralView, 12, 0)
        writeUint16(centralView, 14, 0)
        writeUint32(centralView, 16, checksum)
        writeUint32(centralView, 20, data.byteLength)
        writeUint32(centralView, 24, data.byteLength)
        writeUint16(centralView, 28, name.length)
        writeUint16(centralView, 30, 0)
        writeUint16(centralView, 32, 0)
        writeUint16(centralView, 34, 0)
        writeUint16(centralView, 36, 0)
        writeUint32(centralView, 38, 0)
        writeUint32(centralView, 42, offset)
        central.set(name, 46)
        centralParts.push(central)
        offset += local.byteLength + data.byteLength
    }

    const centralSize = centralParts.reduce((total, part) => total + part.byteLength, 0)
    const end = new Uint8Array(22)
    const endView = new DataView(end.buffer)
    writeUint32(endView, 0, 0x06054b50)
    writeUint16(endView, 8, files.length)
    writeUint16(endView, 10, files.length)
    writeUint32(endView, 12, centralSize)
    writeUint32(endView, 16, offset)

    const parts = [...localParts, ...centralParts, end].map((part) => {
        const copy = new Uint8Array(part.byteLength)
        copy.set(part)
        return copy.buffer as ArrayBuffer
    })
    return new Blob(parts, { type: 'application/zip' })
}
