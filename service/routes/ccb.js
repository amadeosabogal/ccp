const express = require('express');
const router = express.Router();

// Simple in-memory cache
const cache = {};
const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 horas

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const BASE = 'https://congregacaocristanobrasil.org.br';
const TIEMPO_LIMITE = 12 * 1000;         // máximo de espera por cada petición a Brasil
const DURACION_SESION = 30 * 60 * 1000;
const RENOVAR_CADA = 25 * 60 * 1000;     // se renueva antes de vencer para que nadie espere

let sesion = null;   // sesión vigente: { cookies, token, html, creada }
let enCurso = null;  // promesa de la sesión que se está creando

const pedirABrasil = (url, opciones) =>
  fetch(url, { ...opciones, redirect: 'manual', signal: AbortSignal.timeout(TIEMPO_LIMITE) });

function getCookieString(cookies) {
  return Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
}

function updateCookies(cookies, headers) {
  const list = headers.getSetCookie ? headers.getSetCookie() : [];
  for (const str of list) {
    const parts = str.split(';')[0].split('=');
    if (parts.length >= 2) {
      cookies[parts[0].trim()] = parts.slice(1).join('=');
    }
  }
}

/**
 * Crea una sesión nueva con Brasil y extrae el AntiForgeryToken.
 * Cada sesión tiene sus propias cookies: así una renovación no altera la que está en uso.
 */
async function crearSesion() {
  console.log('[CCB] Inicializando nueva sesión con CCB Brasil...');
  const cookies = {};
  const accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

  // Paso 1: Petición GET inicial a /relatorio (obtiene ASP.NET_SessionId)
  const res1 = await pedirABrasil(`${BASE}/relatorio`, {
    headers: { 'User-Agent': USER_AGENT, 'Accept': accept }
  });
  updateCookies(cookies, res1.headers);

  const loc = res1.headers.get('location') || '/relatorio';
  const targetUrl = loc.startsWith('http') ? loc : `${BASE}${loc}`;

  // Paso 2: Seguir redirección con cookies (obtiene cookie __RequestVerificationToken y el HTML con el token)
  const res2 = await pedirABrasil(targetUrl, {
    headers: { 'User-Agent': USER_AGENT, 'Cookie': getCookieString(cookies), 'Accept': accept }
  });
  updateCookies(cookies, res2.headers);

  const html = await res2.text();
  const match = html.match(/name="__RequestVerificationToken" type="hidden" value="([^"]+)"/);
  if (!match) {
    throw new Error('No se pudo extraer __RequestVerificationToken de la respuesta de Brasil');
  }

  console.log('[CCB] Sesión inicializada con éxito.');
  return { cookies, token: match[1], html, creada: Date.now() };
}

// Solo se crea una sesión a la vez: quien llegue mientras tanto espera esa misma.
function renovarSesion() {
  if (!enCurso) {
    enCurso = crearSesion()
      .then((nueva) => (sesion = nueva))
      .finally(() => { enCurso = null; });
  }
  return enCurso;
}

async function obtenerSesion() {
  if (sesion && Date.now() - sesion.creada < DURACION_SESION) return sesion;
  return renovarSesion();
}

// La sesión se prepara al arrancar el servidor y se mantiene al día.
function prepararSesion() {
  renovarSesion().catch((error) => console.error('[CCB] No se pudo preparar la sesión:', error.message));
}
prepararSesion();
setInterval(prepararSesion, RENOVAR_CADA).unref();

/**
 * Helper para hacer peticiones POST a los servicios de Brasil con reintento automático
 */
async function makeCCBRequest(endpoint, bodyData, esReintento = false) {
  const usada = await obtenerSesion();

  const res = await pedirABrasil(`${BASE}/service/${endpoint}`, {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      'Referer': `${BASE}/relatorio`,
      'Origin': BASE,
      'AntiForgeryToken': usada.token,
      'X-Requested-With': 'XMLHttpRequest',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Cookie': getCookieString(usada.cookies)
    },
    body: bodyData ? new URLSearchParams(bodyData).toString() : undefined
  });

  // Si Brasil responde con redirección (error-page por expiración de sesión), renovar y reintentar una vez
  if (res.status >= 300 && res.status < 400 && !esReintento) {
    console.warn(`[CCB] Redirección detectada en ${endpoint}. Renovando sesión y reintentando...`);
    // Si otra petición ya la renovó, se aprovecha esa en lugar de crear otra.
    if (sesion === usada) sesion = null;
    return makeCCBRequest(endpoint, bodyData, true);
  }

  updateCookies(usada.cookies, res.headers);
  return res;
}

// Página principal con el token. La web actual ya no la pide; se mantiene para
// las pestañas que sigan abiertas con la versión anterior.
router.get('/relatorio', async (req, res) => {
  try {
    const { html } = await obtenerSesion();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(html);
  } catch (error) {
    console.error('[CCB] Error al obtener /relatorio:', error);
    res.status(502).json({ error: 'Error al conectar con el servicio de Relatorio' });
  }
});

// Todas las demás rutas de servicios (países, estados, ciudades, localidades, cultos, detalles)
router.post('/service/:endpoint', async (req, res) => {
  const endpoint = req.params.endpoint;
  const cacheKey = endpoint + JSON.stringify(req.body);

  if (cache[cacheKey] && (Date.now() - cache[cacheKey].timestamp < CACHE_TTL)) {
    console.log(`[CACHE HIT] ${endpoint}`);
    return res.status(200).send(cache[cacheKey].data);
  }

  console.log(`[CACHE MISS] Fetching from Brazil: ${endpoint}`);
  try {
    const response = await makeCCBRequest(endpoint, req.body);
    const data = await response.text();

    if (response.ok) {
      cache[cacheKey] = {
        timestamp: Date.now(),
        data: data
      };
      // Si la respuesta es JSON, enviarla con header adecuado
      try {
        JSON.parse(data);
        res.setHeader('Content-Type', 'application/json');
      } catch {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
      }
      return res.status(response.status).send(data);
    } else {
      // Una redirección aquí significa que Brasil rechazó la consulta incluso con sesión nueva.
      return res.status(response.status < 400 ? 502 : response.status).send(data);
    }
  } catch (error) {
    console.error(`[CCB] Error en servicio ${endpoint}:`, error);
    const demoro = error.name === 'TimeoutError';
    res.status(demoro ? 504 : 502).json({
      error: demoro
        ? 'El servicio de Brasil está tardando demasiado. Intente nuevamente.'
        : 'Error al consultar Relatorio'
    });
  }
});

module.exports = router;
