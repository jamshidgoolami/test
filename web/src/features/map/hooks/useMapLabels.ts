import { useEffect } from 'react';
import L from 'leaflet';

import { LABEL_ANCHOR_LAYER, POI_ANCHOR_LAYER } from '../../../lib/mapStyle';
import { escapeLabel, LABEL_ORDER, labelSize, labelVisible } from '../lib/mapLabels';
import { poiCategory, poiLabelHtml, poiOrder, poiVisible } from '../lib/poiLabels';
import type { PoiSearchItem } from '../lib/poiSearch';
import type { GlFeature, GlMap } from '../model/vector';

/** حداکثر نشان اماکنی که در یک نما رسم می‌شود؛ بقیه در زوم‌های نزدیک‌تر می‌آیند. */
const POI_LIMIT = 220;

/**
 * برچسب‌های نقشه:
 *   • نام شهر/استان از لایهٔ لنگر «place» خوانده و با HTML نوشته می‌شود.
 *   • اماکن (رستوران، پارکینگ، پمپ بنزین، فروشگاه و…) از لایهٔ «poi» خوانده
 *     می‌شوند و هر کدام آیکون دستهٔ خودش را بالای نام می‌گیرد؛ هر دو با هم در
 *     یک عنصر رسم می‌شوند تا همیشه با هم دیده و با هم مخفی شوند.
 * چیدمان هر دو با یک گذر برخورد انجام می‌شود تا نام شهرها اولویت داشته باشد.
 */
export function useMapLabels({
  mapRef,
  ready,
  vectorMaps,
  vectorMapsTick,
  showPois,
  onPois,
}: {
  mapRef: React.RefObject<L.Map | null>;
  ready: boolean;
  vectorMaps: React.RefObject<Map<number, GlMap>>;
  vectorMapsTick: number;
  /** نمایش یا پنهان‌کردن اماکن (آیکون و نام)؛ نام شهرها همیشه می‌مانند. */
  showPois: boolean;
  /**
   * اماکنِ نمای فعلی را به صفحه می‌دهد تا کادر جست‌وجو در همان‌ها جست‌وجو کند.
   * حتی وقتی نمایش اماکن خاموش است هم پر می‌شود تا جست‌وجو همچنان نتیجه بدهد.
   */
  onPois?: (pois: PoiSearchItem[]) => void;
}) {
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || vectorMapsTick === 0) return;
    if (!map.getPane('nw-labels')) {
      const pane = map.createPane('nw-labels');
      pane.style.zIndex = '430';
      pane.style.pointerEvents = 'none';
    }
    const group = L.layerGroup([], { pane: 'nw-labels' } as L.LayerOptions).addTo(map);
    let timer = 0;
    let retries = 0;

    // پرس‌وجو تنها وقتی معنا دارد که استایل کامل بار شده و لایهٔ لنگر در آن باشد؛
    // وگرنه MapLibre خطای «لایه وجود ندارد» می‌دهد. تا آماده‌شدن، کوتاه‌مدت تکرار می‌شود.
    const isReady = (gl: GlMap) => {
      const g = gl as unknown as { isStyleLoaded?: () => boolean; getLayer?: (id: string) => unknown };
      if (g.isStyleLoaded && !g.isStyleLoaded()) return false;
      // فایل‌هایی که لایهٔ place ندارند هم باید برچسب اماکن بگیرند.
      if (g.getLayer && !g.getLayer(LABEL_ANCHOR_LAYER) && !g.getLayer(POI_ANCHOR_LAYER)) return false;
      return true;
    };

    // اندازهٔ واقعی متن برای محاسبهٔ دقیق برخورد برچسب‌ها؛ اگر مرورگر بوم ندهد،
    // تخمین بر پایهٔ شمار نویسه‌ها به کار می‌رود.
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const measure = (text: string, size: number, weight: number) => {
      if (!ctx) return text.length * size * 0.58;
      ctx.font = `${weight} ${size}px Vazirmatn, Tahoma, sans-serif`;
      return ctx.measureText(text).width;
    };

    const draw = () => {
      const maps = [...vectorMaps.current.values()];
      if (!maps.length) return;
      if (!maps.every(isReady)) {
        if (retries++ < 40) timer = window.setTimeout(draw, 400);
        return;
      }
      retries = 0;
      const zoom = map.getZoom();
      const size = map.getSize();
      type Candidate = { name: string; cls: string; rank: number; lat: number; lng: number };
      const found = new Map<string, Candidate>();
      const pois = new Map<string, Candidate>();

      for (const gl of maps) {
        let features: GlFeature[] = [];
        try {
          features = gl.queryRenderedFeatures({ layers: [LABEL_ANCHOR_LAYER] }) ?? [];
        } catch {
          features = [];
        }
        for (const feature of features) {
          const props = feature.properties ?? {};
          const cls = String(props.class ?? '');
          if (!labelVisible(cls, zoom)) continue;
          const name = String(props['name:fa'] || props.name || props['name:en'] || '').trim();
          if (!name) continue;
          const geom = feature.geometry;
          if (!geom || geom.type !== 'Point' || !Array.isArray(geom.coordinates)) continue;
          const [lng, lat] = geom.coordinates as [number, number];
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          const rank = Number(props.rank ?? 99);
          const key = `${cls}:${name}`;
          const prev = found.get(key);
          if (!prev || rank < prev.rank) found.set(key, { name, cls, rank, lat, lng });
        }

        // اماکن: زیردسته دقیق‌تر است، وگرنه کلاس کلی؛ هر دو یک نگاشت دارند.
        let poiFeatures: GlFeature[] = [];
        try {
          poiFeatures = gl.queryRenderedFeatures({ layers: [POI_ANCHOR_LAYER] }) ?? [];
        } catch {
          poiFeatures = [];
        }
        for (const feature of poiFeatures) {
          const props = feature.properties ?? {};
          const sub = String(props.subclass ?? '');
          const cls = poiCategory(sub) ? sub : String(props.class ?? '');
          if (!poiVisible(cls, zoom)) continue;
          const name = String(props['name:fa'] || props.name || props['name:en'] || '').trim();
          if (!name) continue;
          const geom = feature.geometry;
          if (!geom || geom.type !== 'Point' || !Array.isArray(geom.coordinates)) continue;
          const [lng, lat] = geom.coordinates as [number, number];
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          // شعبه‌های هم‌نام در نقطه‌های مختلف باید جدا بمانند.
          const key = `${name}@${lat.toFixed(4)},${lng.toFixed(4)}`;
          const rank = Number(props.rank ?? 99);
          const prev = pois.get(key);
          if (!prev || rank < prev.rank) pois.set(key, { name, cls, rank, lat, lng });
        }
      }

      const candidates = [...found.values()].sort(
        (a, b) => (LABEL_ORDER[a.cls] ?? 9) - (LABEL_ORDER[b.cls] ?? 9) || a.rank - b.rank
      );
      const poiCandidates = [...pois.values()].sort(
        (a, b) => poiOrder(a.cls) - poiOrder(b.cls) || a.rank - b.rank
      );
      // فهرست اماکن این نما برای جست‌وجو در کادر بالای نقشه.
      onPois?.(poiCandidates);

      group.clearLayers();
      const placed: { x: number; y: number; w: number; h: number }[] = [];
      const collides = (rect: { x: number; y: number; w: number; h: number }) =>
        placed.some(
          (r) => Math.abs(r.x - rect.x) < (r.w + rect.w) / 2 + 2 && Math.abs(r.y - rect.y) < (r.h + rect.h) / 2 + 1
        );

      for (const c of candidates) {
        const fontSize = labelSize(c.cls, zoom);
        const width = c.name.length * fontSize * 0.62 + 6;
        const height = fontSize + 6;
        const point = map.latLngToContainerPoint([c.lat, c.lng]);
        if (point.x < -20 || point.y < -20 || point.x > size.x + 20 || point.y > size.y + 20) continue;
        const rect = { x: point.x - width / 2, y: point.y - height / 2, w: width, h: height };
        if (collides(rect)) continue;
        placed.push(rect);
        const strong = c.cls === 'country' || c.cls === 'continent';
        const muted = c.cls === 'state' || c.cls === 'province' || c.cls === 'suburb' || c.cls === 'neighbourhood' || c.cls === 'quarter';
        const style = [
          'position:absolute',
          'transform:translate(-50%,-50%)',
          'white-space:nowrap',
          `font-size:${fontSize}px`,
          `font-weight:${strong || c.cls === 'city' ? 700 : 500}`,
          `color:${muted ? '#5a6572' : '#2f3a45'}`,
          muted ? 'font-style:italic' : '',
          'text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 3px #fff,0 0 4px #fff',
        ]
          .filter(Boolean)
          .join(';');
        L.marker([c.lat, c.lng], {
          pane: 'nw-labels',
          interactive: false,
          keyboard: false,
          icon: L.divIcon({
            // کلاس جدا از .nw-map-label نشانگرها، تا استایل جعبه‌ای آن‌ها روی
            // برچسب نقشه اعمال نشود.
            className: 'nw-place-label',
            html: `<span dir="auto" style="${style}">${escapeLabel(c.name)}</span>`,
            iconSize: [0, 0],
          }),
        }).addTo(group);
      }

      // اماکن پس از نام مکان‌ها جانمایی می‌شوند تا نام شهر/محله جای خودش را
      // داشته باشد؛ آیکون روی نقطه و نام دقیقاً زیر آن.
      let shown = 0;
      for (const c of showPois ? poiCandidates : []) {
        if (shown >= POI_LIMIT) break;
        const html = poiLabelHtml(c.name, c.cls);
        if (!html) continue;
        const point = map.latLngToContainerPoint([c.lat, c.lng]);
        if (point.x < -16 || point.y < -16 || point.x > size.x + 16 || point.y > size.y + 16) continue;
        const labelWidth = measure(c.name, 10.5, 600);
        const width = Math.max(22, labelWidth + 6);
        // کادر از مرکز آیکون تا پایین نام؛ مانع نشستن اماکن روی هم می‌شود.
        const rect = { x: point.x - width / 2, y: point.y - 11, w: width, h: 40 };
        if (collides(rect)) continue;
        placed.push(rect);
        shown++;
        L.marker([c.lat, c.lng], {
          pane: 'nw-labels',
          interactive: false,
          keyboard: false,
          icon: L.divIcon({
            className: 'nw-poi-label',
            html,
            iconSize: [0, 0],
          }),
        }).addTo(group);
      }
    };

    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(draw, 160);
    };
    const maps = [...vectorMaps.current.values()];
    for (const gl of maps) {
      gl.on('idle', schedule);
      gl.on('moveend', schedule);
    }
    schedule();
    return () => {
      window.clearTimeout(timer);
      for (const gl of maps) {
        gl.off('idle', schedule);
        gl.off('moveend', schedule);
      }
      group.remove();
    };
  }, [ready, vectorMapsTick, mapRef, vectorMaps, showPois, onPois]);
}
