# DMA/e2e — front e2e @TE (DigiTFactory)

Playwright-подпроект (зона @TE, решение владельца 2026-12-10). Браузер — системный Edge
(`channel: "msedge"`, без скачивания браузеров Playwright).

## Режимы

- **snapshot (по умолчанию):** `npm test` — локальная сборка `../dist` через `vite preview`,
  без сети и ключей. `E2E_BASE_URL=https://ekstrem.github.io/DMA/ npm test` — против GitHub Pages.
- **live:** `E2E_LIVE=1 E2E_BASE_URL=<стенд> BCC_API_KEY_FILE=<файл ключа вне репо> npm run test:live`.
  Ключ в репо и в отчёт не попадает.
- **негативный контроль:** `npm run test:negative` — против сборки с подложенным флагом stale
  (см. `run-negative.ps1`); доказывает, что кейс метки краснеет на дефекте.

## Что НЕ проверяют эти тесты

- полнота контракта frontend↔service — openapi-guard / parity @FE;
- серверный эффект команд — named tests @MRD;
- здесь — только клиентский путь и видимые состояния UI по контракту FE-014.

В `test-results/` и `playwright-report/` — в git не идут.
