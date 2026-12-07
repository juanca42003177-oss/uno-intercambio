// worldNotify (Vercel) — notificaciones push de World App (la campanita 🔔).
// Usa la API oficial del Developer Portal:
//   POST https://developer.world.org/api/v2/minikit/send-notification
// Variables de entorno necesarias (en Vercel):
//   WORLD_API_KEY  — API key creada en el Developer Portal (config de la app)
//   WORLD_APP_ID   — app_id de la mini app (app_xxxx)
//   GITHUB_TOKEN   — mismo token que usan priceAlerts/damasMoves
// Suscriptores: notify/subs-APP.json en la rama de datos del repo de GitHub.
// Volumen acumulado: notify/volumes-APP.json (mismo repo/rama). Cero Base44.
//
// PREMIOS POR VOLUMEN ACUMULADO (los paga Juan manualmente):
//   $100 -> $0.05 | $200 -> $0.10 | $300 -> $0.15 | $500 -> $0.30
//   Cada nivel se desbloquea UNA vez por wallet. El cliente suma cada swap
//   (>= $1) al volumen; el servidor avisa cuando se cruza un nivel nuevo.
//
// Anti-abuso: el servidor SOLO envia mensajes con plantillas fijas (prize / reto);
// nadie desde fuera puede mandar texto arbitrario a los usuarios, y el aviso de
// retos esta limitado a 1 por minuto por instancia.

const BRANCH = 'alerts-data'; // rama de datos del repo
const REPO = process.env.GITHUB_DATA_REPO || 'juanca42003177-oss/dragon-labs-data';
const SUBS_PATH = 'notify/subs-swapx.json';
const VOL_PATH = 'notify/volumes-swapx.json';
const APP_LABEL = 'Intercambio X SwapX';

// niveles de premio por volumen acumulado (usd alcanzado -> regalo)
const TIERS = [
  { usd: 50, prize: 0.03 },
  { usd: 100, prize: 0.05 },
  { usd: 200, prize: 0.10 },
  { usd: 300, prize: 0.15 },
  { usd: 500, prize: 0.30 }
];
// VOLUMEN CALCULADO EN EL SERVIDOR (2026-12-07): antes el navegador mandaba el monto y el
// servidor le creia: un bot mando usd:300 y cobro los 4 niveles de una. Ahora el volumen se
// lee de los movimientos reales de WLD y USDC de la wallet en la cadena. El monto del cliente
// se ignora por completo. Si la consulta falla, el volumen queda en 0 (mejor no pagar que pagar de mas).
const _USDC = '0x79a02482a880bce3f13e09da970dc34db4cd24d1';
const _WLD  = '0x2cfc85d8e48f8eab294be644d9e25c3030863003';
let _wldP = 0, _wldT = 0;
async function wldPrecio() {
  if (_wldP && Date.now() - _wldT < 10 * 60000) return _wldP;
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=worldcoin-wld&vs_currencies=usd');
    const d = await r.json();
    const p = Number(d && d['worldcoin-wld'] && d['worldcoin-wld'].usd);
    if (p > 0) { _wldP = p; _wldT = Date.now(); }
  } catch (e) {}
  return _wldP || 1;
}

// PASO 3 (2026-12-07): sin swap verificado no hay premio. El cliente manda un txHash y el
// servidor comprueba en la cadena que esa transaccion sea de esa wallet y que haya movido al
// menos 1 USD en WLD o USDC. Un bot que solo manda numeros no cobra nunca.

// VERIFICADOR DE REQUISITOS (2026-12-07, pedido por Juan): antes de pagar, comprobar que la
// wallet de verdad intercambio en esta app. Se cuentan sus transacciones a los routers de
// Uniswap de la app (V2 y V3) en los ultimos 30 dias. Sin al menos un swap real, no hay premio.
const _ROUTERS = ['0x541ab7c31a119441ef3575f6973277de0ef460bd', '0x091ad9e2e6e5ed44c1c66db50e49a601f9f36cf6'];
async function swapsReales(wallet) {
  try {
    const r = await fetch('https://worldchain-mainnet.explorer.alchemy.com/api/v2/addresses/' + wallet + '/transactions?filter=from');
    if (!r.ok) return 0;
    const d = await r.json();
    const hace = Date.now() - 30 * 24 * 3600 * 1000;
    let n = 0;
    for (const t of (d.items || [])) {
      const to = String(((t.to || {}).hash || '')).toLowerCase();
      if (!_ROUTERS.includes(to)) continue;
      if (String(t.status || '').toLowerCase() !== 'ok') continue;
      const ts = Date.parse(t.timestamp || '');
      if (!(ts > hace)) continue;
      n++;
    }
    return n;
  } catch (e) { return 0; }
}

async function txSwapValida(wallet, txHash) {
  const h = String(txHash || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(h)) return false;
  try {
    const r = await fetch('https://worldchain-mainnet.explorer.alchemy.com/api/v2/addresses/' + wallet + '/token-transfers?type=ERC-20');
    if (!r.ok) return false;
    const d = await r.json();
    const px = await wldPrecio();
    return (d.items || []).some((t) => {
      const th = String(t.transaction_hash || '').toLowerCase();
      const uh = String(t.user_operation_hash || '').toLowerCase();
      if (th !== h && uh !== h) return false;
      const tk = t.token || {};
      const addr = String(tk.address_hash || tk.address || '').toLowerCase();
      const dec = Number(tk.decimals || 18);
      let v = 0;
      try { v = Number((t.total || {}).value || 0) / Math.pow(10, dec); } catch (e) { return false; }
      const usd = addr === _USDC ? v : (addr === _WLD ? v * px : 0);
      return usd >= 1;
    });
  } catch (e) { return false; }
}

async function volumenReal(wallet) {
  try {
    const r = await fetch('https://worldchain-mainnet.explorer.alchemy.com/api/v2/addresses/' + wallet + '/token-transfers?type=ERC-20');
    if (!r.ok) return 0;
    const d = await r.json();
    const px = await wldPrecio();
    const hace = Date.now() - 30 * 24 * 3600 * 1000;
    let bruto = 0;
    for (const t of (d.items || [])) {
      const tk = t.token || {};
      const addr = String(tk.address_hash || tk.address || '').toLowerCase();
      const ts = Date.parse(t.timestamp || '');
      if (!(ts > hace)) continue;
      const dec = Number(tk.decimals || 18);
      let v = 0;
      try { v = Number((t.total || {}).value || 0) / Math.pow(10, dec); } catch (e) { continue; }
      if (addr === _USDC) bruto += v;
      else if (addr === _WLD) bruto += v * px;
    }
    return Math.round((bruto / 2) * 100) / 100; // /2: un swap mueve token de ida y vuelta
  } catch (e) { return 0; }
}

// SEGURIDAD (2026-12-07): un bot infló el volumen por la accion 'prize' y vació la wallet de
// premios (0.33 USDC). El pago automatico queda ENCENDIDO con topes; solo se apaga si
// alguien pone PRIZE_AUTOPAY=0 en Vercel, y
// aun encendido solo paga a wallets con actividad real en WLD o USDC en los ultimos 45 dias.
const TOK_REALES = ['0x2cfc85d8e48f8eab294be644d9e25c3030863003', '0x79a02482a880bce3f13e09da970dc34db4cd24d1'];
async function walletActividadReal(wallet) {
  try {
    const r = await fetch('https://worldchain-mainnet.explorer.alchemy.com/api/v2/addresses/' + wallet + '/token-transfers?type=ERC-20');
    if (!r.ok) return false;
    const d = await r.json();
    const hace = Date.now() - 45 * 24 * 3600 * 1000;
    return (d.items || []).some((t) => {
      const tk = t.token || {};
      const addr = String(tk.address_hash || tk.address || '').toLowerCase();
      const ts = Date.parse(t.timestamp || '');
      if (!TOK_REALES.includes(addr)) return false;
      if (!(ts > hace)) return false;
      const otro = String(((t.from || {}).hash || '')).toLowerCase();
      return otro !== '0x61c3ae677bebd9377069d3228399519c42c07d8a';
    });
  } catch (e) { return false; }
}


function gh() { return process.env.GITHUB_TOKEN || process.env.GITHUB_TOKEN_2 || ''; }
function ghHeaders() {
  return { Authorization: 'Bearer ' + gh(), Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
}

async function loadFile(path) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}?ref=${BRANCH}`, { headers: ghHeaders() });
  if (r.status === 404) return { sha: null, data: null };
  if (!r.ok) throw new Error(`leer ${path} HTTP ${r.status}`);
  const j = await r.json();
  const body = Buffer.from(j.content, 'base64').toString('utf8');
  return { sha: j.sha, data: JSON.parse(body || 'null') };
}

async function saveFile(path, sha, data, msg) {
  const body = JSON.stringify(data, null, 2);
  const put = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    method: 'PUT',
    headers: ghHeaders(),
    body: JSON.stringify({ message: msg, branch: BRANCH, content: Buffer.from(body).toString('base64'), sha: sha || undefined })
  });
  if (!put.ok) throw new Error(`guardar ${path} HTTP ${put.status}: ${(await put.text()).slice(0, 200)}`);
}

async function loadSubs() {
  const { sha, data } = await loadFile(SUBS_PATH);
  return { sha, subs: Array.isArray(data && data.subs) ? data.subs : [] };
}

async function saveSubs(sha, subs) {
  await saveFile(SUBS_PATH, sha, { subs }, 'subs update (worldNotify)');
}

async function loadVols() {
  const { sha, data } = await loadFile(VOL_PATH);
  const vols = (data && Array.isArray(data.vols)) ? data.vols : [];
  return { sha, vols };
}

async function saveVols(sha, vols) {
  if (vols.length > 20000) vols.splice(0, vols.length - 20000);
  await saveFile(VOL_PATH, sha, { vols }, 'volumes update (worldNotify)');
}

// envio a la campanita de World App (API oficial del Developer Portal)
async function worldSend(wallets, title, message) {
  const key = process.env.WORLD_API_KEY;
  const appId = process.env.WORLD_APP_ID;
  if (!key || !appId) throw new Error('falta WORLD_API_KEY o WORLD_APP_ID en Vercel');
  if (!Array.isArray(wallets) || wallets.length === 0) throw new Error('sin destinatarios');
  for (let i = 0; i < wallets.length; i += 1000) {
    const r = await fetch('https://developer.world.org/api/v2/minikit/send-notification', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_id: appId,
        wallet_addresses: wallets.slice(i, i + 1000),
        title: String(title).slice(0, 30),
        message: String(message).slice(0, 200),
        mini_app_path: 'worldapp://mini-app?app_id=' + appId
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!j.success) throw new Error('World API: ' + JSON.stringify(j).slice(0, 180));
    // World responde por wallet: sent true/false + reason. Se guarda para diagnostico.
    if (Array.isArray(j.result)) {
      lastWorldResult = j.result.map((x) => ({ w: String(x.walletAddress || '').slice(0, 10), sent: !!x.sent, reason: x.reason || '' }));
    }
  }
  return lastWorldResult;
}
let lastWorldResult = [];

let LAST_RETO_AT = 0;
const isWallet = (w) => /^0x[0-9a-fA-F]{40}$/.test(String(w || ''));
const cleanHandle = (h) => String(h || 'un jugador').replace(/[^A-Za-z0-9_@.]/g, '').slice(0, 28) || 'un jugador';

// aviso a Telegram (mismo bot/chat que notifySwap) para que Juan pague el premio.
// Sin TELEGRAM_BOT_TOKEN simplemente no se envia; la campanita ya aviso igual.
async function tgSend(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;
  try {
    await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: 8022768138, text: text })
    });
  } catch (e) {}
}

const wrap = require('./_cors');
const { payPrizeUsdc } = require('./_prizePay');
module.exports = wrap(async (req, res) => {
  const body = req.body || {};
  const action = String(body.action || '').toLowerCase();

  if (action === 'count') {
    try { const { subs } = await loadSubs(); return res.json({ ok: true, count: subs.length }); }
    catch (e) { return res.json({ ok: true, count: 0, error: String(e) }); }
  }

  // suscribirse a notificaciones (tras aceptar el permiso en World App)
  if (action === 'subscribe') {
    const wallet = String(body.wallet || '').toLowerCase();
    if (!isWallet(wallet)) return res.status(400).json({ ok: false, error: 'wallet invalida' });
    const handle = cleanHandle(body.handle);
    try {
      const { sha, subs } = await loadSubs();
      const i = subs.findIndex((s) => s.wallet === wallet);
      if (i >= 0) { subs[i].handle = handle; subs[i].at = Date.now(); }
      else subs.push({ wallet, handle, at: Date.now() });
      if (subs.length > 5000) subs.splice(0, subs.length - 5000);
      await saveSubs(sha, subs);
      return res.json({ ok: true, count: subs.length });
    } catch (e) { return res.status(500).json({ ok: false, error: String(e) }); }
  }

  if (action === 'unsubscribe') {
    const wallet = String(body.wallet || '').toLowerCase();
    if (!isWallet(wallet)) return res.status(400).json({ ok: false, error: 'wallet invalida' });
    try {
      const { sha, subs } = await loadSubs();
      const filtered = subs.filter((s) => s.wallet !== wallet);
      if (filtered.length !== subs.length) await saveSubs(sha, filtered);
      return res.json({ ok: true, count: filtered.length });
    } catch (e) { return res.status(500).json({ ok: false, error: String(e) }); }
  }

  // consultar mi volumen acumulado y el proximo premio (para la barra de progreso)
  if (action === 'volume') {
    const wallet = String(body.wallet || '').toLowerCase();
    if (!isWallet(wallet)) return res.status(400).json({ ok: false, error: 'wallet invalida' });
    try {
      const { vols } = await loadVols();
      const me = vols.find((v) => v.wallet === wallet);
      const volume = (me && Number(me.usd)) || 0;
      const claimed = (me && Array.isArray(me.claimed) && me.claimed) || [];
      const next = TIERS.find((t) => !claimed.includes(t.usd));
      return res.json({ ok: true, volume: volume, claimed: claimed, next: next ? { usd: next.usd, prize: next.prize } : null, tiers: TIERS });
    } catch (e) { return res.status(500).json({ ok: false, error: String(e) }); }
  }

  // sumar un swap al volumen acumulado; avisar si se desbloquea un nivel nuevo
  if (action === 'tgtest') {
    await tgSend('🔔 Prueba de Telegram desde ' + APP_LABEL + ' — si ves esto, el aviso de premios funciona.');
    return res.json({ ok: true, token_presente: !!process.env.TELEGRAM_BOT_TOKEN });
  }

// ---------- racha diaria de SwapX ----------
const STREAK_PATH = 'notify/streak-swapx.json';

async function loadStreak() {
  const { sha, data } = await loadFile(STREAK_PATH);
  const s = (data && typeof data === 'object') ? data : {};
  if (!s.wallets) s.wallets = {};
  if (!s.weeks) s.weeks = {};
  return { sha, s };
}
async function saveStreak(sha, s) { await saveFile(STREAK_PATH, sha, s, 'streak update (worldNotify)'); }
function todayStr() { return new Date().toISOString().slice(0, 10); }
function yesterdayStr() { return new Date(Date.now() - 86400000).toISOString().slice(0, 10); }
function weekKeyOf(ms) {
  const t = new Date(ms || Date.now());
  const day = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - day);
  const y = t.getUTCFullYear();
  const first = new Date(Date.UTC(y, 0, 1));
  const week = Math.ceil((((t - first) / 86400000) + first.getUTCDay() + 1) / 7);
  return y + '-W' + week;
}

  if (action === 'prize') {
    const wallet = String(body.wallet || '').toLowerCase();
    const usd = Number(body.usd) || 0;
    if (!isWallet(wallet)) return res.status(400).json({ ok: false, error: 'wallet invalida' });
    if (usd < 0.01 || usd > 100000) return res.json({ ok: true, volume: 0, prize: 0 });
    try {
      const { sha, vols } = await loadVols();
      let me = vols.find((v) => v.wallet === wallet);
      let huboCambio = false;
      if (!me) { me = { wallet, usd: 0, claimed: [], at: Date.now() }; vols.push(me); huboCambio = true; }
      const real = await volumenReal(wallet);
      // CICLOS (2026-12-07): el progreso se cuenta desde el inicio del ciclo actual. Al completar
      // los 5 niveles, la cuenta vuelve a cero y puede ganar otra ronda con volumen NUEVO real.
      // Asi un usuario bueno cobra toda la vida, no una sola vez.
      const base = Number(me.base || 0);
      const progreso = Math.max(0, Math.round((real - base) * 100) / 100);
      const before = me.usd || 0;
      if (progreso > before) { me.usd = progreso; huboCambio = true; }
      if (usd >= 1) me.ts = Date.now();
      me.at = Date.now();
      if (!Array.isArray(me.claimed)) me.claimed = [];
      const unlocked = TIERS.filter((t) => before < t.usd && me.usd >= t.usd && !me.claimed.includes(t.usd));
      // PASO 3: el nivel solo se marca y se paga si viene un swap real verificado
      const txHash = String(body.txHash || '').trim();
      // El volumen ya se lee de la cadena, asi que un bot que solo manda numeros no desbloquea nada.
      // Si ademas viene un hash, tiene que ser real: un hash inventado bloquea el pago.
      let okTx = true;
      if (txHash) okTx = await txSwapValida(wallet, txHash);
      // requisitos: volumen real en la cadena + al menos un swap hecho por los routers de la app
      let requisitos = false;
      if (unlocked.length > 0) {
        const nSwaps = await swapsReales(wallet);
        requisitos = nSwaps >= 1;
        if (!requisitos) okTx = false;
      }
      const desbloqueados = okTx ? unlocked : [];
      let newPrize = desbloqueados.reduce((s, t) => s + t.prize, 0);
      // TOPE POR CUENTA (2026-12-07, idea de Juan): cada wallet puede cobrar como maximo
      // PRIZE_MAX_CUENTA en toda su vida (1 USDC por defecto). El tope va por cuenta, no por dia,
      // asi un usuario bueno nunca se queda sin cobrar porque otro cobro antes.
      const _numTopeC = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
      const MAX_CUENTA = _numTopeC(process.env.PRIZE_MAX_CUENTA, 1);
      const yaPagado = (me.claimed || []).reduce((s, u) => {
        const t = TIERS.find((x) => x.usd === u);
        return s + (t ? t.prize : 0);
      }, 0);
      if (yaPagado + newPrize > MAX_CUENTA) newPrize = Math.max(0, MAX_CUENTA - yaPagado);
      if (okTx) {
        unlocked.forEach((t) => me.claimed.push(t.usd));
        if (me.claimed.length === TIERS.length) {
          // ciclo completo: se reinicia y puede volver a cobrar con volumen nuevo
          me.base = real; me.usd = 0; me.claimed = []; me.done = false;
          me.ciclo = (Number(me.ciclo) || 0) + 1; huboCambio = true;
        }
      }
      // CANDADO (2026-12-07): solo se escribe en la bodega si hubo un cambio real. Asi nadie
      // puede spamear el endpoint para gastar la API de GitHub ni ensuciar el archivo.
      if (huboCambio || unlocked.length > 0) await saveVols(sha, vols);
      var pago = { ok: false, reason: 'sin_llave' };
      if (desbloqueados.length > 0) {
        const handle = cleanHandle(body.handle);
        try {
          if (process.env.PRIZE_AUTOPAY === '0') { pago = { ok: false, reason: 'autopago_desactivado' }; }
          else if (!(await walletActividadReal(wallet))) { pago = { ok: false, reason: 'sin_actividad_onchain' }; }
          else { pago = await payPrizeUsdc(wallet, newPrize); }
        } catch (e) { pago = { ok: false, reason: String(e) }; }
        const msg = pago.ok
          ? '¡Hola ${username}! Ya intercambiaste $' + me.usd.toFixed(2) + ' acumulado en ' + APP_LABEL + ' 🎉 Desbloqueaste $' + newPrize.toFixed(2) + ' de regalo. Ya están en tu wallet en USDC.'
          : '¡Hola ${username}! Ya intercambiaste $' + me.usd.toFixed(2) + ' acumulado en ' + APP_LABEL + ' 🎉 Desbloqueaste $' + newPrize.toFixed(2) + ' de regalo. Lo recibes en tu wallet.';
        await worldSend([wallet], '🎁 ¡Premio de ' + APP_LABEL + '!', msg);
        if (pago.ok) {
          tgSend('💠 Intercambio X SwapX / 🎁 Premio por volumen\n' + (handle ? handle + ' — ' : '') + wallet + '\nllegó a $' + me.usd.toFixed(2) + ' acumulados → PAGADO AUTOMÁTICO $' + newPrize.toFixed(2) + ' USDC ✅\ntx: ' + pago.tx).catch(function(){});
        } else {
          tgSend('💠 Intercambio X SwapX / 🎁 Premio por volumen\n' + (handle ? handle + ' — ' : '') + wallet + '\nllegó a $' + me.usd.toFixed(2) + ' acumulados → pagar a mano $' + newPrize.toFixed(2) + ' (auto falló: ' + pago.reason + ')').catch(function(){});
        }
      }
      return res.json({ ok: true, volume: me.usd, ciclo: Number(me.ciclo) || 0, prize: newPrize, requisitos: requisitos, necesitaTx: unlocked.length > 0 && !okTx, unlocked: desbloqueados.map((t) => t.usd), pago: { ok: pago.ok, reason: pago.reason || null, tx: pago.tx || null } });
    } catch (e) { return res.status(500).json({ ok: false, error: String(e) }); }
  }

  // ---- racha: consultar estado ----
  if (action === 'streak') {
    const wallet = String(body.wallet || '').toLowerCase();
    if (!isWallet(wallet)) return res.status(400).json({ ok: false, error: 'wallet invalida' });
    try {
      const { s } = await loadStreak();
      const me = s.wallets[wallet] || {};
      const wk = weekKeyOf();
      const wkData = s.weeks[wk] || {};
      return res.json({
        ok: true,
        streak: me.streak || 0,
        best: me.best || 0,
        lastClaim: me.lastClaim || null,
        canClaim: (me.lastClaim || '') !== todayStr(),
        ticketsThisWeek: (wkData.tickets && wkData.tickets[wallet]) || 0
      });
    } catch (e) { return res.status(500).json({ ok: false, error: String(e) }); }
  }

  // ---- racha: reclamar el dia ----
  if (action === 'prizetest') {
    try {
      const { prizeWalletAddress } = require('./_prizePay');
      const addr = await prizeWalletAddress();
      return res.json({ ok: true, wallet_premios: addr });
    } catch (e) { return res.json({ ok: false, error: String(e && e.message ? e.message : e) }); }
  }
  if (action === 'streakclaim') {
    const wallet = String(body.wallet || '').toLowerCase();
    if (!isWallet(wallet)) return res.status(400).json({ ok: false, error: 'wallet invalida' });
    try {
      const [{ sha, s }, { vols }] = await Promise.all([loadStreak(), loadVols()]);
      const vol = vols.find((v) => v.wallet === wallet);
      const hoyTs = new Date(vol && vol.ts ? vol.ts : 0).toISOString().slice(0, 10);
      if (!vol || (vol.usd || 0) < 1 || !vol.ts || hoyTs !== todayStr()) return res.json({ ok: false, error: 'Para reclamar el ticket de HOY necesitás intercambiar mínimo $1 HOY. Hacé tu intercambio y volvé a reclamar.' });
      const me = s.wallets[wallet] || {};
      const today = todayStr();
      if (me.lastClaim === today) return res.json({ ok: false, error: 'Ya reclamaste hoy. Vuelve mañana para no perder tu racha.' });
      me.streak = (me.lastClaim === yesterdayStr()) ? (me.streak || 0) + 1 : 1;
      me.best = Math.max(me.best || 0, me.streak);
      me.lastClaim = today;
      s.wallets[wallet] = me;
      const tickets = me.streak >= 7 ? 3 : (me.streak >= 4 ? 2 : 1);
      const wk = weekKeyOf();
      if (!s.weeks[wk]) s.weeks[wk] = { tickets: {} };
      if (!s.weeks[wk].tickets) s.weeks[wk].tickets = {};
      s.weeks[wk].tickets[wallet] = (s.weeks[wk].tickets[wallet] || 0) + tickets;
      await saveStreak(sha, s);
      return res.json({ ok: true, streak: me.streak, tickets: tickets });
    } catch (e) { return res.status(500).json({ ok: false, error: String(e) }); }
  }

  //reto de damas nuevo: aviso a todos los suscritos (menos al creador del reto)
  return res.status(400).json({ ok: false, error: 'accion desconocida' });
});
