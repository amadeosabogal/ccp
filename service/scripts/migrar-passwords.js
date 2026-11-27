// Convierte las contraseñas en texto plano de la tabla Usuarios a hash bcrypt.
//
//   node scripts/migrar-passwords.js             Solo revisa: no modifica nada.
//   node scripts/migrar-passwords.js --aplicar   Amplia la columna si hace falta y convierte.
//
// ANTES de usar --aplicar:
//   1. Publica la version del backend que sabe leer hashes. Con la version anterior
//      nadie podria iniciar sesion despues de convertir.
//   2. Haz una copia de seguridad de la base de datos: la conversion no se puede revertir.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { poolPromise, sql } = require('../config/db');
const { LARGO_HASH, esHash, hashPassword } = require('../utils/passwords');

async function migrar() {
  const aplicar = process.argv.includes('--aplicar');
  const pool = await poolPromise;

  try {
    const columna = (await pool.request().query(`
      SELECT DATA_TYPE AS tipo, CHARACTER_MAXIMUM_LENGTH AS largo,
             IS_NULLABLE AS admiteNulos, COLLATION_NAME AS intercalacion
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME = 'Usuarios' AND COLUMN_NAME = 'password'
    `)).recordset[0];
    if (!columna) throw new Error('No se encontró la columna Usuarios.password');

    // largo -1 significa VARCHAR(MAX). Los tipos de largo fijo (CHAR) rellenan con espacios.
    const columnaLista = ['varchar', 'nvarchar'].includes(columna.tipo)
      && (columna.largo === -1 || columna.largo >= LARGO_HASH);

    const usuarios = (await pool.request().query('SELECT id, password FROM Usuarios')).recordset;
    const pendientes = usuarios.filter((u) => u.password && !esHash(u.password));

    console.log(`Columna password: ${columna.tipo}(${columna.largo === -1 ? 'MAX' : columna.largo})`
      + (columnaLista ? ' - sirve para guardar hashes.' : ' - hay que ampliarla.'));
    console.log(`Usuarios: ${usuarios.length}. Pendientes de convertir: ${pendientes.length}.`);

    if (!aplicar) {
      console.log('Revisión terminada: no se modificó nada. Usa --aplicar para hacer los cambios.');
      return;
    }

    // Los hashes se calculan antes de abrir la transaccion para no bloquear la tabla.
    const cambios = [];
    for (const u of pendientes) cambios.push({ id: u.id, hash: await hashPassword(u.password) });

    const transaccion = new sql.Transaction(pool);
    await transaccion.begin();
    try {
      if (!columnaLista) {
        const tipo = columna.tipo.startsWith('n') ? 'NVARCHAR' : 'VARCHAR';
        const intercalacion = columna.intercalacion ? ` COLLATE ${columna.intercalacion}` : '';
        const nulos = columna.admiteNulos === 'YES' ? 'NULL' : 'NOT NULL';
        await new sql.Request(transaccion).query(
          `ALTER TABLE Usuarios ALTER COLUMN password ${tipo}(255)${intercalacion} ${nulos}`
        );
      }
      for (const { id, hash } of cambios) {
        await new sql.Request(transaccion)
          .input('id', sql.Int, id)
          .input('password', sql.VarChar, hash)
          .query('UPDATE Usuarios SET password = @password WHERE id = @id');
      }
      await transaccion.commit();
    } catch (error) {
      // Si SQL Server ya aborto la transaccion, rollback() falla: se conserva el error original.
      await transaccion.rollback().catch(() => {});
      throw error;
    }

    console.log(`Listo: ${cambios.length} contraseñas convertidas.`);
  } finally {
    await pool.close();
  }
}

migrar().catch((error) => {
  console.error('La migración falló:', error.message);
  process.exitCode = 1;
});
