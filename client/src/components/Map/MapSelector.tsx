/// <reference types="@types/google.maps" />
import { useState, useEffect, useMemo, useRef } from 'react';
import {
  APIProvider,
  Map,
  AdvancedMarker,
  InfoWindow,
  useMap,
  useMapsLibrary
} from '@vis.gl/react-google-maps';

export interface LegendCategory {
  id: string;
  name: string;
  color: string;
}

export interface Congregacion {
  id: string;
  nombre: string;
  ubicacion: string;
  lat: number;
  lng: number;
  leyendaId: string;
}

export interface Hermano {
  id: number;
  nombre: string;
  categoria: 'casado' | 'joven' | 'nino';
  bautizado: boolean;
  testimoniado: boolean;
  familia: number | null;
  direccion: string | null;
  lat: number;
  lng: number;
  ubicacionAproximada: boolean;
}

type FiltroMapa = 'todos' | 'casas' | 'hermanos';

// Fucsia: los negocios de Google usan azul, naranja, verde, rojo y morado; este color no se confunde con ellos.
const HERMANO_COLOR = '#c026d3';
// Con este zoom o más cerca, cada hermano muestra su nombre sobre el marcador.
const ZOOM_MOSTRAR_NOMBRES = 16;
const CATEGORIA_LABEL: Record<Hermano['categoria'], string> = {
  casado: 'Casado/a',
  joven: 'Joven',
  nino: 'Niño/a',
};

interface MapSelectorProps {
  onClose?: () => void;
  isReadOnly?: boolean;
  inline?: boolean;
  /** Muestra a los hermanos en el mapa (datos privados: solo para usuarios con sesión). */
  showHermanos?: boolean;
}

const DEFAULT_CENTER = { lat: -9.189967, lng: -75.015152 };

// Varios hermanos de una misma casa comparten coordenadas: se reparten en círculo
// alrededor del punto real para que cada uno sea visible y se pueda tocar.
function spreadHermanos(hermanos: Hermano[]): Array<Hermano & { displayLat: number; displayLng: number }> {
  // OJO: `Map` está importado como componente de Google Maps, por eso se usa un objeto plano.
  const groups: Record<string, Hermano[]> = {};
  hermanos.forEach((h) => {
    const key = `${h.lat.toFixed(5)},${h.lng.toFixed(5)}`;
    (groups[key] ??= []).push(h);
  });

  const result: Array<Hermano & { displayLat: number; displayLng: number }> = [];
  Object.values(groups).forEach((members) => {
    const n = members.length;
    const radius = n === 1 ? 0 : 0.00006 + 0.00002 * n;
    members.forEach((h, i) => {
      const angle = (2 * Math.PI * i) / n;
      result.push({
        ...h,
        displayLat: h.lat + radius * Math.sin(angle),
        displayLng: h.lng + radius * Math.cos(angle),
      });
    });
  });
  return result;
}

export default function MapSelector({ onClose, isReadOnly = false, inline = false, showHermanos = false }: MapSelectorProps) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const [isSatellite, setIsSatellite] = useState(false);
  // Ampliar: el mapa incrustado pasa a ocupar toda la pantalla (solo aplica al modo `inline`).
  const [isExpanded, setIsExpanded] = useState(false);
  const expanded = inline && isExpanded;

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  // Avisa a Google Maps de que el contenedor cambió de tamaño.
  useEffect(() => {
    const id = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
    return () => window.clearTimeout(id);
  }, [expanded]);

  if (!apiKey) {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
        <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6 flex flex-col gap-4 relative animate-in fade-in zoom-in-95 duration-200">
           <button onClick={onClose} className="absolute top-4 right-4 text-gray-500 hover:text-gray-800">
             <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
           </button>
           <h3 className="text-xl font-bold text-red-600">Error de Configuración</h3>
           <p className="text-gray-700">Falta la clave de API de Google Maps (VITE_GOOGLE_MAPS_API_KEY) en tu archivo .env.</p>
           <p className="text-sm text-gray-500">Por favor, agrega la clave y reinicia el servidor de desarrollo.</p>
        </div>
      </div>
    );
  }

  return (
    <APIProvider apiKey={apiKey}>
      <div className={
        expanded
          ? "fixed inset-0 z-[100] w-full h-full flex flex-col bg-white"
          : inline
            ? "w-full h-full min-h-[500px] flex flex-col bg-white rounded-lg shadow-sm border border-gray-200"
            : "fixed inset-0 z-[100] bg-white flex flex-col animate-in fade-in zoom-in-95 duration-200"
      }>
        {!inline && (
          <div className="px-3.5 sm:px-5 py-2 sm:py-2.5 flex justify-between items-center bg-[#d4d9e2] text-ccb-dark shrink-0 shadow-sm z-10 border-b border-black/5">
            <h2 className="text-xs sm:text-sm font-semibold tracking-wider uppercase text-ccb-dark">
              {isReadOnly ? "Puntos de Referencia" : "Registrar Casa de Oración"}
            </h2>
            <button 
              onClick={onClose}
              className="p-1.5 hover:bg-black/10 rounded-full transition-colors text-ccb-dark"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>
        )}
        <div className="flex-1 flex flex-col md:flex-row min-h-0 relative">
          {!isReadOnly && (
            // Al ampliar, el formulario se oculta (sin desmontarlo, para no perder lo escrito).
            <div className={`w-full md:w-80 lg:w-96 border-t md:border-t-0 md:border-r p-5 overflow-y-auto bg-white ${expanded ? 'hidden' : 'flex flex-col'} shrink-0 order-2 md:order-1 z-10 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.1)] md:shadow-none`}>
              <MapInteractionForm onClose={() => onClose && onClose()} />
            </div>
          )}
          <div className="flex-1 relative min-h-[40vh] md:min-h-0 order-1 md:order-2">
            <Map
              mapId={import.meta.env.VITE_GOOGLE_MAP_ID || 'DEMO_MAP_ID'}
              defaultZoom={6}
              defaultCenter={DEFAULT_CENTER}
              gestureHandling={'greedy'}
              disableDefaultUI={true}
              clickableIcons={false}
              mapTypeId={isSatellite ? 'hybrid' : 'roadmap'}
            >
              <MapMarkerAndSearch isReadOnly={isReadOnly} showHermanos={showHermanos} />
            </Map>

            {/* Botones del mapa: satélite y ampliar */}
            <div className="absolute top-3.5 right-3.5 sm:top-4 sm:right-4 z-10 flex flex-col gap-2">
              <button
                onClick={() => setIsSatellite(!isSatellite)}
                className="bg-white/95 backdrop-blur-md p-2 sm:p-2.5 rounded-xl shadow-[0_4px_20px_rgb(0,0,0,0.15)] border border-gray-100 text-ccb-dark hover:bg-gray-50 hover:scale-105 transition-all flex items-center justify-center cursor-pointer"
                title={isSatellite ? "Ver como plano" : "Ver como satélite"}
              >
                {isSatellite ? (
                  <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"></polygon><line x1="9" y1="3" x2="9" y2="18"></line><line x1="15" y1="6" x2="15" y2="21"></line></svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M2 12h20"></path><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>
                )}
              </button>
              {inline && (
                <button
                  type="button"
                  onClick={() => setIsExpanded(!isExpanded)}
                  className="bg-white/95 backdrop-blur-md p-2 sm:p-2.5 rounded-xl shadow-[0_4px_20px_rgb(0,0,0,0.15)] border border-gray-100 text-ccb-dark hover:bg-gray-50 hover:scale-105 transition-all flex items-center justify-center cursor-pointer"
                  title={expanded ? "Reducir mapa (Esc)" : "Ampliar mapa a pantalla completa"}
                  aria-label={expanded ? "Reducir mapa" : "Ampliar mapa a pantalla completa"}
                  aria-pressed={expanded}
                >
                  {expanded ? (
                    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"></path></svg>
                  ) : (
                    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"></path></svg>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </APIProvider>
  );
}

// @ts-ignore
function MapInteractionForm({ onClose }: { onClose?: () => void }) {
  const [nombre, setNombre] = useState('');
  const [leyendas, setLeyendas] = useState<LegendCategory[]>([]);
  const [leyendaId, setLeyendaId] = useState('');
  const [locationData, setLocationData] = useState<{lat: number, lng: number, address: string} | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [showSuccess, setShowSuccess] = useState(false);

  useEffect(() => {
    const fetchLeyendas = async () => {
      try {
        const res = await fetch('/api/leyendas');
        if (res.ok) {
          const parsed = await res.json();
          setLeyendas(parsed);
          if (parsed.length > 0) setLeyendaId(parsed[0].id);
        }
      } catch (e) {
        console.error('Error fetching leyendas:', e);
      }
    };
    fetchLeyendas();
  }, []);

  useEffect(() => {
    const handleLocationUpdate = (e: CustomEvent) => {
      setLocationData(e.detail);
    };
    window.addEventListener('map-location-updated', handleLocationUpdate as EventListener);
    return () => window.removeEventListener('map-location-updated', handleLocationUpdate as EventListener);
  }, []);

  const handleSave = async () => {
    setErrorMsg('');
    if (!nombre.trim() || !locationData || !leyendaId) {
      setErrorMsg("Por favor completa todos los campos (nombre, ubicación y categoría).");
      return;
    }

    try {
      const res = await fetch('/api/salas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre,
          ubicacion: locationData.address,
          lat: locationData.lat,
          lng: locationData.lng,
          leyendaId
        })
      });

      if (res.ok) {
        setShowSuccess(true);
        setNombre('');
        setLocationData(null);
        window.dispatchEvent(new Event('congregaciones-updated'));
        window.dispatchEvent(new Event('map-clear-selection'));
      } else {
        const errorData = await res.json();
        setErrorMsg(errorData.error || "Error al guardar el punto de referencia.");
      }
    } catch (error) {
      setErrorMsg("Error de conexión al guardar.");
      console.error(error);
    }
  };

  return (
    <div className="flex flex-col gap-6 h-full">
      <div>
        <label className="block text-sm font-semibold text-ccb-dark mb-2">
          Nombre de la Casa de Oración
        </label>
        <input
          type="text"
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          placeholder="Ej: Congregación Central de Lima"
          className="w-full px-4 py-2 border border-ccb-border rounded focus:ring-2 focus:ring-ccb-blue focus:border-ccb-blue outline-none transition-shadow"
        />
      </div>

      <div>
        <label className="block text-sm font-semibold text-ccb-dark mb-2">
          Categoría / Leyenda
        </label>
        {leyendas.length === 0 ? (
          <div className="text-sm text-red-600 bg-red-50 p-3 rounded border border-red-200">
            No hay leyendas creadas. Debes crear al menos una categoría en el Área Restringida.
          </div>
        ) : (
          <select
            value={leyendaId}
            onChange={(e) => setLeyendaId(e.target.value)}
            className="w-full px-4 py-2 border border-ccb-border rounded focus:ring-2 focus:ring-ccb-blue focus:border-ccb-blue outline-none transition-shadow bg-white"
          >
            {leyendas.map(l => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
        )}
      </div>

      <div>
        <label className="block text-sm font-semibold text-ccb-dark mb-2">
          Ubicación Seleccionada
        </label>
        <textarea
          readOnly
          value={locationData?.address || 'Selecciona un punto en el mapa o busca una dirección...'}
          className="w-full px-4 py-3 border border-ccb-border rounded bg-ccb-gray text-ccb-dark text-sm h-28 resize-none shadow-inner"
        />
        {locationData && (
          <div className="text-xs text-gray-500 mt-2 font-mono bg-ccb-gray p-2 rounded-md">
            Lat: {locationData.lat.toFixed(6)}<br/>
            Lng: {locationData.lng.toFixed(6)}
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="text-sm text-red-600 bg-red-50 p-3 rounded border border-red-200 mt-2">
          {errorMsg}
        </div>
      )}

      <div className="mt-auto pt-4">
        <button
          onClick={handleSave}
          disabled={!nombre.trim() || !locationData || !leyendaId}
          className="w-full bg-ccb-blue text-white font-semibold py-3 px-4 rounded hover:bg-ccb-dark disabled:bg-gray-300 disabled:text-gray-500 disabled:cursor-not-allowed transition-all shadow-md active:scale-[0.98]"
        >
          Guardar Punto de Referencia
        </button>
      </div>

      {showSuccess && (
        <div className="absolute inset-0 z-50 bg-white/95 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center animate-in fade-in zoom-in duration-200">
          <div className="w-16 h-16 bg-green-100 text-green-600 rounded-full flex items-center justify-center mb-4">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
          </div>
          <h3 className="text-xl font-bold text-gray-800 mb-2">¡Punto Registrado!</h3>
          <p className="text-gray-600 mb-6">La casa de oración ha sido registrada con éxito en el mapa.</p>
          <button
            onClick={() => {
              setShowSuccess(false);
            }}
            className="bg-ccb-blue text-white px-8 py-2.5 rounded-lg font-semibold hover:bg-ccb-dark transition-colors shadow-md"
          >
            Aceptar
          </button>
        </div>
      )}
    </div>
  );
}

function MapActionLinks({ lat, lng }: { lat: number; lng: number }) {
  return (
    <div className="flex gap-2 mt-1">
      <a
        href={`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`}
        target="_blank"
        rel="noopener noreferrer"
        className="flex-1 text-center bg-ccb-blue text-white py-1.5 px-2 rounded text-[11px] font-semibold hover:bg-ccb-dark transition-colors shadow-sm flex items-center justify-center gap-1"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"></polygon></svg>
        Ruta
      </a>
      <a
        href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`}
        target="_blank"
        rel="noopener noreferrer"
        className="flex-1 text-center bg-gray-100 text-gray-800 border border-gray-200 py-1.5 px-2 rounded text-[11px] font-semibold hover:bg-gray-200 transition-colors shadow-sm flex items-center justify-center gap-1"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
        Street View
      </a>
    </div>
  );
}

function MapMarkerAndSearch({ isReadOnly, showHermanos }: { isReadOnly: boolean; showHermanos: boolean }) {
  const map = useMap();
  const places = useMapsLibrary('places');
  const geocoding = useMapsLibrary('geocoding');
  const [markerPosition, setMarkerPosition] = useState<google.maps.LatLngLiteral | null>(null);
  const [savedMarkers, setSavedMarkers] = useState<Congregacion[]>([]);
  const [leyendas, setLeyendas] = useState<LegendCategory[]>([]);
  const [selectedSavedMarker, setSelectedSavedMarker] = useState<Congregacion | null>(null);
  const [hermanos, setHermanos] = useState<Hermano[]>([]);
  const [selectedHermanoId, setSelectedHermanoId] = useState<number | null>(null);
  const [filtro, setFiltro] = useState<FiltroMapa>('todos');
  const [zoom, setZoom] = useState(6);
  // Solo en celulares y en el mapa de administración: la leyenda empieza plegada.
  const [legendOpen, setLegendOpen] = useState(false);
  const [servicios, setServicios] = useState<any[]>([]);
  const [markerSearchQuery, setMarkerSearchQuery] = useState('');
  const [showSearchResults, setShowSearchResults] = useState(false);
  
  const inputRef = useRef<HTMLInputElement>(null);
  const searchBoxRef = useRef<google.maps.places.SearchBox | null>(null);

  // Load saved markers & legends
  useEffect(() => {
    // Load legends
    const loadLeyendas = async () => {
      try {
        const res = await fetch('/api/leyendas');
        if (res.ok) setLeyendas(await res.json());
      } catch(e) {
        console.error(e);
      }
    };

    const loadCongregaciones = async () => {
      try {
        const res = await fetch('/api/salas');
        if (res.ok) {
          const parsed = await res.json();
          setSavedMarkers(parsed);
        }
      } catch (e) {
        console.error("Error al cargar congregaciones", e);
      }
    };

    loadLeyendas();

    const loadServicios = async () => {
      try {
        const res = await fetch('/api/servicios');
        if (res.ok) {
          setServicios(await res.json());
        }
      } catch (e) {
        console.error("Error al cargar servicios", e);
      }
    };

    // Datos privados: el servidor solo responde con sesión iniciada (si no, queda vacío).
    const loadHermanos = async () => {
      if (!showHermanos) return;
      try {
        const res = await fetch('/api/hermanos', { credentials: 'include' });
        if (res.ok) {
          setHermanos(await res.json());
        }
      } catch (e) {
        console.error("Error al cargar hermanos", e);
      }
    };

    const handleClearSelection = () => {
      setMarkerPosition(null);
      setSelectedSavedMarker(null);
      setSelectedHermanoId(null);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    };

    loadCongregaciones();
    loadServicios();
    loadHermanos();

    window.addEventListener('congregaciones-updated', loadCongregaciones);
    window.addEventListener('servicios_registrados-updated', loadServicios);
    window.addEventListener('map-clear-selection', handleClearSelection);
    return () => {
      window.removeEventListener('congregaciones-updated', loadCongregaciones);
      window.removeEventListener('servicios_registrados-updated', loadServicios);
      window.removeEventListener('map-clear-selection', handleClearSelection);
    };
  }, [showHermanos]);

  // Zoom actual del mapa (para mostrar los nombres de los hermanos solo cuando hay espacio)
  useEffect(() => {
    if (!map) return;
    const update = () => setZoom(map.getZoom() ?? 6);
    update();
    const listener = map.addListener('zoom_changed', update);
    return () => google.maps.event.removeListener(listener);
  }, [map]);

  // Setup SearchBox
  useEffect(() => {
    if (!places || !inputRef.current || isReadOnly) return;
    
    searchBoxRef.current = new places.SearchBox(inputRef.current);
    
    if (map) {
      searchBoxRef.current.bindTo('bounds', map);
    }

    const listener = searchBoxRef.current.addListener('places_changed', () => {
      const placesResult = searchBoxRef.current?.getPlaces();
      if (!placesResult || placesResult.length === 0) return;

      const place = placesResult[0];
      if (!place.geometry || !place.geometry.location) return;

      const newPos = {
        lat: place.geometry.location.lat(),
        lng: place.geometry.location.lng()
      };

      setMarkerPosition(newPos);
      if (map) {
        map.setCenter(newPos);
        map.setZoom(16);
      }
      
      emitLocationUpdate(newPos, place.formatted_address || place.name || '');
    });

    return () => {
      google.maps.event.removeListener(listener);
    };
  }, [places, map]);

  // Click on map
  useEffect(() => {
    if (!map) return;
    
    const clickListener = map.addListener('click', async (e: google.maps.MapMouseEvent) => {
      // Siempre cerrar el popup al hacer clic en cualquier parte del mapa
      setSelectedSavedMarker(null);
      setSelectedHermanoId(null);

      if (isReadOnly) return;

      if (!e.latLng) return;
      const newPos = { lat: e.latLng.lat(), lng: e.latLng.lng() };
      setMarkerPosition(newPos);
      
      // Reverse Geocoding to get address
      if (geocoding) {
        const geocoder = new geocoding.Geocoder();
        try {
          const response = await geocoder.geocode({ location: newPos });
          const address = response.results[0]?.formatted_address || "Dirección aproximada (haz clic para ser más preciso)";
          emitLocationUpdate(newPos, address);
          
          if (inputRef.current) {
            inputRef.current.value = address;
          }
        } catch (error) {
          console.error("Error al obtener la dirección:", error);
          emitLocationUpdate(newPos, "Dirección desconocida");
        }
      } else {
         emitLocationUpdate(newPos, "Dirección desconocida");
      }
    });

    const contextMenuListener = map.addListener('contextmenu', (e: google.maps.MapMouseEvent) => {
      e.stop();
      setMarkerPosition(null);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
      // Emitir null para limpiar el formulario
      const event = new CustomEvent('map-location-updated', { detail: null });
      window.dispatchEvent(event);
    });

    return () => {
      google.maps.event.removeListener(clickListener);
      google.maps.event.removeListener(contextMenuListener);
    };
  }, [map, geocoding]);

  const emitLocationUpdate = (pos: google.maps.LatLngLiteral, address: string) => {
    const event = new CustomEvent('map-location-updated', {
      detail: { ...pos, address }
    });
    window.dispatchEvent(event);
  };

  const showCasas = filtro !== 'hermanos';
  const showHermanosLayer = showHermanos && hermanos.length > 0 && filtro !== 'casas';
  const hermanosDisplay = useMemo(() => spreadHermanos(hermanos), [hermanos]);
  const selectedHermano = hermanosDisplay.find(h => h.id === selectedHermanoId) ?? null;

  const handleSelectMarker = (marker: Congregacion) => {
    if (map) {
      map.setCenter({ lat: marker.lat, lng: marker.lng });
      map.setZoom(16);
    }
    setSelectedHermanoId(null);
    setSelectedSavedMarker(marker);
    setMarkerSearchQuery('');
    setShowSearchResults(false);
  };

  const handleSelectHermano = (hermano: Hermano) => {
    const shown = hermanosDisplay.find(h => h.id === hermano.id);
    if (map && shown) {
      map.setCenter({ lat: shown.displayLat, lng: shown.displayLng });
      map.setZoom(18);
    }
    setSelectedSavedMarker(null);
    setSelectedHermanoId(hermano.id);
    setMarkerSearchQuery('');
    setShowSearchResults(false);
  };

  const query = markerSearchQuery.toLowerCase();
  const filteredSavedMarkers = markerSearchQuery && showCasas
    ? savedMarkers.filter(m => m.nombre.toLowerCase().includes(query))
    : [];
  const filteredHermanos = markerSearchQuery && showHermanosLayer
    ? hermanos.filter(h => h.nombre.toLowerCase().includes(query))
    : [];
  const hasSearchResults = filteredSavedMarkers.length > 0 || filteredHermanos.length > 0;

  return (
    <>
      {!isReadOnly && (
        <div className="absolute top-4 left-3 right-16 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-11/12 sm:max-w-md z-10">
          <input
            ref={inputRef}
            type="text"
            placeholder="Busca una calle, ciudad o punto..."
            className="w-full bg-white px-5 py-3 rounded-full shadow-lg border-0 outline-none focus:ring-2 focus:ring-ccb-blue text-sm font-medium text-ccb-dark"
          />
        </div>
      )}

      {/* Buscador de Puntos Guardados */}
      <div className={`absolute ${!isReadOnly ? 'top-20' : 'top-3.5 sm:top-4'} left-3 right-16 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-11/12 sm:max-w-md z-10`}>
        <div className="relative">
          <input
            type="text"
            placeholder={showHermanosLayer ? "Buscar congregación o hermano por nombre..." : "Buscar congregación por nombre..."}
            value={markerSearchQuery}
            onChange={(e) => {
              setMarkerSearchQuery(e.target.value);
              setShowSearchResults(true);
            }}
            onFocus={() => setShowSearchResults(true)}
            className="w-full bg-white pl-4 sm:pl-5 pr-11 py-2.5 sm:py-3 rounded-full shadow-lg border border-gray-100 outline-none focus:ring-2 focus:ring-ccb-blue text-xs sm:text-sm font-medium text-ccb-dark"
          />
          {/* Icono de Lupa */}
          <div className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">
             <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
          </div>
          
          {showSearchResults && markerSearchQuery && (
            <div className="absolute top-full left-0 right-0 mt-2 bg-white rounded-xl shadow-xl overflow-hidden max-h-60 overflow-y-auto border border-gray-100">
              {hasSearchResults ? (
                <>
                  {filteredSavedMarkers.map(m => (
                    <button
                      key={`sala-${m.id}`}
                      onClick={() => handleSelectMarker(m)}
                      className="w-full text-left px-4 py-3 hover:bg-gray-50 border-b border-gray-100 last:border-0 transition-colors"
                    >
                      <p className="font-bold text-sm text-ccb-dark">{m.nombre}</p>
                      <p className="text-xs text-gray-500 truncate mt-0.5">{m.ubicacion}</p>
                    </button>
                  ))}
                  {filteredHermanos.map(h => (
                    <button
                      key={`hermano-${h.id}`}
                      onClick={() => handleSelectHermano(h)}
                      className="w-full text-left px-4 py-3 hover:bg-gray-50 border-b border-gray-100 last:border-0 transition-colors"
                    >
                      <p className="font-bold text-sm text-ccb-dark">{h.nombre}</p>
                      <p className="text-xs mt-0.5 truncate" style={{ color: HERMANO_COLOR }}>
                        Hermano · {CATEGORIA_LABEL[h.categoria]}
                      </p>
                    </button>
                  ))}
                </>
              ) : (
                <div className="px-4 py-3 text-sm text-gray-500 text-center">
                  {showHermanosLayer ? "No se encontraron congregaciones ni hermanos con ese nombre." : "No se encontraron congregaciones con ese nombre."}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {(leyendas.length > 0 || (showHermanos && hermanos.length > 0)) && (
        <div className={`absolute left-4 sm:bottom-6 sm:left-6 bg-white/95 backdrop-blur-md p-2.5 sm:p-4 rounded shadow-lg border border-ccb-border overflow-y-auto max-w-[200px] sm:max-w-none text-xs sm:text-sm ${
          isReadOnly
            ? 'bottom-4 z-10 max-h-[30vh] sm:max-h-[40vh]'
            : 'bottom-7 z-20 md:z-10 max-h-[calc(100%-3.5rem)] md:max-h-[40vh]'
        }`}>
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => setLegendOpen(!legendOpen)}
              aria-expanded={legendOpen}
              className="md:hidden block w-full text-left px-1 py-1 text-xs font-bold text-ccb-dark"
            >
              {legendOpen ? 'Cerrar ✕' : 'Filtros y leyenda'}
            </button>
          )}
          <div className={isReadOnly ? '' : legendOpen ? 'mt-2 md:mt-0' : 'hidden md:block'}>
            {showHermanos && hermanos.length > 0 && (
              <div className="mb-2 sm:mb-3 pb-2 sm:pb-3 border-b border-ccb-border">
                <h4 className="text-xs sm:text-sm font-bold text-ccb-dark mb-1.5 sm:mb-2">Mostrar</h4>
                <div className="flex flex-col gap-1" role="radiogroup" aria-label="Filtrar puntos del mapa">
                  {([
                    ['todos', 'Todos'],
                    ['casas', 'Solo casas de oración'],
                    ['hermanos', 'Solo hermanos'],
                  ] as Array<[FiltroMapa, string]>).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={filtro === value}
                      onClick={() => {
                        setFiltro(value);
                        setSelectedSavedMarker(null);
                        setSelectedHermanoId(null);
                        setLegendOpen(false);
                      }}
                      className={`text-left px-2 py-1 rounded text-xs sm:text-sm font-medium transition-colors ${
                        filtro === value ? 'bg-ccb-blue text-white' : 'text-ccb-dark hover:bg-gray-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <h4 className="text-xs sm:text-sm font-bold text-ccb-dark mb-2 sm:mb-3 border-b border-ccb-border pb-1.5 sm:pb-2">Leyenda</h4>
            <div className="flex flex-col gap-2 sm:gap-3">
              {showCasas && leyendas.map((item) => (
                <div key={item.id} className="flex items-center gap-2 sm:gap-3">
                  <div className="w-3.5 h-3.5 sm:w-4 sm:h-4 rounded-full shadow-sm border border-black/10 shrink-0" style={{ backgroundColor: item.color }}></div>
                  <span className="text-xs sm:text-sm font-medium text-ccb-dark truncate">{item.name}</span>
                </div>
              ))}
              {showHermanosLayer && (
                <div className="flex items-center gap-2 sm:gap-3">
                  <div className="w-3.5 h-3.5 sm:w-4 sm:h-4 shadow-sm border-2 border-white ring-1 ring-black/10 shrink-0" style={{ backgroundColor: HERMANO_COLOR, borderRadius: '50% 50% 50% 0', transform: 'rotate(-45deg)' }}></div>
                  <span className="text-xs sm:text-sm font-medium text-ccb-dark truncate">Hermanos</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showCasas && savedMarkers.map((marker, idx) => {
        const category = leyendas.find(l => l.id === marker.leyendaId);
        const markerColor = category ? category.color : '#c00';
        return (
          <AdvancedMarker 
            key={marker.id || idx} 
            position={{ lat: marker.lat, lng: marker.lng }} 
            title={marker.nombre}
            onClick={() => setSelectedSavedMarker(marker)}
          >
             <div className="flex flex-col items-center group relative cursor-pointer">
               <div className="bg-white px-2 py-1 rounded shadow text-xs font-bold text-ccb-dark mb-1 pointer-events-none whitespace-nowrap border border-black/5 uppercase">
                 {marker.nombre}
               </div>
               <div className="text-white p-1.5 rounded-full border-2 border-white shadow-md transition-transform group-hover:scale-110" style={{ backgroundColor: markerColor }}>
                 <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
               </div>
             </div>
          </AdvancedMarker>
        );
      })}

      {selectedSavedMarker && (() => {
        // Calcular totales para esta sala
        // Un servicio puede no tener sala asignada (sala_oracion llega null): se ignora.
        const serviciosSala = servicios.filter(s => s.sala_oracion?.toUpperCase() === selectedSavedMarker.nombre.toUpperCase());
        
        let bautizosHombres = 0;
        let bautizosMujeres = 0;
        let santaCenaHombres = 0;
        let santaCenaMujeres = 0;
        
        serviciosSala.forEach(s => {
          if (s.tipo === 'bautizo') {
            bautizosHombres += s.hombres;
            bautizosMujeres += s.mujeres;
          } else if (s.tipo === 'santa_cena') {
            santaCenaHombres += s.hombres;
            santaCenaMujeres += s.mujeres;
          }
        });
        
        const totalBautizos = bautizosHombres + bautizosMujeres;
        const totalSantaCena = santaCenaHombres + santaCenaMujeres;

        return (
          <InfoWindow
            position={{ lat: selectedSavedMarker.lat, lng: selectedSavedMarker.lng }}
            onCloseClick={() => setSelectedSavedMarker(null)}
            headerDisabled={true}
          >
            <div className="p-2 max-w-[240px]">
              <h3 className="font-bold text-ccb-dark text-sm mb-1 uppercase">{selectedSavedMarker.nombre}</h3>
              <p className="text-xs text-gray-600 mb-3 line-clamp-2">{selectedSavedMarker.ubicacion}</p>
              
              {!isReadOnly && (
                <div className="mb-3 space-y-2 border-t border-gray-200 pt-2">
                  <div>
                    <p className="text-xs font-bold text-ccb-dark">Bautizos ({totalBautizos})</p>
                    <p className="text-[10px] text-gray-500">Hombres: {bautizosHombres} | Mujeres: {bautizosMujeres}</p>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-ccb-dark">Santas Cenas ({totalSantaCena})</p>
                    <p className="text-[10px] text-gray-500">Hombres: {santaCenaHombres} | Mujeres: {santaCenaMujeres}</p>
                  </div>
                </div>
              )}

              <MapActionLinks lat={selectedSavedMarker.lat} lng={selectedSavedMarker.lng} />
            </div>
          </InfoWindow>
        );
      })()}

      {showHermanosLayer && hermanosDisplay.map((h) => (
        <AdvancedMarker
          key={`hermano-${h.id}`}
          position={{ lat: h.displayLat, lng: h.displayLng }}
          title={h.nombre}
          zIndex={selectedHermanoId === h.id ? 2 : 1}
          onClick={() => {
            setSelectedSavedMarker(null);
            setSelectedHermanoId(h.id);
          }}
        >
          {/* Forma de gota (distinta de los círculos de los negocios de Google); la punta marca el lugar. */}
          <div className="group flex flex-col items-center cursor-pointer pb-[6px]">
            {(zoom >= ZOOM_MOSTRAR_NOMBRES || selectedHermanoId === h.id) && (
              <div
                className="mb-1.5 px-1.5 py-0.5 rounded bg-white text-[10px] font-bold uppercase whitespace-nowrap border shadow pointer-events-none"
                style={{ color: HERMANO_COLOR, borderColor: HERMANO_COLOR }}
              >
                {h.nombre}
              </div>
            )}
            <div
              className="relative w-7 h-7 border-2 border-white shadow-lg transition-transform group-hover:scale-110"
              style={{ backgroundColor: HERMANO_COLOR, borderRadius: '50% 50% 50% 0', transform: 'rotate(-45deg)' }}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="white"
                className="absolute inset-0 m-auto"
                style={{ transform: 'rotate(45deg)' }}
              >
                <path d="M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0 2c-4.4 0-8 2.2-8 5v3h16v-3c0-2.8-3.6-5-8-5z"></path>
              </svg>
            </div>
          </div>
        </AdvancedMarker>
      ))}

      {showHermanosLayer && selectedHermano && (() => {
        const miembros = selectedHermano.familia != null
          ? hermanos.filter(h => h.familia === selectedHermano.familia).length
          : 1;
        return (
          <InfoWindow
            position={{ lat: selectedHermano.displayLat, lng: selectedHermano.displayLng }}
            onCloseClick={() => setSelectedHermanoId(null)}
            headerDisabled={true}
          >
            <div className="p-2 max-w-[240px]">
              <p className="text-[10px] font-bold uppercase tracking-wide mb-0.5" style={{ color: HERMANO_COLOR }}>Hermano</p>
              <h3 className="font-bold text-ccb-dark text-sm mb-1 uppercase">{selectedHermano.nombre}</h3>
              <div className="flex flex-wrap gap-1 mb-2">
                <span className="text-[10px] font-semibold bg-gray-100 text-gray-700 px-1.5 py-0.5 rounded">{CATEGORIA_LABEL[selectedHermano.categoria]}</span>
                {selectedHermano.bautizado && <span className="text-[10px] font-semibold bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded">Bautizado</span>}
                {selectedHermano.testimoniado && <span className="text-[10px] font-semibold bg-green-50 text-green-700 px-1.5 py-0.5 rounded">Testimoniado</span>}
              </div>
              {selectedHermano.direccion && (
                <p className="text-xs text-gray-600 mb-1 line-clamp-2">{selectedHermano.direccion}</p>
              )}
              <p className="text-[11px] text-gray-500 mb-2">
                {miembros > 1 ? `Familia de ${miembros} miembros registrados` : 'Registrado individualmente'}
              </p>
              {selectedHermano.ubicacionAproximada && (
                <p className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-1 mb-2">
                  Ubicación aproximada: el punto indica la zona, no la casa exacta.
                </p>
              )}
              <MapActionLinks lat={selectedHermano.lat} lng={selectedHermano.lng} />
            </div>
          </InfoWindow>
        );
      })()}

      {markerPosition && (
        <AdvancedMarker position={markerPosition} />
      )}
    </>
  );
}
