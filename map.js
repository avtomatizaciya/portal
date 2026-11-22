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
const workspace = document.querySelector("#workspace");
const detail = document.querySelector("#detail");
const expand = document.querySelector("#expand");
const compact = matchMedia("(max-width: 960px)");
const panelButtons = document.querySelectorAll(".panel-switch button");
let visible = [];
let active = null;
let pendingBounds = null;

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

function syncMap() {
  if (!map.getContainer().clientWidth || !map.getContainer().clientHeight) return;
  map.invalidateSize({pan: false, debounceMoveend: true});
  if (pendingBounds) {
    const {bounds, maxZoom} = pendingBounds;
    pendingBounds = null;
    map.fitBounds(bounds, {maxZoom, animate: false});
  }
}

new ResizeObserver(syncMap).observe(map.getContainer());

function showPanel(panel) {
  workspace.dataset.panel = panel;
  for (const button of panelButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.panel === panel));
  }
  syncMap();
}

function setFullMap(enabled) {
  workspace.classList.toggle("full-map", enabled);
  expand.setAttribute("aria-pressed", String(enabled));
  expand.textContent = enabled ? "Вернуть панели" : "Развернуть карту";
  syncMap();
}

const waterCode = "https://www.meteorf.gov.ru/documents/6/30/full/";
const sanitaryRules = "https://meganorm.ru/mega_doc/dop1/78/postanovlenie_glavnogo_gosudarstvennogo_sanitarnogo_vracha_38785_megainfo/0/postanovlenie_glavnogo_gosudarstvennogo_sanitarnogo_vracha.html";
const zoneRules = "https://www.consultant.ru/document/cons_doc_LAW_292487/aa8eb2f3aa0fa1b6961d2888895661e728615f2a/";

function findings(site, parent) {
  element("h3", "Что по нормам", parent);
  const list = element("ul", null, parent);
  list.id = "findings";
  function finding(label, text, rule, url) {
    const item = element("li", null, list);
    element("strong", label, item);
    element("p", text, item);
    link(item, rule, url);
  }

  const water = site.zones["468"];
  if (water.hits.length) {
    const fact = site.geometry.wash ? "Контур мойки пересекает водоохранную зону." :
      "Точка мойки попадает в водоохранную зону по слою РГИС.";
    finding("Возможное несоблюдение водоохранного запрета",
      fact + " Мойка транспорта в зоне запрещена. Для вывода нужны точные границы и подтверждение работы бокса.",
      "ВК РФ, ст. 65 ч. 15 п. 5", waterCode);
  }

  if (site.zones["528"].hits.length) {
    finding("Зона санитарной охраны водозабора",
      "Контур пересекает зону по РГИС. Условия сброса в водоём зависят от пояса. Уточнить пояс и место выпуска.",
      "ВК РФ, ст. 44 ч. 2 и 5", waterCode);
  }

  if (site.zones["472"].hits.length) {
    finding("Санитарно-защитная зона на карте",
      "Геометрия мойки совпадает с зоной в открытом слое. Нужно сверить, для какого предприятия принята зона и какие ограничения установлены.",
      "ПП РФ № 222, п. 5 и 25", zoneRules);
  }

  const house = site.geometry.nearest;
  if (house && house.metres <= 100) {
    const distance = new Intl.NumberFormat("ru", {maximumFractionDigits: 1}).format(house.metres);
    const reference = house.metres <= 50 ?
      "Ориентир 50 м применяется к мойкам до пяти постов в капитальном здании без обслуживания машин снаружи." :
      "Ориентир 100 м применяется к мойкам свыше пяти постов.";
    finding("Жильё примерно в " + distance + " м",
      reference + " Число постов и утверждённую границу СЗЗ нужно подтвердить.",
      house.metres <= 50 ? "СанПиН, п. 7.1 и 12.5.7" : "СанПиН, п. 7.1 и 12.4.5", sanitaryRules);
  }

  if (site.id === 63) {
    finding("Услуги за пределами бокса",
      "Сеть указывает мойку ковриков после выезда. Для трёх заявленных боксов нужно уточнить число постов и обслуживание на прилегающей территории.",
      "СанПиН, п. 12.5.7 и 12.5.13", sanitaryRules);
  }

  if (!list.children.length) {
    finding("Данных для вывода недостаточно",
      water.url ? "Для оценки водоотведения нужна схема стоков и сведения о точке выпуска." :
      "Официальная проверка зон по адресу отсутствует. Нужны границы ЕГРН и схема стоков.",
      "ВК РФ, ст. 44 и 65", waterCode);
  }
}

function choose(site) {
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
  pendingBounds = {bounds: L.latLngBounds([site.point, ...(house ? house.line : [])]).pad(.24), maxZoom: 18};
  workspace.classList.add("has-detail");
  setFullMap(false);
  detail.replaceChildren();
  element("h2", site.town + " · " + site.address, detail);
  element("p", "Точка " + site.id + " · Проверено " + site.checked, detail).className = "meta";
  findings(site, detail);
  const more = element("details", null, detail);
  element("summary", "Данные и источники", more);
  const set = element("dl", null, more);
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
  const sources = element("div", null, more);
  sources.className = "links";
  link(sources, "Карта сети", site.source);
  if (site.sitePage.addressMatched) link(sources, "Страница объекта", site.sitePage.url);
  link(sources, site.gis.url ? "Карточка 2ГИС" : "Поиск 2ГИС", site.gis.url || site.gis.search);
  if (geo.wash) link(sources, "Здание мойки OSM", geo.wash.url);
  if (house) link(sources, "Жилое здание OSM", house.url);
  link(sources, "НСПД", "https://nspd.gov.ru/map");
  element("h3", "Зоны и ограничения", more);
  const zones = element("dl", null, more);
  for (const zone of Object.values(site.zones)) {
    const refs = zone.hits.map(hit => "№ " + hit.id + (hit.act ? " · " + hit.act : "")).join(", ");
    const dd = row(zones, zone.label, zone.state + (refs ? " · " + refs : "") + " ", Boolean(refs));
    link(dd, "Источник", zone.url);
  }
  if (site.id === 34) link(more, "Планировка у Яузы, постановление Москвы № 23-ПП",
    "https://www.mos.ru/upload/documents/docs/23-PP%2822%29.pdf");
  if (site.note) element("p", site.note, more);
  element("h3", "Что требует проверки", more);
  const checklist = element("ul", null, more);
  for (const item of site.docs) element("li", item, checklist);
  if (compact.matches) showPanel("detail");
  document.querySelector("#detail-panel").scrollTop = 0;
}

function fit() {
  if (!visible.length) return;
  pendingBounds = {bounds: L.latLngBounds(visible.map(site => site.point)).pad(.15), maxZoom: 13};
  showPanel("map");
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
    const appearance = hasZone(site) ? "site-marker rgis" : !site.inTable ? "site-marker archive" : "site-marker";
    const label = site.town + " · " + site.address;
    const icon = L.divIcon({className: appearance, iconSize: [24, 24], iconAnchor: [12, 12]});
    L.marker(site.point, {icon, title: label, autoPanOnFocus: false})
      .bindTooltip(element("span", label)).on("click", () => choose(site)).addTo(marks);
  }
  if (active && !visible.some(site => site.id === active)) {
    active = null;
    history.replaceState(null, "", location.pathname);
    drawing.clearLayers();
    workspace.classList.remove("has-detail");
    pendingBounds = null;
    detail.replaceChildren(element("p", "Выберите мойку из найденных адресов."));
  }
  document.querySelector("#visible").textContent = visible.length ?
    "Найдено " + visible.length + " из " + sites.length : "Адреса не найдены. Измените поиск или фильтр.";
  document.querySelector("#fit").disabled = !visible.length;
}

for (const group of [...new Set(sites.map(site => site.city))].sort()) {
  element("option", group, city).value = group;
}
for (const control of [search, city, filter]) control.addEventListener("input", render);
document.querySelector("#fit").addEventListener("click", fit);
expand.addEventListener("click", () => setFullMap(!workspace.classList.contains("full-map")));
for (const button of panelButtons) button.addEventListener("click", () => showPanel(button.dataset.panel));
function closeDetail() {
  workspace.classList.remove("has-detail");
  showPanel("map");
  map.getContainer().focus({preventScroll: true});
}
document.querySelector("#close-detail").addEventListener("click", closeDetail);
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (workspace.classList.contains("full-map")) setFullMap(false);
  else if (workspace.classList.contains("has-detail") || workspace.dataset.panel !== "map") closeDetail();
});
document.querySelector("#summary").textContent =
  sites.filter(site => site.inTable).length + " точка в сети · " +
  sites.filter(site => !site.inTable).length + " архивная · 22.11.2026";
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
