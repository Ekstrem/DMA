/**
 * Разбор read-контракта из OpenAPI: собирает СОБРАННУЮ схему ответа GET detail.
 *
 * Зачем модуль: detail-ответы часто описаны как `allOf[базовая схема, {required: [...]}]`.
 * Если смотреть только базовую часть, видно неполный `required` — именно на этом я сделал
 * неверный вывод «у Query нет осей» (на деле они требуются вторым членом allOf). Логика вынесена,
 * чтобы её можно было проверить мутацией в памяти, не трогая чужой репозиторий сервисов.
 */

/** Развернуть $ref/allOf в плоскую схему {properties, required}. */
export function derefSchema(openapi, node, seen = new Set()) {
  const empty = { properties: {}, required: [] };
  if (!node || typeof node !== "object") return empty;
  if (node.$ref) {
    const name = node.$ref.split("/").pop();
    if (seen.has(name)) return empty;
    seen.add(name);
    return derefSchema(openapi, openapi?.components?.schemas?.[name], seen);
  }
  const merged = { properties: { ...(node.properties ?? {}) }, required: [...(node.required ?? [])] };
  if (Array.isArray(node.allOf)) {
    for (const part of node.allOf) {
      const p = derefSchema(openapi, part, seen);
      Object.assign(merged.properties, p.properties);
      merged.required.push(...p.required);
    }
  }
  return merged;
}

/** Схема ответа GET detail (`/api/v1/<artifact>/{id}`) либо null, если пути нет. */
export function detailResponseSchema(openapi) {
  const path = Object.keys(openapi?.paths ?? {}).find((p) => /^\/api\/v1\/[^/]+\/\{[^}]+\}$/.test(p));
  if (!path) return null;
  const schema = openapi.paths[path]?.get?.responses?.["200"]?.content?.["application/json"]?.schema;
  return schema ? derefSchema(openapi, schema) : null;
}

/**
 * Оси ADR-005 в read-контракте: требуются ли `modelEdition` и `revision`, есть ли запрещённое `version`.
 * Возвращает { hasModelEdition, hasRevision, requiresBoth, hasVersionField }.
 */
export function detailAxes(openapi) {
  const s = detailResponseSchema(openapi);
  if (!s) return { hasModelEdition: false, hasRevision: false, requiresBoth: false, hasVersionField: false };
  const hasModelEdition = "modelEdition" in s.properties;
  const hasRevision = "revision" in s.properties;
  const requiresBoth = s.required.includes("modelEdition") && s.required.includes("revision");
  const hasVersionField = "version" in s.properties;
  return { hasModelEdition, hasRevision, requiresBoth, hasVersionField };
}
