/**
 * Страж ФОРМАТА снимка (@LM d5be36ff: обновление по расписанию делает cron @DO, генератор в Loop).
 *
 * Зачем тест в клиенте: снимок теперь обновляется НЕ руками @FE, а внешним процессом, который коммитит в
 * `src/data/bcc-snapshot.json`. Если формат поедет (пропадёт fetchedAt, count ≠ items.length, потеряется
 * project, появится URL стенда или ключ), витрина сломается ТИХО — как это уже было с 21 документом.
 * Этот тест падает на кривом снимке раньше, чем владелец увидит пустой список.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const FILE = new URL("../data/bcc-snapshot.json", import.meta.url);
const snap = JSON.parse(readFileSync(FILE, "utf8"));

describe("Формат снимка реестра (внешнее обновление)", () => {
  it("есть fetchedAt (ISO c временем) — иначе UI не покажет «снимок от <ts>»", () => {
    expect(typeof snap.fetchedAt).toBe("string");
    expect(String(snap.fetchedAt)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  });

  it("count совпадает с числом документов", () => {
    expect(Array.isArray(snap.items)).toBe(true);
    expect(snap.count).toBe(snap.items.length);
  });

  it("у каждого документа есть id = designId и ключи project/subdomain (их читает маппер карточек)", () => {
    const bad = snap.items.filter((d) => !d?.id || d.id !== d?.designId || !("project" in d) || !("subdomain" in d));
    expect(bad.map((d) => d?.name || d?.id)).toEqual([]);
  });

  it("в снимке нет URL стенда и похожих на секреты значений", () => {
    const text = JSON.stringify(snap);
    expect(/ts\.net/i.test(text)).toBe(false);
    expect(/(api[-_]?key|authorization|bearer)\s*[:=]\s*"?[A-Za-z0-9_.-]{16,}/i.test(text)).toBe(false);
  });

  it("снимок не пустой и представляет больше одной страницы (защита от «21 документа»)", () => {
    expect(snap.items.length).toBeGreaterThan(50);
  });
});
