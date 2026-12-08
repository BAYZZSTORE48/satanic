/*
 * DeepSeek AI scraper (https://deep-seek.ai/) - versi modul untuk server BAYU MUSIC
 * Dasar kode : XvnSynC - t.me/luyatiem (versi CLI-nya dibuang, tinggal fungsi chat)
 * Model      : DeepSeek-V4 Flash (v4), DeepSeek-R1 (r1), DeepSeek-V3.2 (v3)
 */
'use strict';

const axios = require('axios');

const BASE = 'https://deep-seek.ai';
const CHAT_URL = `${BASE}/chat`;
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-A536E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

const MODELS = {
    v4: 'deepseek/deepseek-v4-flash',
    r1: 'deepseek/deepseek-r1',
    v3: 'deepseek/deepseek-v3.2'
};

const MODEL_MENU = {
    '1': { id: 'v4', name: 'DeepSeek-V4 Flash', model: MODELS.v4 },
    '2': { id: 'r1', name: 'DeepSeek-R1', model: MODELS.r1 },
    '3': { id: 'v3', name: 'DeepSeek-V3.2', model: MODELS.v3 }
};

const DEFAULT_MODEL = MODELS.v4;

function mergeCookies(currentCookie, setCookie) {
    if (!setCookie) return currentCookie;
    const list = Array.isArray(setCookie) ? setCookie : [setCookie];
    const map = new Map();

    for (const part of currentCookie.split('; ')) {
        if (!part) continue;
        const eq = part.indexOf('=');
        if (eq > 0) map.set(part.slice(0, eq), part.slice(eq + 1));
    }

    for (const raw of list) {
        const kv = String(raw).split(';')[0].trim();
        if (!kv) continue;
        const eq = kv.indexOf('=');
        if (eq > 0) map.set(kv.slice(0, eq), kv.slice(eq + 1));
    }

    return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function initSession() {
    const res = await axios.get(CHAT_URL, {
        timeout: 20000,
        headers: {
            'User-Agent': UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'
        },
        validateStatus: s => s < 600,
        transformResponse: [v => v]
    });

    if (res.status !== 200) {
        const err = new Error(`HTTP ${res.status} saat inisialisasi sesi`);
        err.statusCode = res.status;
        throw err;
    }

    const cookieJar = mergeCookies('', res.headers['set-cookie']);
    const html = String(res.data || '');
    const m = html.match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i);
    if (!m?.[1]) {
        const err = new Error('CSRF token tidak ditemukan');
        err.statusCode = 502;
        throw err;
    }

    return { csrfToken: m[1].trim(), cookieJar };
}

// sesi (CSRF + cookie) dipakai ulang beberapa menit supaya tiap chat tidak perlu buka halaman dulu
let cached = null;
async function getSession(fresh) {
    if (!fresh && cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.s;
    const s = await initSession();
    cached = { s, at: Date.now() };
    return s;
}

function extractDelta(obj) {
    if (!obj || typeof obj !== 'object') return '';
    const c = obj.choices?.[0];
    return (
        c?.delta?.content ||
        c?.message?.content ||
        c?.text ||
        obj.delta ||
        obj.content ||
        obj.text ||
        obj.response ||
        ''
    );
}

function resolveModel(input) {
    if (!input) return MODEL_MENU['1'];
    const key = String(input).toLowerCase().trim();
    if (MODEL_MENU[key]) return MODEL_MENU[key];
    return Object.values(MODEL_MENU).find(m => m.id === key || m.model === key) || null;
}

// messages: [{ role: 'system'|'user'|'assistant', content }]
async function chatStream(messages, model = DEFAULT_MODEL, retryLeft = 1, timeout = 50000) {
    const session = await getSession(false);

    let res;
    try {
        res = await axios.post(
            `${BASE}/api/chat`,
            { model, messages },
            {
                timeout,
                responseType: 'stream',
                headers: {
                    'User-Agent': UA,
                    'Accept': 'text/event-stream, application/json',
                    'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
                    'Content-Type': 'application/json',
                    'X-CSRF-TOKEN': session.csrfToken,
                    'Origin': BASE,
                    'Referer': CHAT_URL,
                    'Cookie': session.cookieJar
                },
                validateStatus: s => s < 600
            }
        );
    } catch (err) {
        if (retryLeft > 0) {
            await getSession(true);
            return chatStream(messages, model, retryLeft - 1, timeout);
        }
        throw err;
    }

    if ((res.status === 403 || res.status === 419) && retryLeft > 0) {
        res.data.destroy();
        await getSession(true);
        return chatStream(messages, model, retryLeft - 1, timeout);
    }

    if (res.status >= 400) {
        let body = '';
        for await (const c of res.data) body += c;
        let msg = body;
        try {
            const parsed = JSON.parse(body);
            msg = parsed.error || parsed.message || body;
            if (parsed.limit_type) msg += ` (limit: ${parsed.limit_type})`;
        } catch (_) {}
        msg = String(msg).replace(/\s+/g, ' ').slice(0, 200);

        const err = new Error(res.status === 429 ? `Rate limit: ${msg}` : `HTTP ${res.status}: ${msg}`);
        err.statusCode = res.status;
        throw err;
    }

    let raw = ''; // sisa respons mentah, untuk diagnosa kalau jawaban kosong
    const answer = await new Promise((resolve, reject) => {
        let buffer = '';
        let accumulated = '';

        const handleLine = line => {
            const trimmed = line.trim();
            if (!trimmed) return;
            if (raw.length < 400) raw += trimmed + ' ';
            // format data stream "0:\"teks\""
            const ds = /^0:(".*")$/.exec(trimmed);
            if (ds) { try { accumulated += JSON.parse(ds[1]); } catch (_) {} return; }
            if (trimmed.startsWith('data:')) {
                const payload = trimmed.slice(5).trim();
                if (!payload || payload === '[DONE]') return;
                try {
                    const delta = extractDelta(JSON.parse(payload));
                    if (delta) accumulated += delta;
                } catch (_) {
                    accumulated += payload;
                }
            } else if (trimmed.startsWith('event:') || trimmed.startsWith(':')) {
                return;
            } else {
                try {
                    const delta = extractDelta(JSON.parse(trimmed));
                    if (delta) accumulated += delta;
                } catch (_) {
                    accumulated += trimmed;
                }
            }
        };

        res.data.on('data', chunk => {
            buffer += chunk.toString('utf8');
            const lines = buffer.split('\n');
            buffer = lines.pop();
            for (const line of lines) handleLine(line);
        });
        res.data.on('end', () => {
            if (buffer) handleLine(buffer);
            resolve(accumulated.trim());
        });
        res.data.on('error', reject);
    });

    if (!answer) {
        // jawaban kosong: coba sekali lagi dengan sesi baru (sesi lama bisa kedaluwarsa), lalu laporkan isi respons aslinya
        console.error('[deepseek] jawaban kosong, respons mentah:', raw.slice(0, 400));
        if (retryLeft > 0) {
            await getSession(true);
            return chatStream(messages, model, retryLeft - 1, timeout);
        }
        const err = new Error('respons kosong dari deep-seek.ai' + (raw.trim() ? ': ' + raw.trim().slice(0, 160) : ''));
        err.statusCode = 502;
        throw err;
    }

    return { answer, model };
}

module.exports = { initSession, chatStream, resolveModel, MODELS, MODEL_MENU, DEFAULT_MODEL };
