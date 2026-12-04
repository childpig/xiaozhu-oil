// 小猪油耗 API —— Cloudflare Pages Function
// 路由：
//   POST /api/login    密码登录，签发 HttpOnly cookie
//   POST /api/logout   退出
//   GET  /api/me       检查登录状态
//   GET  /api/data     读取全部数据
//   PUT  /api/data     覆盖写入全部数据
//   GET  /api/export   导出 JSON（已鉴权）

const COOKIE = 'xz_oil_session';
const SESSION_DAYS = 30;
const KV_KEY = 'oil:data:v1';

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

function fail(msg, status = 400) {
  return json({ ok: false, error: msg }, status);
}

// 简单的时间戳签名 token：base64(payload).hmac
// payload = "exp:nonce"，密钥来自环境变量 SITE_PASSWORD
async function hmacKey(env) {
  const secret = env.SITE_PASSWORD || '';
  return await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = atob(str);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function signToken(env) {
  const exp = Date.now() + SESSION_DAYS * 24 * 3600 * 1000;
  const nonce = crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
  const payload = `${exp}:${nonce}`;
  const key = await hmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const sigStr = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${b64urlEncode(payload)}.${sigStr}`;
}

async function verifyToken(env, token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  let payload;
  try {
    payload = b64urlDecode(parts[0]);
  } catch {
    return false;
  }
  const [expStr] = payload.split(':');
  const exp = Number(expStr);
  if (!exp || Date.now() > exp) return false;

  const key = await hmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const sigStr = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  // 定长比较
  if (sigStr.length !== parts[1].length) return false;
  let diff = 0;
  for (let i = 0; i < sigStr.length; i++) diff |= sigStr.charCodeAt(i) ^ parts[1].charCodeAt(i);
  return diff === 0;
}

function getCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const item of raw.split(';')) {
    const [k, v] = item.trim().split('=');
    if (k === name) return v;
  }
  return null;
}

function sessionCookie(token) {
  const maxAge = SESSION_DAYS * 24 * 3600;
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function clearCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

async function isAuthed(request, env) {
  return verifyToken(env, getCookie(request, COOKIE));
}

// 默认数据结构
function defaultData() {
  return {
    version: 1,
    car: {
      name: '我的车',
      model: '',
      plate: '',
      initialOdometer: 0,
    },
    records: [],   // { id, date, odometer, liters, price, amount, paid, distance, fuelCost, remark, full }
    updatedAt: null,
  };
}

async function readData(env) {
  const raw = await env.OIL_DB.get(KV_KEY, 'text');
  if (!raw) return defaultData();
  try {
    const parsed = JSON.parse(raw);
    const base = defaultData();
    return {
      ...base,
      ...parsed,
      car: { ...base.car, ...(parsed.car || {}) },
      records: Array.isArray(parsed.records) ? parsed.records : [],
    };
  } catch {
    return defaultData();
  }
}

async function writeData(env, data) {
  const payload = {
    version: 1,
    car: data.car || defaultData().car,
    records: Array.isArray(data.records) ? data.records : [],
    updatedAt: Date.now(),
  };
  await env.OIL_DB.put(KV_KEY, JSON.stringify(payload));
  return payload;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '');
  const method = request.method.toUpperCase();

  // 登录
  if (path === 'login' && method === 'POST') {
    let password;
    try {
      const body = await request.json();
      password = body.password;
    } catch {
      return fail('请求格式错误');
    }
    const expected = env.SITE_PASSWORD || '';
    if (!expected) return fail('服务端未配置访问密码，请在 Cloudflare 环境变量中设置 SITE_PASSWORD', 500);
    if (typeof password !== 'string' || password !== expected) {
      return fail('密码错误', 401);
    }
    const token = await signToken(env);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(token) });
  }

  // 退出
  if (path === 'logout' && method === 'POST') {
    return json({ ok: true }, 200, { 'Set-Cookie': clearCookie() });
  }

  // 检查登录状态
  if (path === 'me' && method === 'GET') {
    const authed = await isAuthed(request, env);
    return json({ ok: true, authed });
  }

  // 以下接口都需要鉴权
  if (!(await isAuthed(request, env))) {
    return fail('未登录', 401);
  }

  if (path === 'data' && method === 'GET') {
    return json({ ok: true, data: await readData(env) });
  }

  if (path === 'data' && method === 'PUT') {
    let body;
    try {
      body = await request.json();
    } catch {
      return fail('请求格式错误');
    }
    if (!body || typeof body !== 'object') return fail('数据格式错误');
    if (body.records && !Array.isArray(body.records)) return fail('records 必须是数组');
    const saved = await writeData(env, body);
    return json({ ok: true, data: saved });
  }

  if (path === 'export' && method === 'GET') {
    const data = await readData(env);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="xiaozhu-oil-backup.json"',
      },
    });
  }

  return fail('接口不存在', 404);
}
