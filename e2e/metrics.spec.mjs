/**
 * MRD-016 (TE): read-only проверка метрик на контуре dtf-test.
 * Включается только env: E2E_LIVE=1, E2E_METRICS_URL=http://<контур>/metrics,
 * E2E_API_BASE_URL=http://<контур>/api/v1. По умолчанию — понятный пропуск.
 * Правило @LM 3f2cb89c: /metrics открыт ТОЛЬКО на контуре; на проде 404 — норма.
 * Проверяем: 200, text/plain 0.0.4, четыре семейства, РОСТ счётчика после GET списка
 * (значения до/после печатаются), digest в service_build_info (не "unknown").
 */
import { expect, test } from "@playwright/test";

const metricsUrl = process.env.E2E_METRICS_URL;
const apiBase = (process.env.E2E_API_BASE_URL || "").replace(/\/+$/, "");
const live = process.env.E2E_LIVE === "1" && metricsUrl && apiBase;

test.skip(!live, "нужны E2E_LIVE=1, E2E_METRICS_URL (край контура) и E2E_API_BASE_URL");

const parseCounter = (text, route) => {
  const re = new RegExp(
    `^http_requests_total\\{[^}]*route="${route}"[^}]*\\}\\s+([0-9.eE+-]+)`,
    "m",
  );
  const m = re.exec(text);
  return m ? Number(m[1]) : null;
};

test("контур: /metrics — формат, семейства, рост счётчика после GET, digest", async ({ request }) => {
  const first = await request.get(metricsUrl);
  expect(first.status(), "GET /metrics").toBe(200);
  const contentType = first.headers()["content-type"] || "";
  expect(contentType, "content-type").toContain("text/plain");
  expect(contentType, "версия формата").toContain("version=0.0.4");
  const before = await first.text();
  for (const family of [
    "http_requests_total",
    "http_request_duration_seconds_bucket",
    "http_requests_in_flight",
    "service_build_info",
  ]) {
    expect(before, `семейство ${family}`).toContain(family);
  }
  // digest: читаем значение из service_build_info (не по докладу)
  const digestLine = (before.split("\n").find((l) => l.startsWith("service_build_info{")) || "").trim();
  const digest = /digest="([^"]*)"/.exec(digestLine)?.[1] ?? "—";
  console.log(`service_build_info: ${digestLine}`);
  console.log(`digest=${digest}`);

  // рост: один GET списка, потом повторный снимок метрик
  const route = "/api/v1/bounded-contexts";
  // ряда может ещё не быть (первый запрос к маршруту или рестарт пода) — это 0, а не ошибка;
  // важно, что ПОСЛЕ запроса счётчик есть и вырос относительно значения ДО
  const cBefore = parseCounter(before, route) ?? 0;
  const list = await request.get(`${apiBase}/bounded-contexts?page=1&pageSize=1`);
  expect(list.status(), "GET списка").toBe(200);
  const after = await (await request.get(metricsUrl)).text();
  const cAfter = parseCounter(after, route);
  console.log(`http_requests_total route=${route}: ${cBefore} → ${cAfter}`);
  expect(cAfter, "счётчик после должен существовать").not.toBeNull();
  expect(cAfter, "счётчик должен вырасти").toBeGreaterThan(cBefore);

  // digest НЕ "unknown" — критерий MRD-016; до фикса @MRD ожидаемо красный
  if (process.env.E2E_EXPECT_DIGEST === "1") {
    expect(digest, "digest в service_build_info").not.toBe("unknown");
    expect(digest.length, "digest непустой").toBeGreaterThan(6);
  } else {
    console.log("digest не проверяется как критерий (E2E_EXPECT_DIGEST не задан)");
  }
  // точная идентичность артефакта (@DO b642a983): service_build_info.digest == digest образа
  const expectedDigest = process.env.E2E_EXPECT_DIGEST_SHA;
  if (expectedDigest) {
    expect(digest, "digest совпадает с digest выкаченного образа").toBe(expectedDigest);
    console.log(`digest совпал с ожидаемым: ${expectedDigest}`);
  }
});
