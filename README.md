# SafePath Analytics

Система динамічного моніторингу небезпечних зон та аналізу безпеки маршрутів.

**[▶ Live Preview](https://safepath-geo.netlify.app/)**

---

## Можливості

- **Зони небезпеки** — створення полігонів або буферних зон навколо точок із індивідуальним радіусом (100–5000 м)
- **Категоризація ризиків** — три рівні: 🔴 Високий, 🟠 Середній, 🟡 Низький
- **Редагування геометрії** — перетягування вершин полігонів на карті
- **Мульти-точковий маршрут** — прокладання маршруту через довільну кількість точок із підтримкою drag & drop
- **Альтернативні маршрути** — для 2 точок OSRM пропонує кілька варіантів
- **Аналіз ризиків** — автоматичний розрахунок довжини маршруту в кожній зоні небезпеки
- **Вердикт безпеки** — текстовий статус із підсумкованою статистикою
- **Імпорт / Експорт** — підтримка GeoJSON (FeatureCollection, Feature, Geometry)
- **Профілі руху** — авто, велосипед, пішки
- **Збереження** — автоматичне збереження зон у localStorage

## Технічний стек

| Компонент | Технологія |
|-----------|-----------|
| Frontend | Vanilla HTML5 / CSS / JavaScript |
| Maps Engine | [MapLibre GL JS](https://maplibre.org/) + OSM raster tiles |
| Geometry | [Turf.js](https://turfjs.org/) |
| Routing | [OSRM Public API](https://router.project-osrm.org/) |
| Zone Editing | [Mapbox GL Draw](https://github.com/mapbox/mapbox-gl-draw) |

## Структура проекту

```
safepath/
├── index.html          — точка входу
├── css/
│   └── styles.css      — стилі додатку
├── js/
│   ├── ui.js           — UI модуль (sidebar, toast, info box)
│   ├── dangerZones.js  — CRUD зон, буфери, persistence
│   ├── routing.js      — мультиточковий OSRM маршрут
│   ├── riskEngine.js   — аналіз перетинів маршруту із зонами
│   └── app.js          — ініціалізація, зв'язування модулів
└── data/
    └── sample-zones.json
```

## Запуск локально

```bash
# будь-який статичний сервер
python3 -m http.server 8080
# або
npx serve .
```

Відкрийте `http://localhost:8080` у браузері.