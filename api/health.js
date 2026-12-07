// health — endpoint de prueba para que el cliente detecte si corre en Vercel
const wrap = require('./_cors');
const _numLim = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

module.exports = wrap((req, res) => {
  res.status(200).json({ ok: true, runtime: 'vercel', ts: Date.now(),
  // Auditoria 2026-12-07: reporta los limites REALES en efecto (sin secretos) para poder
  // comprobar en vivo que las variables de Vercel entraron y que un valor invalido no las apaga.
  premios: {
    autopago: process.env.PRIZE_AUTOPAY !== '0',
    max_cuenta: _numLim(process.env.PRIZE_MAX_CUENTA, 1),
    max_pago: _numLim(process.env.PRIZE_MAX_PAGO, 1),
    max_hora: _numLim(process.env.PRIZE_MAX_HORA, 5),
    max_dia: _numLim(process.env.PRIZE_MAX_DIA, 20), max_saldo: _numLim(process.env.PRIZE_MAX_SALDO, 1)
  }});
});
