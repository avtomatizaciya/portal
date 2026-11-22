"use strict";

const sites = window.portalSites;
const map = L.map("map").setView([55.75, 37.63], 10);
const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
L.control.layers({"OpenStreetMap": tiles}, {}, {position: "topright"}).addTo(map);
const marks = L.layerGroup().addTo(map);
const drawing = L.layerGroup().addTo(map);
const search = document.querySelector("#search");
const city = document.querySelector("#city");
const filter = document.querySelector("#filter");
const results = document.querySelector("#results");
const detail = document.querySelector("#detail");
let visible = [];
let active = null;

function element(tag, content, parent) {
  const node = document.createElement(tag);
  if (content != null) node.textContent = content;
  if (parent) parent.append(node);
  return node;
}

function link(parent, text, url) {
  if (!url) return;
  const a = element("a", text, parent);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
}

function row(parent, label, value, hit = false) {
  element("dt", label, parent);
  const dd = element("dd", value, parent);
  if (hit) dd.className = "hit";
  return dd;
}

function hasZone(site) {
  return Object.values(site.zones).some(zone => zone.hits.length);
}

const zoneColors = {
  "468": "#267ab9", "467": "#168e9e", "188": "#429642", "206": "#549850",
  "528": "#6e42ad", "516": "#5a73a0", "472": "#ac416f",
};

function choose(site, zoom = true) {
  active = site.id;
  history.replaceState(null, "", "#site-" + site.id);
  for (const button of results.querySelectorAll("button")) {
    button.setAttribute("aria-current", String(Number(button.dataset.id) === site.id));
  }
  drawing.clearLayers();
  const geo = site.geometry;
  const house = geo.nearest;
  for (const [id, zone] of Object.entries(site.zones)) {
    if (zone.shapes.length) {
      L.geoJSON(zone.shapes, {interactive: false,
        style: f => ({color: zoneColors[id], weight: 2,
          dashArray: f.properties.hit ? null : "4 5", fillOpacity: f.properties.hit ? .24 : .08})}).addTo(drawing);
    }
  }
  if (geo.wash) L.polygon(geo.wash.ring, {color: "#006d70", fillOpacity: .42}).addTo(drawing);
  if (house) {
    L.polygon(house.ring, {color: "#8b5619", fillColor: "#f4d285", fillOpacity: .38}).addTo(drawing);
    L.polyline(house.line, {color: "#2c5a9e", dashArray: geo.wash ? null : "6 5"}).addTo(drawing);
  }
  if (zoom) {
    map.fitBounds(L.latLngBounds([site.point, ...(house ? house.line : [])]).pad(.24),
      {maxZoom: 18, animate: false});
  }
  detail.replaceChildren();
  element("h2", site.town + " · " + site.address, detail);
  element("p", "Точка " + site.id + " · Проверено " + site.checked, detail).className = "meta";
  const set = element("dl", null, detail);
  row(set, "Карта сети", site.status);
  row(set, "Роботы / боксы", (site.robots ?? "не указано") + " по значку / " +
    (site.posts ?? "нужны данные") + " по странице. Число постов по техдокументам не подтверждено.");
  row(set, "2ГИС", [site.gis.match, site.gis.state, site.gis.hours, site.gis.address].filter(Boolean).join(" · "));
  row(set, "Геометрия мойки", geo.method);
  if (house) {
    const location = house.address || "Контур OSM без адресной привязки";
    row(set, "Ближайшее маркированное жильё", location + " · ≈ " + Math.round(house.metres) +
      " м (" + (geo.wash ? "контур–контур" : "точка–контур") + ")");
  }
  const gap = geo.discrepancy == null ? "" : " Точки сети и 2ГИС расходятся на " + geo.discrepancy + " м.";
  const other = geo.nearerUnclassified ? " Ближе есть здания с неопределённым назначением (" +
    geo.nearerUnclassified + ")." : "";
  row(set, "Точность", "Погрешность независимо не установлена." + gap + other);
  row(set, "СЗЗ этой мойки", site.specificSzz);
  row(set, "Водоотведение", site.drainage);
  if (geo.waterContext) {
    const water = geo.waterContext;
    const target = row(set, "Вода по OSM", (water.name || "Водный объект без названия в выгрузке") +
      " · ≈ " + Math.round(water.metres) + " м до картографической геометрии. ");
    link(target, "OSM", water.url);
  }
  const sources = element("div", null, detail);
  sources.className = "links";
  link(sources, "Карта сети", site.source);
  if (site.sitePage.addressMatched) link(sources, "Страница объекта", site.sitePage.url);
  link(sources, site.gis.url ? "Карточка 2ГИС" : "Поиск 2ГИС", site.gis.url || site.gis.search);
  if (geo.wash) link(sources, "Здание мойки OSM", geo.wash.url);
  if (house) link(sources, "Жилое здание OSM", house.url);
  link(sources, "НСПД", "https://nspd.gov.ru/map");
  element("h3", "Зоны и ограничения", detail);
  const zones = element("dl", null, detail);
  for (const zone of Object.values(site.zones)) {
    const refs = zone.hits.map(hit => "№ " + hit.id + (hit.act ? " · " + hit.act : "")).join(", ");
    const dd = row(zones, zone.label, zone.state + (refs ? " · " + refs : "") + " ", Boolean(refs));
    link(dd, "Источник", zone.url);
  }
  if (site.id === 34) link(detail, "Планировка у Яузы, постановление Москвы № 23-ПП",
    "https://www.mos.ru/upload/documents/docs/23-PP%2822%29.pdf");
  if (site.note) element("p", site.note, detail);
  element("h3", "Что требует проверки", detail);
  const checklist = element("ul", null, detail);
  for (const item of [...site.priority, ...site.docs]) element("li", item, checklist);
}

function fit() {
  if (visible.length) map.fitBounds(L.latLngBounds(visible.map(site => site.point)).pad(.15),
    {maxZoom: 13, animate: false});
}

function render() {
  marks.clearLayers();
  results.replaceChildren();
  const query = search.value.toLowerCase().trim().replaceAll("ё", "е");
  visible = sites.filter(site => {
    const text = [site.address, site.town, site.city, site.id].join(" ").toLowerCase().replaceAll("ё", "е");
    if (!text.includes(query) || city.value && site.city !== city.value) return false;
    switch (filter.value) {
      case "zones": return hasZone(site);
      case "closure": return site.gis.state.startsWith("Закрыта");
      case "missing": return !site.gis.url;
      case "archive": return !site.inTable;
      case "residential": return site.geometry.nearest && site.geometry.nearest.metres <= 100;
      default: return true;
    }
  });
  for (const site of visible) {
    const item = element("li", null, results);
    const button = element("button", null, item);
    button.type = "button";
    button.dataset.id = site.id;
    button.setAttribute("aria-current", String(active === site.id));
    element("span", site.address, button).className = "addr";
    const flag = hasZone(site) ? " · Попадание в слой РГИС" : "";
    element("span", site.town + " · " + site.id + flag, button).className = "meta";
    button.addEventListener("click", () => choose(site));
    const color = hasZone(site) ? "#8b2658" : !site.inTable ? "#626a75" : "#006d70";
    L.circleMarker(site.point, {radius: 6, color: "#fff", weight: 1.6, fillColor: color, fillOpacity: .98})
      .bindTooltip(element("span", site.town + " · " + site.address)).on("click", () => choose(site)).addTo(marks);
  }
  if (active && !visible.some(site => site.id === active)) {
    active = null;
    history.replaceState(null, "", location.pathname);
    drawing.clearLayers();
    detail.replaceChildren(element("p", "Выберите мойку из найденных адресов."));
  }
  document.querySelector("#visible").textContent = "Найдено " + visible.length + " из " + sites.length;
}

for (const group of [...new Set(sites.map(site => site.city))].sort()) {
  element("option", group, city).value = group;
}
for (const control of [search, city, filter]) control.addEventListener("input", render);
document.querySelector("#fit").addEventListener("click", fit);
document.querySelector("#summary").textContent =
  sites.filter(site => site.inTable).length + " точка на карте сети · " +
  sites.filter(site => !site.inTable).length + " в резервном списке · проверка 22.11.2026";
function openLinkedSite() {
  const site = sites.find(item => location.hash === "#site-" + item.id);
  if (!site) return false;
  if (!visible.includes(site)) {
    search.value = "";
    city.value = "";
    filter.value = "";
    render();
  }
  choose(site);
  return true;
}

window.addEventListener("hashchange", openLinkedSite);
render();
if (!openLinkedSite()) fit();
