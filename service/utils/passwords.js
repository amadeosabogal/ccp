const bcrypt = require('bcryptjs');

const COSTO = 12;
// Formato de un hash bcrypt (60 caracteres): $2b$12$ + sal y resultado.
const FORMATO_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const LARGO_HASH = 60;

const esHash = (valor) => typeof valor === 'string' && FORMATO_HASH.test(valor);

// bcrypt solo tiene en cuenta los primeros 72 bytes: no se aceptan contraseñas mas largas.
const demasiadoLarga = (password) => bcrypt.truncates(password);

const hashPassword = (password) => bcrypt.hash(password, COSTO);

const verificarPassword = async (ingresada, guardada) => {
  if (typeof guardada !== 'string') return false;
  if (esHash(guardada)) return bcrypt.compare(ingresada, guardada);
  // TEMPORAL: cuentas todavia en texto plano. Quitar despues de ejecutar
  // scripts/migrar-passwords.js --aplicar.
  return ingresada === guardada;
};

module.exports = { LARGO_HASH, esHash, demasiadoLarga, hashPassword, verificarPassword };
