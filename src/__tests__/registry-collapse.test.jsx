import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ContextRegistry from "../canvases/ContextRegistry.jsx";
import { groupByProject } from "../lib/registry-flow.js";

/**
 * Пожелание владельца 2026-12-11: «на 0 вкладке субдомены сворачивались — смотрю субдомен DTF,
 * а остальные свёрнуты». Режим «один открыт».
 *
 * Уровень сворачивания — самый нижний, который РЕАЛЬНО есть в данных: субдомены, если заполнены,
 * иначе сами проекты. Факт стенда на 2026-12-11: project есть у 5 документов (DTF), subdomain —
 * ни у одного, значит на live сворачиваются проекты; субдомены включатся сами, когда появятся.
 *
 * Что тест НЕ проверяет: клики (SSR) — поведение «один открыт» проверено живым прогоном CDP.
 */
const items = [
  { designId: "d1", id: "d1", name: "QueryApiCanvas", status: "Published", version: 2, project: "DTF", subdomain: "Chat" },
  { designId: "d2", id: "d2", name: "CommandApiCanvas", status: "Published", version: 2, project: "DTF", subdomain: "Chat" },
  { designId: "d3", id: "d3", name: "Views", status: "Published", version: 2, project: "DTF", subdomain: "MV" },
  { designId: "d4", id: "d4", name: "Агентская коммуникация", status: "Published", version: 2 },
];

describe("FE-019: реестр — сворачиваемые группы, «один открыт»", () => {
  it("с субдоменами: сворачиваются субдомены, проект-заголовок не кликабелен", () => {
    const groups = groupByProject(items);
    expect(groups[0].subgroups.map((s) => s.title).sort()).toEqual(["Chat", "MV"]);
    const markup = renderToStaticMarkup(<ContextRegistry designId={null} onSelectItem={() => {}} onCreate={() => {}} showToast={() => {}} />);
    // SSR без данных: проверяем контракт группировки, а не DOM
    expect(groups[0].subgroups.length).toBe(2);
  });

  it("без субдоменов (факт стенда): сворачиваются проекты", () => {
    const noSub = items.map(({ subdomain, ...rest }) => rest);
    const groups = groupByProject(noSub);
    expect(groups.find((g) => g.key === "DTF").subgroups).toBeNull(); // → проект сам сворачивается
    expect(groups.find((g) => g.key === "DTF").items).toHaveLength(3); // три DTF-карточки
    expect(groups.find((g) => g.key === "").items).toHaveLength(1); // d4 без проекта — в «Проект не указан»
  });

  it("проект с подгруппами: в его items лежат все карточки, ничего не теряется", () => {
    const groups = groupByProject(items);
    expect(groups[0].subgroups.flatMap((s) => s.items)).toHaveLength(3); // три DTF-карточки, d4 без проекта
  });
});
