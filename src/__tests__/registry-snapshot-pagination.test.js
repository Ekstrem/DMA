/**
 * Регресс: витрина в РЕЖИМЕ СНИМКА не должна терять документы (дефект @AR cc7f8a88).
 *
 * Факт, который поймал владелец: «не вижу банк и шоп в списке». Причина — не пагинация сервиса
 * (живой API отдаёт всё), а две вещи сразу:
 *  1) снимок src/data/bcc-snapshot.json содержал 21 документ без CreditBank/EShop;
 *  2) в режиме снимка listSnapshot пагинировал, а цикл дочитывания был только в live-ветке → UI
 *     получал первые 50 из 105, и группы были обрезаны (Chat 2 вместо 24).
 *
 * Мутационный контроль: одиночная страница (как было) ОБЯЗАНА быть неполной — иначе тест ничего не
 * доказывает и «зелёный» здесь означал бы «проверять нечего».
 */
import { describe, it, expect } from "vitest";
import { listSnapshot } from "../lib/snapshot-api.js";
import { listCanvases } from "../lib/registry-api.js";

describe("Снимок реестра: полнота вместо первой страницы", () => {
  it("снимок содержит банк и шоп (без них витрина бессмысленна)", () => {
    const all = listSnapshot({ page: 1, pageSize: 10_000 });
    const projects = new Set(all.items.map((i) => i.project));
    expect(projects.has("CreditBank"), "CreditBank должен быть в снимке").toBe(true);
    expect(projects.has("EShop"), "EShop должен быть в снимке").toBe(true);
    // после зачистки истории проб (владелец 2026-12-13) записей стало 53: проверяем НАЛИЧИЕ банка и шопа,
    // а не магическое число; «> одной страницы» проверяется мутацией ниже
    expect(all.total).toBeGreaterThan(20);
  });

  it("МУТАЦИЯ: одна страница (pageSize=50) НЕПОЛНА — цикл дочитывания обязателен", async () => {
    const single = listSnapshot({ page: 1, pageSize: 20 });
    expect(single.items.length).toBe(20);
    expect(single.total).toBeGreaterThan(single.items.length); // без цикла потеряли бы остаток

    // ВИТРИНА зовёт БЕЗ page/pageSize — и обязана получить весь реестр
    const full = await listCanvases({});
    expect(full.items.length, "listCanvases без пагинации обязан вернуть весь реестр").toBe(full.total);
    expect(full.items.length).toBeGreaterThan(20); // больше одной страницы
  });

  it("Chat не обрезан: в полном списке контекстов Chat больше, чем на одной странице витрины", async () => {
    const full = await listCanvases({});
    const chat = full.items.filter((i) => i.project === "Chat");
    expect(chat.length, "Chat должен присутствовать целиком").toBeGreaterThan(2);
  });
});
