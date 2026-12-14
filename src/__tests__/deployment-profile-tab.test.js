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
  PROFILES, LANGUAGES, EVENT_STORES, READ_STORES, BROKERS,
  initDeploymentProfile, applyProfile, isCustomCombination, configPreview, profileCaption,
} from "../lib/deployment-profile.js";

const APP = readFileSync(new URL("../App.jsx", import.meta.url), "utf8");
const CANVAS = readFileSync(new URL("../canvases/DeploymentProfileCanvas.jsx", import.meta.url), "utf8");

describe("Вкладка 6: интеграция во фронт", () => {
  it("профиль есть в порядке вкладок и в метаданных", () => {
    expect(TAB_ORDER).toContain("prof");
    expect(TAB_ORDER.indexOf("prof")).toBe(6);
    expect(APP).toMatch(/prof:\s*\{\s*label:\s*"6\.\s*Профиль"/);
    expect(APP).toMatch(/\{tab === "prof" && \(/);
    expect(APP).toMatch(/<DeploymentProfileCanvas data=\{prof\} setData=\{setProf\} \/>/);
  });
});

describe("Вкладка 6: картинка с названием", () => {
  it("под картинкой профиля печатается имя и число процессов", () => {
    expect(CANVAS).toMatch(/data-profile-picture/);
    expect(CANVAS).toMatch(/data-profile-picture-caption/);
    expect(profileCaption("ceqrs")).toBe("Ceqrs — 3 процесса (Command / Event / Query)");
  });
});

describe("Вкладка 6: язык и три стека", () => {
  it("язык — обычный выбор без ярлыков", () => {
    expect(LANGUAGES).toEqual(["Rust", ".NET", "Go"]);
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
    expect(CANVAS).toMatch(/type="range"/);
    // дорожка-ось и заливка прогресса
    expect(CANVAS).toMatch(/activeIndex \/ \(PROFILES\.length - 1\)/);
  });

  it("МУТАЦИЯ: центры кубов РАВНОМЕРНЫ — иначе thumb (линейный) не совпадёт с насечками", () => {
    const m = CANVAS.match(/const SLOTS = \[([^\]]+)\]/);
    expect(m, "SLOTS не найдены").toBeTruthy();
    const xs = m[1].split(",").map((s) => Number(s.trim()));
    expect(xs).toHaveLength(4);
    const gaps = xs.slice(1).map((x, i) => x - xs[i]);
    expect(new Set(gaps).size, `шаг неравномерный: ${gaps.join(",")}`).toBe(1);
  });

  it("ползунок натянут на ту же геометрию, что ось (left/right от AXIS_*_PCT)", () => {
    const slider = CANVAS.slice(CANVAS.indexOf("data-profile-slider"), CANVAS.indexOf("data-profile-slider") + 1800);
    expect(slider).toMatch(/left: `\$\{AXIS_LEFT_PCT\}%`/);
    expect(slider).toMatch(/right: `\$\{AXIS_RIGHT_PCT\}%`/);
    expect(CANVAS).toMatch(/data-profile-bubble/); // имя профиля едет вместе с ползунком
  });
});
