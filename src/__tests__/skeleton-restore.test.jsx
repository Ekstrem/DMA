/**
 * Каркас DMA — пять РЕДАКТИРУЕМЫХ форм + вкладка 0 «Контекст» (требование владельца 2026-12-10 17:50:
 * «вернуться к изначальному каркасу… вместо рабочего инструмента я вижу простыню текста»).
 *
 * Что проверяется — то, что ВИДИТ пользователь, а не исходники: компоненты рендерятся в строку
 * (`renderToStaticMarkup`), поэтому тест ловит возврат снимка-«простыни» даже если файл компонента цел.
 * Чего тест НЕ проверяет: вёрстку/стили, сеть и живые сервисы (это FE-003/004/005 этап 2), сохранение команд.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import App from "../App.jsx";
import { createRegistryController, emptyCanvasStates } from "../lib/registry-flow.js";
import { SNAPSHOT_DOCUMENTS, DEMO_CHAT } from "../lib/snapshot-api.js";
import FIXTURE from "./fixtures/adc-03ddd-subset.json";
import { snapshotAggregatesOf } from "../lib/agg-from-snapshot.js";

const render = (tab) => renderToStaticMarkup(<App initialTab={tab} />);

/** Текст как его отдаёт React в HTML (иначе кириллица с кавычками не совпадёт). */
const escapeHtml = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

describe("К1: вкладка 2 «Aggregate» — редактируемая форма агрегата (каркас), а не снимок-текст", () => {
  const markup = render("agg");

  it("форма: все секции агрегата и панель пяти команд на месте", () => {
    for (const marker of [
      "1. Name",
      "Value Object",
      "State Transitions",
      "Enforced Invariants",
      "Corrective Policies",
      "Handled Commands",
      "Created Events",
      "Throughput",
      "Size",
      'placeholder="Имя агрегата"',
      'placeholder="Создаётся когда..."',
      'placeholder="Инвариант"',      "ADC-документ", // панель Start/Save/Publish/Revise/Deprecate для ADC
    ]) {
      expect(markup, `в форме агрегата нет: ${marker}`).toContain(marker);
    }
  });

  it("ни один текст секций снимка 03-ddd не рендерится (sourceText — данные, не экран)", () => {
    // первые строки секций из ФИКСТУРЫ 03-ddd: если снимок снова станет «экраном», они появятся в разметке.
    // Живой ADC-снимок (@DO e76cfa8) секций 03-ddd не содержит, поэтому выборка — по фикстуре.
    const samples = FIXTURE.items
      .flatMap((a) => Object.values(a.sourceText ?? {}).map((v) => String(v).split("\n")[0].trim()))
      .filter((line) => line.length >= 25);
    expect(samples.length).toBeGreaterThan(3); // фикстура на месте, выборка не вырождена
    const leaked = samples.filter((line) => markup.includes(escapeHtml(line)));
    expect(leaked).toEqual([]);
  });

  it("вкладка не содержит markdown-заголовков, которые давал рендер снимка (marked)", () => {
    expect(markup).not.toMatch(/<h[1-6][\s>]/i);
  });
});

describe("К2: вкладки 3/4/5 — те же редактируемые формы каркаса", () => {
  it("3. Command API: эндпоинты, события шины, Request DTO", () => {
    const markup = render("cmd");
    for (const marker of ["HTTP-эндпоинты", "Входящие события из шины", "Request DTO", "Command API"]) {
      expect(markup, `нет: ${marker}`).toContain(marker);
    }
  });

  it("4. Query API: потребители, эндпоинты, Response DTO, MV-источник", () => {
    const markup = render("query");
    for (const marker of ["Потребители", "HTTP-эндпоинты", "Response DTO", "MV-источник"]) {
      expect(markup, `нет: ${marker}`).toContain(marker);
    }
  });

  it("5. MV: обзор проекций, колонки, проекционные правила, Query contract (Publish-требования)", () => {
    const markup = render("mv");
    for (const marker of ["Обзор проекций", "Колонки", "Проекционные правила", "Индексы", "Query contract (scope Query API)", "+ Добавить Materialized View"]) {
      expect(markup, `нет: ${marker}`).toContain(marker);
    }
  });
});

describe("К3: выбор контекста даёт согласованные пять вкладок (никаких документов прошлого выбора)", () => {
  const fakeApp = () => {
    const state = {};
    const setter = (k) => (v) => {
      state[k] = v;
    };
    return {
      state,
      setDesignId: setter("designId"),
      setTab: setter("tab"),
      setBc: setter("bc"),
      setAgg: setter("agg"),
      setCmd: setter("cmd"),
      setMv: setter("mv"),
      setQuery: setter("query"),
      showToast: setter("toast"),
    };
  };

  it("реальный контекст из снимка: BCC загружен, остальные вкладки — формами ЭТОГО контекста, без _apiId", async () => {
    const app = fakeApp();
    const ctl = createRegistryController(app);
    // «мусор» прошлого выбора: документы с серверными идентификаторами другого дизайна
    app.setAgg({ _apiId: "old-agg", name: "Старый агрегат" });
    app.setCmd({ _apiId: "old-cmd", contextName: "Старый контекст" });
    app.setMv({ _apiId: "old-mv", contextName: "Старый контекст" });
    app.setQuery({ _apiId: "old-query", contextName: "Старый контекст" });

    const doc = SNAPSHOT_DOCUMENTS.find((d) => d.designId !== DEMO_CHAT.designId);
    await ctl.selectItem({ id: doc.id, designId: doc.designId, name: doc.name, status: doc.status, version: doc.version });

    expect(app.state.designId).toBe(doc.designId);
    expect(app.state.tab).toBe("bc");
    expect(app.state.bc.name).toBe(doc.name); // документ BCC пришёл из снимка
    for (const key of ["agg", "cmd", "mv", "query"]) {
      expect(app.state[key], `${key}: документ прошлого выбора не сброшен`).not.toHaveProperty("_apiId");
    }
    // contextName подставлен из BCC: Save возможен без повторного ввода имени
    for (const key of ["cmd", "mv", "query"]) {
      expect(app.state[key].contextName, `${key}.contextName`).toBe(doc.name);
    }
    // Имя агрегата зависит от снимка ADC: если для этого контекста агрегаты есть — форма заполнена ими
    // (живой снимок @DO e76cfa8 пересобирается), если нет — остаётся пустой формой. Проверяем правило.
    // правило: если для ЭТОГО контекста в снимке ADC есть агрегаты — форма помечена _fromSnapshot;
    // если нет — остаётся пустой формой нового документа (снимок пересобирается, набор контекстов меняется)
    if (snapshotAggregatesOf(doc.name).length) expect(app.state.agg._fromSnapshot).toBe(true);
    expect(app.state.agg.createdWhen).toBeTruthy();
  });

  it("демо-набор Chat по-прежнему грузит все пять вкладок заполненными", async () => {
    const app = fakeApp();
    const ctl = createRegistryController(app);
    await ctl.selectItem({ ...DEMO_CHAT });
    expect(app.state.bc.name).toBeTruthy();
    expect(app.state.agg.name).toBeTruthy();
    expect(app.state.cmd.endpoints.length).toBeGreaterThan(0);
    expect(app.state.mv.views.length).toBeGreaterThan(0);
    expect(app.state.query.endpoints.length).toBeGreaterThan(0);
  });
});

describe("К4: emptyCanvasStates — чистая форма контекста для четырёх вкладок", () => {
  it("contextName одинаковый в cmd/mv/query; ADC — с createdWhen; строки-заготовки не пустые", () => {
    const s = emptyCanvasStates("Соматика");
    expect(s.cmd.contextName).toBe("Соматика");
    expect(s.mv.contextName).toBe("Соматика");
    expect(s.query.contextName).toBe("Соматика");
    expect(s.agg.createdWhen).toBeTruthy();
    expect(s.agg.valueObjects.length).toBe(1);
    expect(s.mv.views.length).toBe(1);
    expect(s.cmd.endpoints.length).toBe(1);
  });

  it("каждый вызов даёт новые _id (формы не делят строки между собой)", () => {
    const a = emptyCanvasStates("X");
    const b = emptyCanvasStates("X");
    expect(a.agg.valueObjects[0]._id).not.toBe(b.agg.valueObjects[0]._id);
    expect(a.mv.views[0]._id).not.toBe(b.mv.views[0]._id);
  });
});
