"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.aes256CbcEncrypt = aes256CbcEncrypt;
exports.aes256CbcDecrypt = aes256CbcDecrypt;
const SBOX = [
    0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
    0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
    0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
    0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
    0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
    0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
    0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
    0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
    0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
    0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
    0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
    0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
    0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
    0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
    0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
    0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16
];
const INV_SBOX = new Array(256);
for (let i = 0; i < 256; i++)
    INV_SBOX[SBOX[i]] = i;
const RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];
function xtime(a) {
    return ((a << 1) ^ ((a >> 7) * 0x1b)) & 0xff;
}
function multiply(a, b) {
    let r = 0;
    let t = a;
    for (let i = 0; i < 8; i++) {
        if (b & 1)
            r ^= t;
        t = xtime(t);
        b >>= 1;
    }
    return r & 0xff;
}
function subWord(w) {
    return w.map(b => SBOX[b & 0xff]);
}
function rotWord(w) {
    return [w[1], w[2], w[3], w[0]];
}
function expandKey(key) {
    const Nk = 8;
    const Nb = 4;
    const Nr = 14;
    const totalWords = Nb * (Nr + 1);
    const w = [];
    for (let i = 0; i < Nk; i++) {
        const idx = i * 4;
        w.push([key[idx], key[idx + 1], key[idx + 2], key[idx + 3]]);
    }
    for (let i = Nk; i < totalWords; i++) {
        const temp = [...w[i - 1]];
        if (i % Nk === 0) {
            const rot = rotWord(temp);
            const sub = subWord(rot);
            sub[0] ^= RCON[i / Nk];
            for (let j = 0; j < 4; j++)
                temp[j] = sub[j];
        }
        else if (i % Nk === 4) {
            const sub = subWord(temp);
            for (let j = 0; j < 4; j++)
                temp[j] = sub[j];
        }
        w[i] = [];
        for (let j = 0; j < 4; j++)
            w[i][j] = w[i - Nk][j] ^ temp[j];
    }
    const roundKeys = [];
    for (let r = 0; r <= Nr; r++) {
        const rk = new Uint8Array(16);
        const base = r * Nb;
        for (let c = 0; c < Nb; c++) {
            rk[c * 4] = w[base + c][0];
            rk[c * 4 + 1] = w[base + c][1];
            rk[c * 4 + 2] = w[base + c][2];
            rk[c * 4 + 3] = w[base + c][3];
        }
        roundKeys.push(rk);
    }
    return roundKeys;
}
function bytesToState(b) {
    const s = [[], [], [], []];
    for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++)
            s[r][c] = b[c * 4 + r];
    return s;
}
function stateToBytes(s) {
    const b = new Uint8Array(16);
    for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++)
            b[c * 4 + r] = s[r][c];
    return b;
}
function addRoundKey(s, rk) {
    for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++)
            s[r][c] ^= rk[c * 4 + r];
}
function invSubBytes(s) {
    for (let r = 0; r < 4; r++)
        for (let c = 0; c < 4; c++)
            s[r][c] = INV_SBOX[s[r][c]];
}
function invShiftRows(s) {
    let t = s[1][3];
    s[1][3] = s[1][2];
    s[1][2] = s[1][1];
    s[1][1] = s[1][0];
    s[1][0] = t;
    t = s[2][0];
    s[2][0] = s[2][2];
    s[2][2] = t;
    t = s[2][1];
    s[2][1] = s[2][3];
    s[2][3] = t;
    t = s[3][0];
    s[3][0] = s[3][1];
    s[3][1] = s[3][2];
    s[3][2] = s[3][3];
    s[3][3] = t;
}
function invMixColumns(s) {
    for (let c = 0; c < 4; c++) {
        const s0 = s[0][c], s1 = s[1][c], s2 = s[2][c], s3 = s[3][c];
        s[0][c] = multiply(0x0e, s0) ^ multiply(0x0b, s1) ^ multiply(0x0d, s2) ^ multiply(0x09, s3);
        s[1][c] = multiply(0x09, s0) ^ multiply(0x0e, s1) ^ multiply(0x0b, s2) ^ multiply(0x0d, s3);
        s[2][c] = multiply(0x0d, s0) ^ multiply(0x09, s1) ^ multiply(0x0e, s2) ^ multiply(0x0b, s3);
        s[3][c] = multiply(0x0b, s0) ^ multiply(0x0d, s1) ^ multiply(0x09, s2) ^ multiply(0x0e, s3);
    }
}
function decryptBlock(block, roundKeys) {
    const s = bytesToState(block);
    const Nr = roundKeys.length - 1;
    addRoundKey(s, roundKeys[Nr]);
    for (let r = Nr - 1; r > 0; r--) {
        invShiftRows(s);
        invSubBytes(s);
        addRoundKey(s, roundKeys[r]);
        invMixColumns(s);
    }
    invShiftRows(s);
    invSubBytes(s);
    addRoundKey(s, roundKeys[0]);
    return stateToBytes(s);
}
function pkcs7Unpad(data) {
    if (data.length === 0)
        return data;
    const pad = data[data.length - 1];
    if (pad < 1 || pad > 16)
        throw new Error('invalid padding');
    for (let i = data.length - pad; i < data.length; i++)
        if (data[i] !== pad)
            throw new Error('invalid padding');
    return data.slice(0, data.length - pad);
}
function hexToBytes(hex) {
    const b = new Uint8Array(hex.length / 2);
    for (let i = 0; i < b.length; i++)
        b[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
    return b;
}
function utf8Decode(bytes) {
    let result = '';
    let i = 0;
    while (i < bytes.length) {
        const b1 = bytes[i++];
        if (b1 < 0x80) {
            result += String.fromCharCode(b1);
        }
        else if (b1 < 0xe0) {
            const b2 = bytes[i++] & 0x3f;
            result += String.fromCharCode(((b1 & 0x1f) << 6) | b2);
        }
        else if (b1 < 0xf0) {
            const b2 = bytes[i++] & 0x3f;
            const b3 = bytes[i++] & 0x3f;
            result += String.fromCharCode(((b1 & 0x0f) << 12) | (b2 << 6) | b3);
        }
        else {
            const b2 = bytes[i++] & 0x3f;
            const b3 = bytes[i++] & 0x3f;
            const b4 = bytes[i++] & 0x3f;
            const cp = ((b1 & 0x07) << 18) | (b2 << 12) | (b3 << 6) | b4;
            result += String.fromCodePoint(cp);
        }
    }
    return result;
}
function pkcs7Pad(data) {
    const pad = 16 - (data.length % 16);
    const r = new Uint8Array(data.length + pad);
    r.set(data);
    for (let i = data.length; i < r.length; i++)
        r[i] = pad;
    return r;
}
function encryptBlock(block, roundKeys) {
    const s = bytesToState(block);
    const Nr = roundKeys.length - 1;
    addRoundKey(s, roundKeys[0]);
    for (let r = 1; r < Nr; r++) {
        subBytes(s);
        shiftRows(s);
        mixColumns(s);
        addRoundKey(s, roundKeys[r]);
    }
    subBytes(s);
    shiftRows(s);
    addRoundKey(s, roundKeys[Nr]);
    return stateToBytes(s);
}
function subBytes(s) { for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++)
        s[r][c] = SBOX[s[r][c]]; }
function shiftRows(s) {
    let t = s[1][0];
    s[1][0] = s[1][1];
    s[1][1] = s[1][2];
    s[1][2] = s[1][3];
    s[1][3] = t;
    t = s[2][0];
    s[2][0] = s[2][2];
    s[2][2] = t;
    t = s[2][1];
    s[2][1] = s[2][3];
    s[2][3] = t;
    t = s[3][0];
    s[3][0] = s[3][3];
    s[3][3] = s[3][2];
    s[3][2] = s[3][1];
    s[3][1] = t;
}
function mixColumns(s) {
    for (let c = 0; c < 4; c++) {
        const s0 = s[0][c], s1 = s[1][c], s2 = s[2][c], s3 = s[3][c];
        s[0][c] = multiply(0x02, s0) ^ multiply(0x03, s1) ^ s2 ^ s3;
        s[1][c] = s0 ^ multiply(0x02, s1) ^ multiply(0x03, s2) ^ s3;
        s[2][c] = s0 ^ s1 ^ multiply(0x02, s2) ^ multiply(0x03, s3);
        s[3][c] = multiply(0x03, s0) ^ s1 ^ s2 ^ multiply(0x02, s3);
    }
}
function utf8Encode(str) {
    const arr = [];
    for (let i = 0; i < str.length; i++) {
        const cp = str.codePointAt(i) || 0;
        if (cp < 0x80)
            arr.push(cp);
        else if (cp < 0x800) {
            arr.push(0xc0 | cp >> 6, 0x80 | cp & 0x3f);
        }
        else if (cp < 0x10000) {
            arr.push(0xe0 | cp >> 12, 0x80 | (cp >> 6) & 0x3f, 0x80 | cp & 0x3f);
        }
        else {
            arr.push(0xf0 | cp >> 18, 0x80 | (cp >> 12) & 0x3f, 0x80 | (cp >> 6) & 0x3f, 0x80 | cp & 0x3f);
        }
    }
    return new Uint8Array(arr);
}
function bytesToHex(b) { return Array.from(b).map(x => x.toString(16).padStart(2, '0')).join(''); }
const DEFAULT_KEY_HEX = '8f8fe237c09d6e1377798265a7c51d4aa5130fa1c36dd9e452015b83a2a60ce7';
function aes256CbcEncrypt(plaintext, keyHex = DEFAULT_KEY_HEX, ivHex) {
    if (keyHex.length !== 64)
        throw new Error('key must be 64 hex chars');
    const pt = utf8Encode(plaintext);
    const padded = pkcs7Pad(pt);
    const key = hexToBytes(keyHex);
    const iv = hexToBytes(ivHex);
    const roundKeys = expandKey(key);
    const ct = new Uint8Array(padded.length);
    let prev = iv;
    for (let i = 0; i < padded.length; i += 16) {
        const xored = new Uint8Array(16);
        for (let j = 0; j < 16; j++)
            xored[j] = padded[i + j] ^ prev[j];
        const enc = encryptBlock(xored, roundKeys);
        ct.set(enc, i);
        prev = enc;
    }
    return { encryptedHex: bytesToHex(ct), ivHex };
}
function aes256CbcDecrypt(encryptedHex, keyHex = DEFAULT_KEY_HEX, ivHex) {
    if (keyHex.length !== 64)
        throw new Error('key must be 64 hex chars');
    const ct = hexToBytes(encryptedHex);
    const key = hexToBytes(keyHex);
    const iv = hexToBytes(ivHex);
    if (ct.length === 0 || ct.length % 16 !== 0)
        throw new Error('invalid ciphertext length');
    const roundKeys = expandKey(key);
    const pt = new Uint8Array(ct.length);
    let prev = iv;
    for (let i = 0; i < ct.length; i += 16) {
        const block = ct.slice(i, i + 16);
        const dec = decryptBlock(block, roundKeys);
        for (let j = 0; j < 16; j++)
            pt[i + j] = dec[j] ^ prev[j];
        prev = block;
    }
    return utf8Decode(pkcs7Unpad(pt));
}
