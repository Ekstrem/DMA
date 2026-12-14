# DMA/e2e — front e2e @TE (DigiTFactory)

Playwright-подпроект (зона @TE, решение владельца 2026-12-10). Браузер — системный Edge
(`channel: "msedge"`, без скачивания браузеров Playwright).

## Режимы

- **snapshot (по умолчанию):** `npm test` — локальная сборка `../dist` через `vite preview`,
  без сети и ключей. `E2E_BASE_URL=https://ekstrem.github.io/DMA/ npm test` — против GitHub Pages.
- **live:** `E2E_LIVE=1 E2E_BASE_URL=<стенд> BCC_API_KEY_FILE=<файл ключа вне репо> npm run test:live`.
  Ключ в репо и в отчёт не попадает.
- **live-реестр (TE-004):** отдельный кейс проверяет живой список — группы (Chat, CreditBank,
  DTF, EShop, XDiary) и два числа (PR #110/#122): главное **«Контекстов: N»** (env
  `E2E_EXPECT_ACTIVE`, по умолчанию 53), вторичное **«записей: M»** — по умолчанию в списке только
  активные, Deprecated скрыты в свёрнутой «Истории проб», поэтому M может быть РАВНО N; критерий —
  `M ≥ N`. Кейс печатает `bundle=<hash> в <ts>` и фактическую строку «записей». Отдельный кейс — сетевой критерий: 0 запросов с `pageSize>100`, 0 ответов 400,
  ≥2 страницы ≤100. Live-прогон возможен и с GitHub Pages (allowlist содержит
  `https://ekstrem.github.io`) и локально с `http://127.0.0.1:5180`.
- **контур `dtf-test`:** тот же набор, адрес `http://10.10.30.10:30080/api/v1`, ключ не нужен.
  Пока контур пуст — `E2E_CONTOUR=1`: проверяется факт пустого реестра (0 групп) и сетевой критерий,
  числа прода не ожидаются. После засева контура активными документами прода — тот же прогон БЕЗ
  `E2E_CONTOUR` и с `E2E_EXPECT_ACTIVE=<активных>`; ожидаемые числа совпадают с продом. Прод остаётся
  read-only: пишущие пробы — только контур.
- **свежесть снимка:** `E2E_MAX_SNAPSHOT_AGE_H=8` — снапшот-кейс парсит время из бейджа
  («snapshot · дата HH:MMZ · N» или «снимок от <ts>») и краснеет, если снимок старше 8 ч.
  Значение = интервал публикации (6 ч, 00/06/12/18 UTC) + 2 ч допуска; негативный контроль
  проверен (при 0.1 ч кейс краснеет с точным текстом). Без env гейт выключен.
- **метрики MRD-016 (только контур):** `E2E_LIVE=1 E2E_METRICS_URL=http://<контур>/metrics
  E2E_API_BASE_URL=http://<контур>/api/v1 npm test -- metrics.spec.mjs`. Проверяет 200,
  `text/plain version=0.0.4`, четыре семейства, рост `http_requests_total` до/после одного GET
  списка (печатает значения), `digest != unknown` при `E2E_EXPECT_DIGEST=1`. Правило @LM bdcc8c18:
  с края контура проверяется BCC (единственный маршрут `/metrics` в cors-proxy контура);
  остальные четыре сервиса — скрейпом по подам/`promtool` (@DO). На проде `/metrics` снаружи
  обязан быть 404 — кейс `live.spec.mjs` с `E2E_PROD_ORIGIN`.
- **негативный контроль:** `npm run test:negative` — против сборки с подложенным флагом stale
  (см. `run-negative.ps1`); доказывает, что кейс метки краснеет на дефекте.

## Прибор сверки миграции (TE-003, read-only)

`tools/check-migration-matrix.py` — только GET, ключ из файла (`BCC_API_KEY_FILE`), стенд через
`E2E_API_BASE_URL` (до `/api/v1`). Матрица Command по 14 DTF-контекстам из identity-map
(`E2E_IDENTITY_MAP`) + независимое чтение `project` у 16 BCC (detail и list) + таблица формы
detail по сервисам (Command/Query/BCC).

```powershell
$env:E2E_API_BASE_URL="https://<стенд>/api/v1"
$env:BCC_API_KEY_FILE="<файл ключа вне репо>"
python tools/check-migration-matrix.py --mode=before --save=evidence/baseline.json
# выкатка пакета сервисов
python tools/check-migration-matrix.py --mode=after  --save=evidence/after.json
```

- `--mode=before` — стенд legacy: отсутствие осей `modelEdition`/`revision`/`sourceFieldsHash`
  ожидаемо, exit 0; если ось вдруг есть — exit 1 (срез не legacy).
- `--mode=after` — оси обязательны и валидны (`^\d+\.\d+$`, int ≥ 1, 64 hex), `contentHash`
  обязан быть на верхнем уровне; `publication.contentHash` — дополнительный снимок, не расхождение.
- Сравниваем ФОРМУ (наличие/валидность/источник `top:`/`pub:`), а не значения между сервисами;
  значения сравниваются только у одного объекта «до/после» (два JSON в `evidence/`).
- Коды: 0 — совпало, 1 — расхождение, 2 — не смог посмотреть (by-design пусто/404, нет ключа).
- Документы замера фиксированы и печатаются id (Command/Query/BCC) — разные id у разных приборов
  норма, сравнивается форма.

## TE-004: типы артефактов и дельта

```powershell
# до миграции (срез как есть; Command уже мигрирован — ожидание задаём числом)
python tools/check-migration-matrix.py --mode=before --expect-command=12 `
    --types=query,adc,mv --save=evidence/before-te004.json
# после миграции
python tools/check-migration-matrix.py --mode=after --expect-command=12 `
    --types=query,adc,mv --baseline=evidence/before-te004.json --save=evidence/after-te004.json
```

- `--types=query,adc,mv` — матрица по типу: документы по `designId` из identity-map,
  печатаются `id` объекта и сценарий (`annotation` / `canonical` / `read`) по данным, не по имени.
- Ожидания — артефакт DoR `docs/arch/design/migration/expected-detail-matrix.md` §1:
  Command 12/2, Query 8/6, ADC 4/10, MV 8/2 (Draft ≠ провал; красный — потеря Published).
- `--baseline=<json>` — сравнение статусов «до/после»: «был Published, стал Draft» = регресс.
- `--expect-command=N` — ожидаемое число Published у Command (после миграции 12).
- SKIP по DoR §3 печатается отдельным блоком: Board/Communication (нет артефактов) и контексты
  без MV в источнике (Analytics, AppleHealthGateway, GarminGateway, Portability).
- Правило хешей (`63a21a54`): `sourceFields` пуст + `null` — легально; **непуст + `null` — красное**;
  не 64-hex — красное. Действует для Command/Query/ADC/MV/BCC.

## Проверка наличия событий активных Query (read-only срез @DO)

```powershell
python tools/check-active-events.py ../../Loop-do/7-deploy/probe/evidence/query-active-events-2026-12-14.tsv --expect 25
```

Срез делает @DO из продовой `Commands.DomainEvents`: `event_count=COUNT(*)` для **точного**
`SubjectName=design_id:api_version`; `Id` — идентификатор агрегата, **не события**, поэтому
`COUNT(DISTINCT Id)` не подходит. Прибор не читает БД и не пишет на стенд. Текущий срез:
24/25 с событиями; Соматика `8b4997ee…:1.0.0` — 0, **exit 1**. После согласованного ремонта
нужен **новый** read-only срез @DO: exit 0 допустим только при 25/25, а не от ручной правки TSV.
Exit 2 — повреждённый или неполный вход; этим гейтом нельзя доказать подлинность/свежесть
предоставленного TSV или корректность SQL экспорта. Сравнение прежних 24 значений с новым
срезом выполняется отдельно, в зоне @DO.

## Что НЕ проверяют эти тесты

- полнота контракта frontend↔service — openapi-guard / parity @FE;
- серверный эффект команд — named tests @MRD;
- здесь — только клиентский путь и видимые состояния UI по контракту FE-014.

В `test-results/` и `playwright-report/` — в git не идут.
