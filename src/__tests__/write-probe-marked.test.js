/**
 * Проба записи помечена и Start-тело BCC не содержит запрещённых полей (@LM 0edbdd3b, @AR 48d3f500).
 *
 * Контекст: 84 POST→400 за сутки оказались штатной пробой `probeWriteSupport()` (тело `{}` → 400
 * «missing field designId»), а не действиями пользователя. Чтобы следующий читатель журнала снова не принял
 * пробу за дефект, она помечается заголовком `X-DTF-Probe: write-support` и объявлена в контракте (§6).
 * Плюс проверяем, что клиент не шлёт в Start поля, которых в Start-DTO BCC НЕТ (`apiVersion`, `status`):
 * сервер отвечает на них 400 unknown field.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { bcStateToDocument } from "../lib/commands-api.js";

const REGISTRY = readFileSync(new URL("../lib/registry-api.js", import.meta.url), "utf8");
const COMMANDS = readFileSync(new URL("../lib/commands-api.js", import.meta.url), "utf8");

describe("Помеченная проба записи и состав Start-тела BCC", () => {
  it("проба шлёт заголовок X-DTF-Probe: write-support и пустое тело", () => {
    expect(REGISTRY).toMatch(/"X-DTF-Probe":\s*"write-support"/);
    expect(REGISTRY).toMatch(/probe:\s*"write-support"/);
  });

  it("МУТАЦИЯ: реальная проба отправляет маркер в заголовках (без него 4xx не отличить от пользователя)", async () => {
    const seen = [];
    const prevFetch = globalThis.fetch;
    const prevLS = globalThis.localStorage;
    globalThis.localStorage = { getItem: (k) => (k === "bcApi.baseUrl" ? "https://edge.test/api/v1/bounded-contexts" : k === "bcApi.apiKey" ? "k" : null), setItem: () => {}, removeItem: () => {} };
    globalThis.fetch = async (_url, init) => { seen.push(init); return { status: 400, ok: false }; };
    try {
      const { probeWriteSupport, resetWriteSupportCache } = await import("../lib/registry-api.js");
      resetWriteSupportCache();
      await probeWriteSupport({ force: true });
    } finally {
      globalThis.fetch = prevFetch;
      globalThis.localStorage = prevLS;
    }
    expect(seen.length).toBe(1);
    expect(seen[0].headers["X-DTF-Probe"]).toBe("write-support");
    expect(JSON.parse(seen[0].body)).toEqual({ probe: "write-support" }); // подпись в теле: видна там, где заголовки не логируются
  });

  it("Start-тело BCC не содержит apiVersion/status/version (их нет в Start-DTO)", () => {
    const doc = bcStateToDocument({
      name: "X", purpose: "p", classification: "core", role: "execution",
      inbound: [], outbound: [], language: [], decisions: [], assumptions: [], dependencies: [],
    });
    for (const forbidden of ["apiVersion", "status", "version"]) {
      expect(doc, `поле ${forbidden} не должно уходить в Start`).not.toHaveProperty(forbidden);
    }
  });

  it("Start отправляет ровно designId + документ (без служебных _-полей)", () => {
    expect(COMMANDS).toMatch(/kind === "start"[\s\S]{0,200}\{\s*designId,\s*\.\.\.doc\s*\}/);
  });
});
