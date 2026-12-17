'use client';
// The live map in the Merge demo: MapLibre on OpenFreeMap vector tiles (no key), the sample commute,
// its I-85 Express Lanes stretch, the driver moving along it, and the visitor's real GPS position when shared.
import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { ROUTE, EXPRESS, PICKUP_INDEX, along, type LngLat } from '@/lib/merge-demo';

const STYLE = 'https://tiles.openfreemap.org/styles/dark';

function dot(cls: string, label?: string) {
  const el = document.createElement('div');
  el.className = `mg-marker ${cls}`;
  if (label) el.setAttribute('aria-label', label);
  return el;
}

export function MergeMap({ mode, driverT, user, height = 240 }: { mode: 'overview' | 'pickup' | 'trip'; driverT: number | null; user: LngLat | null; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const driver = useRef<maplibregl.Marker | null>(null);
  const me = useRef<maplibregl.Marker | null>(null);

  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({ container: box.current, style: STYLE, bounds: [[-84.40, 33.77], [-84.13, 34.0]], fitBoundsOptions: { padding: 28 }, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false });
    map.current = m;
    m.on('load', () => {
      m.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      m.addSource('route', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ROUTE } } });
      m.addSource('express', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ROUTE.slice(EXPRESS.from, EXPRESS.to + 1) } } });
      m.addLayer({ id: 'route-glow', type: 'line', source: 'route', paint: { 'line-color': '#47C1C4', 'line-width': 12, 'line-opacity': 0.18 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
      m.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#47C1C4', 'line-width': 5 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
      m.addLayer({ id: 'express', type: 'line', source: 'express', paint: { 'line-color': '#FF9A5C', 'line-width': 5, 'line-dasharray': [1.5, 1] }, layout: { 'line-cap': 'round' } });
      new maplibregl.Marker({ element: dot('mg-start', 'Driver start') }).setLngLat(ROUTE[0]).addTo(m);
      new maplibregl.Marker({ element: dot('mg-pickup', 'Pickup') }).setLngLat(ROUTE[PICKUP_INDEX]).addTo(m);
      new maplibregl.Marker({ element: dot('mg-work', 'Work') }).setLngLat(ROUTE[ROUTE.length - 1]).addTo(m);
    });
    return () => { m.remove(); map.current = null; driver.current = null; me.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (driverT == null) { driver.current?.remove(); driver.current = null; return; }
    const at = along(ROUTE, driverT);
    if (!driver.current) driver.current = new maplibregl.Marker({ element: dot('mg-car', 'Driver') }).setLngLat(at).addTo(m);
    else driver.current.setLngLat(at);
    if (mode !== 'overview') m.setCenter(at);
  }, [driverT, mode]);

  useEffect(() => {
    const m = map.current;
    if (!m || mode === 'overview') return;
    m.setZoom(mode === 'pickup' ? 12.4 : 11.4);
  }, [mode]);

  useEffect(() => {
    const m = map.current;
    if (!m || mode !== 'overview') return;
    m.fitBounds([[-84.40, 33.77], [-84.13, 34.0]], { padding: 28, duration: 600 });
  }, [mode]);

  useEffect(() => {
    const m = map.current;
    if (!m || !user) return;
    if (!me.current) {
      me.current = new maplibregl.Marker({ element: dot('mg-me', 'You') }).setLngLat(user).addTo(m);
      m.flyTo({ center: user, zoom: 13, duration: 1200 });
    } else me.current.setLngLat(user);
  }, [user]);

  return <div ref={box} className="mg-map" style={{ height }} role="region" aria-label="Live map of the sample commute" />;
}

