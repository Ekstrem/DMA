/**
 * Вкладка 6 «Профиль развёртывания» (@EX 2026-12-14).
 *
 * Требования владельца, которые проверяются здесь:
 *  1. это НАСТОЯЩАЯ вкладка фронта (в TAB_ORDER и в переключателе), а не отдельный макет;
 *  2. у картинки профиля есть НАЗВАНИЕ (подпись на изображении);
 *  3. выбор языка — обычный выбор, БЕЗ ярлыков «легаси»; кроме языка есть три стека:
 *     агрегаты/события, материализованные представления, брокер событий;
 *  4. ползунок стоит НА оси, начинается с Single и двигается по четырём остановкам.
 *
 * Мутации: убрать профиль из TAB_ORDER, вернуть ярлык «легаси», убрать один из стеков, стартовать
 * ползунок не с Single — тест краснеет.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { TAB_ORDER } from "../lib/registry-flow.js";
import {
  PROFILES, LANGUAGES, EVENT_STORES, READ_STORES, BROKERS, CUBE_CENTERS_PCT,
  initDeploymentProfile, applyProfile, isCustomCombination, configPreview, profileCaption,
  stackFieldsFor, readStoreRelation, STACK_FIELDS,
} from "../lib/deployment-profile.js";

const APP = readFileSync(new URL("../App.jsx", import.meta.url), "utf8");
const CANVAS = readFileSync(new URL("../canvases/DeploymentProfileCanvas.jsx", import.meta.url), "utf8");

describe("Вкладка 6: интеграция во фронт", () => {
  it("профиль есть в порядке вкладок и в метаданных", () => {
    expect(TAB_ORDER).toContain("prof");
    expect(TAB_ORDER.indexOf("prof")).toBe(6);
    expect(APP).toMatch(/prof:\s*\{\s*label:\s*"6\.\s*Профиль развёртывания"/);
    expect(APP).toMatch(/\{tab === "prof" && \(/);
    expect(APP).toMatch(/<DeploymentProfileCanvas data=\{prof\} setData=\{setProf\} \/>/);
  });
});

describe("Вкладка 6: картинка с названием", () => {
  it("под картинкой профиля печатается имя и число процессов", () => {
    expect(CANVAS).toMatch(/data-profile-picture/);
    expect(CANVAS).toMatch(/data-profile-picture-caption/);
    expect(profileCaption("ceqrs")).toBe("Ceqrs — Авангардная архитектура для бескомпромиссной нагрузки");
  });
});

describe("Вкладка 6: язык и три стека", () => {
  it("язык — обычный выбор без ярлыков, включая Kotlin", () => {
    expect(LANGUAGES).toEqual(["Rust", ".NET", "Go", "Kotlin"]);
    expect(CANVAS).not.toMatch(/легаси/i);
  });

  it("кроме языка выбираются агрегаты/события, MV и брокер", () => {
    expect(EVENT_STORES.length).toBeGreaterThan(1);
    expect(READ_STORES.length).toBeGreaterThan(1);
    expect(BROKERS.length).toBeGreaterThan(1);
    for (const key of ["language", "eventStore", "readStore", "broker"]) {
      expect(CANVAS, `нет селектора ${key}`).toMatch(new RegExp(`data-stack="${key}"`));
    }
  });

  it("профиль подставляет умолчания стеков, но НЕ меняет язык", () => {
    const start = { ...initDeploymentProfile(), language: "Go" };
    const next = applyProfile(start, "ceqrs");
    expect(next.language).toBe("Go");
    expect(next.eventStore).toBe("MongoDB");
    expect(next.readStore).toBe("ScyllaDB");
    expect(next.broker).toBe("Kafka");
  });

  it("нестандартная комбинация помечается, а конфиг её показывает", () => {
    const s = { ...initDeploymentProfile(), broker: "Kafka" };
    expect(isCustomCombination(s)).toBe(true);
    expect(configPreview(s).join("\n")).toMatch(/нестандартная комбинация/);
  });
});

describe("Вкладка 6: ползунок на оси", () => {
  it("стартует с Single (первая остановка)", () => {
    const s = initDeploymentProfile();
    expect(s.profile).toBe("single");
    expect(PROFILES[0].name).toBe("Single");
  });

  it("ось имеет четыре остановки, ползунок привязан к дорожке-оси", () => {
    expect(PROFILES).toHaveLength(4);
    expect(CANVAS).toMatch(/data-slider-axis/);
    expect(CANVAS).toMatch(/data-profile-slider/);
    // заливка прогресса считается от центров кубов презентации
    expect(CANVAS).toMatch(/progressPct/);
  });

  it("МУТАЦИЯ: thumb привязан к центрам кубов ИЗ ПРЕЗЕНТАЦИИ (они неравномерны — range бы разъехался)", () => {
    expect(CUBE_CENTERS_PCT).toHaveLength(4);
    // монотонно возрастают и именно так стоят в картинке презентации
    expect([...CUBE_CENTERS_PCT].sort((a, b) => a - b)).toEqual(CUBE_CENTERS_PCT);
    expect(CANVAS).toMatch(/CUBE_CENTERS_PCT\[activeIndex\]/);
    expect(CANVAS).toMatch(/data-profile-thumb/);
    // это НЕ input[type=range]: линейный ход не совпал бы с неравномерными кубами
    expect(CANVAS).not.toMatch(/data-profile-slider[\\s\\S]{0,200}type="range"/);
  });

  it("ползунок едет по оси со стрелкой, имя профиля — в пузырьке над ним", () => {
    expect(CANVAS).toMatch(/data-slider-axis/);
    expect(CANVAS).toMatch(/left: `\$\{AXIS_FROM_PCT\}%`, right: `\$\{100 - AXIS_TO_PCT\}%`/);
    expect(CANVAS).toMatch(/data-profile-bubble/);
    // стрелка нарисована у правого конца оси
    expect(CANVAS).toMatch(/border-l-\[9px\] border-l-slate-300/);
  });
});
describe("Вкладка 6: набор настроек растёт с профилем (владелец 2026-12-14)", () => {
  it("Single — только язык и одна БД", () => {
    const keys = stackFieldsFor("single").map((f) => f.key);
    expect(keys).toEqual(["language", "eventStore"]);
  });

  it("BudgetCqrs — то же, но чтение из отдельной схемы той же БД", () => {
    const keys = stackFieldsFor("budget").map((f) => f.key);
    expect(keys).toEqual(["language", "eventStore"]);
    const s = applyProfile(initDeploymentProfile(), "budget");
    expect(readStoreRelation(s)).toMatch(/та же БД PostgreSQL, отдельная схема ReadModel/);
  });

  it("Cqrs — появляется деление: БД агрегатов/событий и БД представлений", () => {
    const keys = stackFieldsFor("cqrs").map((f) => f.key);
    expect(keys).toEqual(["language", "eventStore", "readStore"]);
    // «может быть одна» — допустимый выбор той же БД
    const s = { ...applyProfile(initDeploymentProfile(), "cqrs"), readStore: "PostgreSQL · отдельная БД" };
    expect(configPreview(s).join("\n")).toMatch(/ReadStore: PostgreSQL · отдельная БД/);
  });

  it("Ceqrs — к предыдущему добавляется брокер (Kafka или Postgres)", () => {
    const keys = stackFieldsFor("ceqrs").map((f) => f.key);
    expect(keys).toEqual(["language", "eventStore", "readStore", "broker"]);
    expect(BROKERS).toEqual(["InMemory", "Postgres", "Kafka"]);
    const s = applyProfile(initDeploymentProfile(), "ceqrs");
    expect(s.broker).toBe("Kafka");
  });

  it("скрытые настройки не попадают в конфиг как выбор: Single печатает отношение, а не селектор", () => {
    const s = applyProfile(initDeploymentProfile(), "single");
    const out = configPreview(s).join("\n");
    expect(out).toMatch(/ReadStore: та же БД PostgreSQL \(без отдельной схемы\)/);
    expect(out).not.toMatch(/^Broker:/m); // в Single брокер не настраивается
    expect(Object.keys(STACK_FIELDS)).toEqual(["single", "budget", "cqrs", "ceqrs"]);
  });

  it("МУТАЦИЯ: thumb стоит в центре линии оси (top-[21px] при линии top-5 h-[2px])", () => {
    expect(CANVAS).toMatch(/data-profile-thumb/);
    expect(CANVAS).toMatch(/top-\[21px\][^"]*rounded-full/);
    expect(CANVAS).toMatch(/absolute top-5 h-\[2px\]/);
  });
});