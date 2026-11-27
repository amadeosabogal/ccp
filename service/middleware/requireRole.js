// Autoriza segun el modulo del usuario. Debe ir despues de authMiddleware.
// El campo rol puede traer varios modulos separados por coma: 'servicios,relatorios'.
// El super administrador siempre tiene acceso.
const requireRole = (...permitidos) => (req, res, next) => {
  const roles = (req.user?.rol || '').split(',').map(r => r.trim());
  if (roles.includes('super') || permitidos.some(r => roles.includes(r))) return next();
  return res.status(403).json({ error: 'No tienes permiso para realizar esta acción.' });
};

module.exports = requireRole;
