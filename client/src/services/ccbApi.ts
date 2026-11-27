import type { CCBDropdownResponse, SearchServiceParams } from '../types/ccb';

// Si el servidor no responde en este tiempo se corta la espera y se ofrece reintentar.
const TIEMPO_LIMITE_MS = 30_000;

/**
 * Función genérica para hacer peticiones POST a la API de CCB.
 * La sesión con Brasil la maneja el servidor: el navegador no necesita pedir ningún token.
 */
async function apiPost(endpoint: string, bodyData: URLSearchParams | null = null): Promise<string> {
  // AbortController en vez de AbortSignal.timeout: funciona también en teléfonos antiguos.
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), TIEMPO_LIMITE_MS);

  try {
    const response = await fetch(`/api/ccb/service/${endpoint}`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: bodyData ? bodyData.toString() : null,
      signal: control.signal
    });

    if (!response.ok) {
      throw new Error(`Error en la petición a ${endpoint}: ${response.status}`);
    }

    return await response.text();
  } finally {
    clearTimeout(reloj);
  }
}

async function apiLista(endpoint: string, params: URLSearchParams | null = null): Promise<CCBDropdownResponse> {
  return JSON.parse(await apiPost(endpoint, params));
}

/**
 * Obtener Países
 */
export async function getPaises(): Promise<CCBDropdownResponse> {
  return apiLista('pais-relatorio');
}

/**
 * Obtener Estados
 */
export async function getEstados(codigoPais: string): Promise<CCBDropdownResponse> {
  const params = new URLSearchParams();
  params.append('codigoPais', codigoPais);
  return apiLista('estado-relatorio', params);
}

/**
 * Obtener Ciudades
 */
export async function getCidades(codigoEstado: string): Promise<CCBDropdownResponse> {
  const params = new URLSearchParams();
  params.append('codigoEstado', codigoEstado);
  return apiLista('cidade-relatorio', params);
}

/**
 * Búsqueda por Nombre (Localidad)
 * Devuelve un HTML en formato texto
 */
export async function searchByName(search: string, pagina: number = 1): Promise<string> {
  const params = new URLSearchParams();
  params.append('search', search);
  params.append('pagina', pagina.toString());
  return apiPost('localidade-relatorio', params);
}

/**
 * Búsqueda por Servicio
 * Devuelve un HTML en formato texto
 */
export async function searchByService(searchParams: SearchServiceParams): Promise<string> {
  const params = new URLSearchParams();
  if (searchParams.codigoPais) params.append('codigoPais', searchParams.codigoPais);
  if (searchParams.codigoEstado) params.append('codigoEstado', searchParams.codigoEstado);
  if (searchParams.codigoCidade) params.append('codigoCidade', searchParams.codigoCidade);
  if (searchParams.tipoCulto.length > 0) params.append('tipoCulto', searchParams.tipoCulto.join(','));
  if (searchParams.diaSemana.length > 0) params.append('diaSemana', searchParams.diaSemana.join(','));
  if (searchParams.periodo.length > 0) params.append('periodo', searchParams.periodo.join(','));
  params.append('pagina', searchParams.pagina.toString());

  return apiPost('servico-relatorio', params);
}

/**
 * Detalles de una Localidad
 * Devuelve un HTML en formato texto
 */
export async function getLocalidadeDetalhe(codigo: string): Promise<string> {
  const params = new URLSearchParams();
  params.append('codigo', codigo);
  return apiPost('localidade-detalhe', params);
}
