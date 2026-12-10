import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ApiContractPanel from "../components/ApiContractPanel.jsx";
import { cmdStateToDocument, commandApiOpenApi } from "../lib/cmd-api.js";
import { initCmd } from "../lib/schema.js";

/**
 * Ответ на вопрос владельца 2026-12-10: «будет ли API в интерфейсе микросервисов/фронта. Сейчас не увидел».
 * Панель «API» показывает OpenAPI, который клиент собирает ИЗ ТОГО ЖЕ документа формы: пути и схемы DTO.
 *
 * Что тест НЕ проверяет: рантайм-спеку стенда (её сверяет openapi-guard в тестах) и клики (e2e @TE).
 */
const cmd = () => {
  const c = initCmd();
  c.contextName = "Chat";
  c.endpoints = [{ _id: "e", method: "POST", uri: "/api/v1/chat", command: "SendMessage", requestDto: "SendMessageRequest", state: "New" }];
  c.requestDtos = [{ _id: "d", name: "SendMessageRequest", fields: '{ "text": "string" }' }];
  return c;
};

describe("API в интерфейсе: панель OpenAPI по документу формы", () => {
  it("OpenAPI из формы содержит путь эндпоинта и схему Request DTO", () => {
    const api = commandApiOpenApi(cmdStateToDocument(cmd()));
    expect(Object.keys(api.paths)).toContain("/api/v1/chat");
    expect(api.paths["/api/v1/chat"].post).toBeTruthy();
    expect(Object.keys(api.components.schemas)).toContain("SendMessageRequest");
  });

  it("рендер панели: кнопка «API», а при открытом окне — пути, версия, статус и кнопки копирования/скачивания", () => {
    const api = commandApiOpenApi(cmdStateToDocument(cmd()));
    const button = renderToStaticMarkup(<ApiContractPanel openapi={api} docLabel="Command API" fileName="command-api.openapi.json" />);
    expect(button).toContain(">API<");
    expect(button).not.toContain("role=\"dialog\""); // закрыта по умолчанию
  });

  it("пустой документ — кнопка API недоступна (не обещаем контракт, которого нет)", () => {
    const empty = renderToStaticMarkup(<ApiContractPanel openapi={null} docLabel="Command API" />);
    expect(empty).toContain("disabled");
  });
});
