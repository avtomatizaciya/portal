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

const rgis = "https://rgis.mosreg.ru/v3/#/map";
const nspd = "https://nspd.gov.ru/map";
const numberInRussian = new Intl.NumberFormat("ru", {maximumFractionDigits: 1});
const nearby = limit => site => (site.geometry.nearest?.metres ?? Infinity) <= limit;
const addressOf = site => site.fieldCheck?.displayAddress || site.address;
const ringsOf = building => [building.ring, ...(building.holes || [])];
const measureFrom = {
  point: "от адресной точки",
  whole: "от общего здания",
  footprint: "от контура мойки",
};
const sanitaryFindings = {
  18: {
    verdict: "Пока замер от точки",
    missing: "Нужен отдельный контур мойки на АЗС, фактическое число постов и сведения о работах на улице.",
  },
  24: {
    verdict: "Есть признак санитарного риска",
    missing: "Нужно подтвердить заявленный один пост, капитальность строения, наружные работы и границы обоих объектов.",
  },
  32: {
    verdict: "Пока замер от общего здания",
    missing: "Нужны границы четырёх заявленных боксов и схема работ с ковриками после выезда. От метки до того же дома 52,7 м.",
  },
  35: {
    verdict: "Пока замер от точки",
    missing: "Нужны контур боксов, отметки уровней мойки и жилья, число постов и сведения о работах на улице. Замер сделан в горизонтальной проекции.",
  },
  45: {
    verdict: "Есть признак санитарного риска",
    missing: "Нужно подтвердить жилое назначение здания, отмеченного в OSM как дом, фактическое число постов и места наружных работ.",
  },
  55: {
    verdict: "Есть признак санитарного риска",
    missing: "Нужно подтвердить границы строения 8А, конфигурацию двух заявленных боксов и наличие наружных работ.",
  },
  63: {
    verdict: "Пока замер от общего здания",
    missing: "Нужны границы трёх заявленных боксов и схема наружных работ с ковриками. Также нужно установить, к какому объекту относится СЗЗ из слоя РГИС.",
  },
  68: {
    verdict: "Сначала подтвердить работу мойки",
    missing: "2ГИС отмечал временное закрытие. Нужно подтвердить работу мойки, ввод двух заявленных боксов и наличие наружных работ.",
  },
};
const hasHits = (...ids) => site => ids.some(id => site.zones[id].hits.length);
const zonesChecked = site => Object.values(site.zones).every(zone => zone.url &&
  (zone.hits.length || zone.state.startsWith("Пересечения с возвращёнными") ||
   zone.state.startsWith("Открытый слой не вернул")));

const postLabels = {
  "50": "50 м — предварительный ориентир",
  "100": "100 м — предварительный ориентир",
  unknown: "Данных пока не хватает",
};

const filters = {
  "": {
    title: "Как читать карту",
    text: "Выберите, что показать, затем нажмите на точку или адрес. Бордовая точка означает, что в открытых данных обнаружено попадание в зону.",
    match: () => true,
  },
  residential50: {
    title: "50 м: ориентир для моек V класса",
    text: "Показаны замеры в пределах 50 м. В карточке указано, откуда измеряли: от контура мойки, общего здания или адресной точки. Для общего здания это нижняя оценка расстояния от боксов внутри него. Санитарный ориентир зависит от числа постов и наружных работ.",
    source: ["СанПиН, п. 7.1, 12.5.7 и 12.5.13", sanitaryRules],
    match: nearby(50), sortByDistance: true,
  },
  residential: {
    title: "100 м: ориентир для моек свыше пяти постов",
    text: "Показаны все адреса с замером 100 м или меньше, включая адреса до 50 м. Федеральный СанПиН даёт ориентир 100 м для моек свыше пяти постов, а для V класса — 50 м. По этой карте число постов и утверждённые границы СЗЗ нужно подтверждать отдельно.",
    source: ["СанПиН, п. 7.1, 12.4.5 и 12.5.7", sanitaryRules],
    match: nearby(100), sortByDistance: true,
  },
  szz50: {
    title: "50 м по опубликованной конфигурации",
    text: "Здесь показаны мойки с опубликованным числом боксов до пяти, для которых 50 м можно проверить как предварительный ориентир. Условие применения, источник и измеренное расстояние указаны в карточке.",
    source: ["СанПиН, п. 7.1, 12.5.7 и 12.5.13", sanitaryRules],
    match: site => site.postCheck?.criterion === "50", sortByDistance: true,
  },
  szz100: {
    title: "100 м при числе моечных постов свыше пяти",
    text: "Среди адресов, проверенных по числу постов, сведений о шести и более постах не найдено. Фильтр «жильё в пределах 100 м» работает по измеренному расстоянию.",
    source: ["СанПиН, п. 7.1 и 12.4.5", sanitaryRules],
    match: site => site.postCheck?.criterion === "100", sortByDistance: true,
  },
  szzUnknown: {
    title: "Недостаточно данных для выбора ориентира",
    text: "Показаны мойки, по которым нужно подтвердить число действующих постов, адрес, открытие или состав работ снаружи. Причина указана в каждой карточке.",
    source: ["СанПиН, раздел 12", sanitaryRules],
    match: site => site.postCheck?.criterion === "unknown", sortByDistance: true,
  },
  zones: {
    title: "Есть попадание в официальный слой",
    text: "Показаны адреса, у которых точка или контур пересекает хотя бы одну проверенную зону. Официальные слои Подмосковья проверены по 12 адресам. Номер зоны, вид замера и источник ищите в карточке.",
    source: ["Геопортал Подмосковья", rgis], match: hasZone,
  },
  water: {
    title: "Водоохранная зона: запрет мойки транспорта",
    text: "Показаны попадания в водоохранную зону или прибрежную полосу. В водоохранной зоне действует запрет на мойку транспорта. Для вывода по адресу нужно подтвердить действующую границу, расположение бокса и его работу.",
    source: ["ВК РФ, ст. 65 ч. 15 п. 5", waterCode], match: hasHits("468", "467"),
  },
  drinking: {
    title: "Охрана питьевой воды: важен пояс зоны",
    text: "Показаны пересечения с зоной санитарной охраны источника питьевой воды. Режим зависит от пояса. Для оценки сброса нужны пояс, схема стоков и место выпуска.",
    source: ["ВК РФ, ст. 44 ч. 2 и 5", waterCode], match: hasHits("528"),
  },
  sanitary: {
    title: "Санитарно-защитная зона: чей объект и какие условия",
    text: "Показаны пересечения с СЗЗ из открытого слоя. Зона может относиться к соседнему предприятию. Принадлежность, границы и ограничения проверяют по решению об установлении зоны и ЕГРН.",
    source: ["ПП РФ № 222, п. 5 и 25", zoneRules], match: hasHits("472"),
  },
  nohit: {
    title: "В проверенных слоях попаданий нет",
    text: "Показаны адреса, по которым получен пригодный ответ для всех выбранных слоёв Подмосковья. Срез может содержать зоны рядом без пересечения или вернуть пустой список. Для подтверждения отсутствия ограничений сверяют ЕГРН и действующие акты.",
    source: ["Геопортал Подмосковья", rgis], match: site => zonesChecked(site) && !hasZone(site),
  },
  unverified: {
    title: "Проверка зон ещё не выполнена полностью",
    text: "Показаны адреса, для которых нет результата по всем необходимым официальным слоям. Эти адреса требуют отдельной проверки в НСПД или региональной системе.",
    source: ["НСПД", nspd], match: site => !zonesChecked(site),
  },
  closure: {
    title: "2ГИС показал отметку о закрытии",
    text: "Показаны карточки с явной отметкой о временном или постоянном закрытии на дату сверки. Текущую работу мойки уточняйте по её карточке 2ГИС и странице сети.",
    source: ["Открыть 2ГИС", "https://2gis.ru/"], match: site => site.gis.state.startsWith("Закрыта"),
  },
  missing: {
    title: "Карточку 2ГИС не удалось подтвердить",
    text: "По адресу не удалось подтвердить подходящую карточку 2ГИС. Статус работы по справочнику неизвестен. В карточке есть ссылка для повторного поиска.",
    source: ["Открыть 2ГИС", "https://2gis.ru/"], match: site => !site.gis.url,
  },
  archive: {
    title: "Адрес найден только в резервном списке",
    text: "Адрес сохранился в резервных данных сайта сети. Текущий статус и принадлежность сети требуют повторной сверки.",
    source: ["Карта сети", "https://portalwash.ru/adress"], match: site => !site.inTable,
  },
};

function explainFilter(setting) {
  document.querySelector("#map-guide-title").textContent = setting.title;
  for (const panel of ["#filter-help", "#map-guide-text"]) {
    const help = document.querySelector(panel);
    help.replaceChildren(element("p", setting.text));
    if (setting.source) link(help, ...setting.source);
  }
}

function shortCheck(site) {
  const hits = Object.values(site.zones).filter(zone => zone.hits.length).map(zone => zone.label);
  if (hits.length) return hits.map(label => label.toLowerCase()).join(", ");
  return zonesChecked(site) ? "в проверенных слоях попаданий нет" : "официальная проверка не завершена";
}

function postAssessment(site, parent) {
  const check = site.postCheck;
  const assessment = sanitaryFindings[site.id];
  element("h3", "Посты и санитарный ориентир", parent);
  const block = element("section", null, parent);
  block.className = "post-assessment";
  element("strong", postLabels[check.criterion], block);
  const bays = check.bays == null ? "Число боксов на странице сети не указано." :
    "Моечных боксов по странице сети: " + check.bays + ".";
  element("p", bays + " Роботов по значку карты: " + site.robots + ".", block);
  const distance = site.geometry.nearest.metres;
  const from = measureFrom[site.geometry.scope];
  const estimate = "По карте до жилья примерно " + numberInRussian.format(distance) + " м" +
    (from ? " " + from : "") + ".";
  if (!assessment) element("p", estimate, block);
  if (check.note && !assessment) element("p", check.note, block);
  if (assessment) {
    const finding = element("div", null, block);
    finding.className = "sanitary-finding";
    element("h4", assessment.verdict, finding);
    element("p", estimate, finding);
    element("p", "Проверяем ориентир 50 м по п. 12.5.7 СанПиН при числе постов до пяти включительно, работе в капитальном здании и отсутствии обслуживания машин снаружи.", finding);
    if (check.bays <= 2) {
      element("p", "При работах снаружи проверяют п. 12.5.13, если мойка обслуживает легковые автомобили, имеет до двух постов и обходится без малярно-жестяных работ. Ориентир также 50 м.", finding);
    }
    element("p", assessment.missing, finding);
    element("p", "По п. 3.3 СЗЗ считают от источников воздействия или границы площадки. Если СЗЗ установлена, сверяют решение и границы в ЕГРН.", finding);
    const laws = element("div", null, finding);
    laws.className = "links";
    const clauses = check.bays <= 2 ? "3.3, 12.5.7 и 12.5.13" : "3.3 и 12.5.7";
    link(laws, "СанПиН, п. " + clauses, "https://gostassistent.ru/doc/24725269-5d70-427a-bd77-0416316c19a9");
    link(laws, "Правила СЗЗ, ПП РФ № 222", zoneRules);
  } else if (check.criterion === "50") {
    element("p", "Проверяют фактическое число постов, капитальность здания и работы на улице. Для объектов обслуживания легковых машин с мойкой до двух постов есть отдельные условия.", block);
    link(block, "СанПиН, п. 7.1 и 12.5.7", sanitaryRules);
    if (check.bays <= 2) link(block, "П. 12.5.13 — условия для наружных работ", sanitaryRules);
  } else if (check.criterion === "100") {
    element("p", "Ориентир 100 м применяется к мойкам свыше пяти постов. Размер СЗЗ уточняют по документам объекта.", block);
    link(block, "СанПиН, п. 7.1 и 12.4.5", sanitaryRules);
  } else {
    link(block, "СанПиН, п. 12.4.5, 12.5.7 и 12.5.13", sanitaryRules);
  }
  const sources = element("div", null, block);
  sources.className = "links";
  link(sources, "Страница сети", check.page);
  link(sources, "Карточка 2ГИС", check.secondary);
  link(sources, "Отзывы о работе боксов", check.observation);
}

function fieldAssessment(site, parent) {
  const check = site.fieldCheck;
  const {nearest, scope, wash} = site.geometry;
  element("h3", "Фото, кадастр и повторный замер", parent);
  const block = element("section", null, parent);
  block.className = "post-assessment field-assessment";
  element("p", "Проверено " + check.date, block).className = "meta";
  element("p", check.facade, block);
  element("p", check.cadastre, block);
  const measurement = "Ближайшее выявленное жильё: " +
    (nearest.address || nearest.name || "контур OSM без адреса") + ". Прежний замер " +
    numberInRussian.format(check.previousMetres) + " м, повторный замер ≈ " +
    numberInRussian.format(nearest.metres) + " м " + measureFrom[scope] + ".";
  element("p", measurement, block);
  if (scope === "whole") {
    element("p", "Это нижняя картографическая оценка для боксов внутри здания. Граница наружных работ неизвестна.", block);
  }
  element("p", "Погрешность замера неизвестна. Установить число рабочих постов по датированной панораме не удалось.", block);
  const refs = element("div", null, block);
  refs.className = "links";
  for (const source of check.links) link(refs, ...source);
  if (wash) link(refs, scope === "whole" ? "Общее здание в OSM" : "Контур мойки в OSM", wash.url);
  link(refs, "Контур жилья в OSM", nearest.url);
  link(refs, "НСПД", nspd);
}

function szzAssessment(check, parent) {
  element("h3", "Решение о СЗЗ и попадание жилья", parent);
  const block = element("section", null, parent);
  block.className = "post-assessment szz-assessment";
  element("p", "Проверено " + check.checked, block).className = "meta";
  element("p", check.decision, block);
  element("p", check.housing, block);
  if (check.note) element("p", check.note, block);
  element("p", "Границы зон НСПД не удалось получить. В открытых слоях городской карты отдельный слой СЗЗ не найден.", block);
  const refs = element("div", null, block);
  refs.className = "links";
  for (const source of check.links) link(refs, ...source);
  link(refs, "Реестры Роспотребнадзора", "https://24.rospotrebnadzor.ru/content/1682/");
  link(refs, "Реестр заключений на проекты", "https://fp.crc.ru/doc/?type=max");
  link(refs, "Интерактивная карта Красноярска", "https://web-gis.admkrsk.ru/");
  link(refs, "Публичная кадастровая карта НСПД", nspd);
}

function findings(site, parent) {
  const heading = element("h3", "Что по нормам", parent);
  heading.id = "other-rules";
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
    const fact = site.geometry.scope === "whole" ? "Общий контур здания пересекает водоохранную зону." :
      site.geometry.wash ? "Контур мойки пересекает водоохранную зону." :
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
  if (!site.postCheck && house && house.metres <= 100) {
    const distance = numberInRussian.format(house.metres);
    const reference = house.metres <= 50 ?
      "Ориентир 50 м применяется к мойкам до пяти постов в капитальном здании без обслуживания машин снаружи." :
      "Ориентир 100 м применяется к мойкам свыше пяти постов.";
    finding("Жильё примерно в " + distance + " м",
      reference + " Число постов и утверждённую границу СЗЗ нужно подтвердить.",
      house.metres <= 50 ? "СанПиН, п. 7.1 и 12.5.7" : "СанПиН, п. 7.1 и 12.4.5", sanitaryRules);
  }

  if (!site.postCheck && site.id === 63) {
    finding("Услуги за пределами бокса",
      "Сеть указывает мойку ковриков после выезда. Для трёх заявленных боксов нужно уточнить число постов и обслуживание на прилегающей территории.",
      "СанПиН, п. 12.5.7 и 12.5.13", sanitaryRules);
  }

  if (!list.children.length && site.postCheck) {
    list.remove();
    parent.querySelector("#other-rules").remove();
  } else if (!list.children.length) {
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
  if (geo.wash) L.polygon(ringsOf(geo.wash), {color: "#006d70",
    dashArray: geo.scope === "whole" ? "6 5" : null, fillOpacity: .42}).addTo(drawing);
  if (house) {
    L.polygon(ringsOf(house), {color: "#8b5619", fillColor: "#f4d285", fillOpacity: .38}).addTo(drawing);
    L.polyline(house.line, {color: "#2c5a9e", dashArray: geo.wash && geo.scope !== "whole" ? null : "6 5"}).addTo(drawing);
  }
  pendingBounds = {bounds: L.latLngBounds([site.point, ...(house ? house.line : [])]).pad(.24), maxZoom: 18};
  workspace.classList.add("has-detail");
  setFullMap(false);
  detail.replaceChildren();
  element("h2", site.town + " · " + addressOf(site), detail);
  element("p", "Точка " + site.id + " · Проверено " + site.checked, detail).className = "meta";
  const quick = element("div", null, detail);
  quick.className = "quick-check";
  element("p", "Зоны: " + shortCheck(site), quick);
  const gis = element("p", "2ГИС: " + site.gis.state + ". ", quick);
  link(gis, site.gis.url ? "Карточка" : "Поиск по адресу", site.gis.url || site.gis.search);
  if (site.postCheck) postAssessment(site, detail);
  if (site.szzCheck) szzAssessment(site.szzCheck, detail);
  if (site.fieldCheck) fieldAssessment(site, detail);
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
    const location = house.address || house.name || "Контур OSM без адресной привязки";
    row(set, "Ближайшее маркированное жильё", location + " · ≈ " + Math.round(house.metres) +
      " м (" + (measureFrom[geo.scope] || (geo.wash ? "контур–контур" : "точка–контур")) + ")");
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
  if (geo.wash) link(sources, geo.scope === "whole" ? "Общее здание OSM" : "Здание мойки OSM", geo.wash.url);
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

function fitVisible() {
  if (!visible.length) return;
  pendingBounds = {bounds: L.latLngBounds(visible.map(site => site.point)).pad(.15), maxZoom: 13};
  syncMap();
}

function render() {
  marks.clearLayers();
  results.replaceChildren();
  const query = search.value.toLowerCase().trim().replaceAll("ё", "е");
  const setting = filters[filter.value];
  explainFilter(setting);
  visible = sites.filter(site => {
    const text = [addressOf(site), site.address, site.town, site.city, site.id].join(" ").toLowerCase().replaceAll("ё", "е");
    return text.includes(query) && (!city.value || site.city === city.value) && setting.match(site);
  });
  if (setting.sortByDistance) {
    visible.sort((a, b) => a.geometry.nearest.metres - b.geometry.nearest.metres);
  }
  for (const site of visible) {
    const item = element("li", null, results);
    const button = element("button", null, item);
    button.type = "button";
    button.dataset.id = site.id;
    button.setAttribute("aria-current", String(active === site.id));
    element("span", addressOf(site), button).className = "addr";
    const house = site.geometry.nearest;
    let fact = hasZone(site) ? " · Есть попадание в зону" : "";
    if (setting.sortByDistance) {
      const bays = site.posts == null ? "" : " · боксов по сайту: " + site.posts;
      const basis = site.postCheck ? " · " + postLabels[site.postCheck.criterion] : "";
      const from = site.geometry.scope === "whole" ? " (от общего здания)" : "";
      fact = " · ≈ " + numberInRussian.format(house.metres) + " м до жилья" + from + bays + basis;
    } else if (filter.value === "closure") {
      fact = " · " + site.gis.state;
    }
    element("span", site.town + " · " + site.id + fact, button).className = "meta";
    button.addEventListener("click", () => choose(site));
    const appearance = hasZone(site) ? "site-marker rgis" : !site.inTable ? "site-marker archive" : "site-marker";
    const label = site.town + " · " + addressOf(site);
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
search.addEventListener("input", render);
for (const control of [city, filter]) control.addEventListener("change", () => {
  render();
  fitVisible();
});
document.querySelector("#fit").addEventListener("click", () => {
  showPanel("map");
  fitVisible();
});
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
if (!openLinkedSite()) fitVisible();
