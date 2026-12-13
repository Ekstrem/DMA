import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import CommandApiCanvas from "../canvases/CommandApiCanvas.jsx";
import QueryApiCanvas from "../canvases/QueryApiCanvas.jsx";
import { initCmd, initQuery } from "../lib/schema.js";

/**
 * ДЕФЕКТ, найденный при визуальной проверке 2026-12-13: компонент Input содержит жёсткий `w-full`,
 * поэтому `className="w-16"` на поле версии не работал — версия занимала всю строку (356px из 382),
 * а поле «Имя контекста» с `flex-1` сжималось до 18px (min-content). Значение в поле БЫЛО, но прочитать
 * и править его было нельзя — «поле есть» ≠ «полем можно пользоваться».
 * Лечение: обёртки с явной шириной (имя — flex-1 min-w-0, версия — w-16 shrink-0).
 * Здесь проверяется СТРУКТУРА обёрток; пригодность ширины доказана измерением в браузере (310px/64px).
 */
const both = [
  ["Command", CommandApiCanvas, initCmd()],
  ["Query", QueryApiCanvas, initQuery()],
];

describe.each(both)("%s-канвас: поля заголовка не сжимаются", (_name, Canvas, data) => {
  const html = renderToStaticMarkup(<Canvas data={data} setData={() => {}} />);

  it("имя контекста в обёртке flex-1 min-w-0 (забирает остаток строки)", () => {
    expect(html).toContain("flex-1 min-w-0");
  });

  it("версия в обёртке w-16 shrink-0 (фиксирована, не растягивается)", () => {
    expect(html).toContain("w-16 shrink-0");
  });

  it("НЕГАТИВНЫЙ КОНТРОЛЬ: конфликтного className=\"flex-1\"/\"w-16\" на самих input больше нет", () => {
    // ищем input-теги с этими классами: до фикса они были и давали коллапс
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs.some((i) => i.includes("flex-1"))).toBe(false);
    expect(inputs.some((i) => /\bw-16\b/.test(i))).toBe(false);
  });
});
