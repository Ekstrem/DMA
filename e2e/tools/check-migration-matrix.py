#!/usr/bin/env python3
"""TE-003: read-only прибор сверки матрицы миграции (4-й независимый слой).

Только GET, ключ только из файла (env BCC_API_KEY_FILE), в вывод не печатается.
Слои сверки (ожидания @AR a9c86b22):
  Command: по 14 DTF-контекстам из identity-map GET /command-apis/by-design/{designId}
           (массив 0..N; Deprecated отбрасываем; берём максимальную version).
           Ожидание (--phase after): 12 Published; у 8 с реальными URI
           uriName ∈ {apple-health, catalog, daily-metrics, garmin, journal,
           portability, privacy, somatic-series} и endpoints>0; у 4 оболочек
           (Messages, Analytics, Client, Partners) noEndpointsReason непуст;
           Agents и Access-Control — Draft (манифест, не расхождение).
           `--phase before` — ожидание 0 Published (срез ДО миграции).
  BCC: GET /bounded-contexts/{designId} — чтение sourceFields.project у 16
       мигрированных; ожидание 16/16 непустых.

Коды возврата: 0 — полное совпадение; 1 — расхождение; 2 — не смог посмотреть
(by-design пусто/404 у всех контекстов ИЛИ ключа/файла нет).

ВАЖНО (ADR-005 в ревизии @AR d4b453fc, 2026-12-13; заменяет спорную ревизию ADR-005):
решение владельца — причина путаницы была В ИМЕНИ, EDM не пересматривается:
  • EDM-агрегат `Version` (long, Unix ms timestamp) — как в EDM, документом не читается;
  • документ дизайна — `modelEdition` (string MAJOR.MINOR; пока документ не реализован
    в сервисе — все правки MINOR);
  • контракт — `apiVersion`; технический счётчик записей — `revision` (+1 на сохранение
    канона, expectedRevision → 409);
  • аннотации и verification не меняют ни modelEdition, ни revision (оси sourceFieldsHash,
    verifiedAt); легаси-чтение: v1 → 1.0, v7 → 1.6.
Пока @MRD не выкатил пакет, в рантайме ещё `version` — прибор печатает `~legacy<N>`
как «modelEdition НЕ НАБЛЮДАЕМ». Критерии строятся на полях, а не на номерах.

НЕ проверяет: запись/сохранение (это прибор @FE check:source-fields-diff и
named tests @MRD) — прибор принципиально не пишет в стенд.
"""
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request

API_BASE = os.environ.get("E2E_API_BASE_URL", "https://xdiary-vps1.taile0b6ee.ts.net/api/v1").rstrip("/")
KEY_FILE = os.environ.get("BCC_API_KEY_FILE", "C:/Users/About/Documents/DTF/secrets/bcc-preview-apikey.txt")
IDENTITY_MAP = os.environ.get(
    "E2E_IDENTITY_MAP",
    "C:/Users/About/Documents/DTF/Loop-te/docs/arch/design/migration/identity-map.json",
)

REAL_URI_CONTEXTS = {
    "apple-health", "catalog", "daily-metrics", "garmin", "journal",
    "portability", "privacy", "somatic-series",
}
# отличие «поле не реализовано» (ключа нет) от «поле есть, но null» (@AR 44eb89d5)
MISSING = object()


def show(value):
    if value is MISSING:
        return "~"
    if value is None:
        return "null"
    text = str(value)
    return text if text else '""'
SHELL_CONTEXTS = {"Messages", "Analytics", "Client", "Partners"}
DRAFT_CONTEXTS = {"Agents", "Access-Control"}
SKIPPED_CONTEXTS = {"Board", "Communication"}
DTF_PREFIXES = ("Chat/", "XDiary/")

# TE-004: типы артефактов. Матрица ожиданий по типам (кроме command) — от @AR артефактом;
# до её получения прибор печатает счётчики и проверяет ФОРМУ (оси/валидность/источник).
ARTIFACT_TYPES = {
    "command": {"path": "/command-apis", "id": "commandApiId", "skipped": SKIPPED_CONTEXTS,
                "expect": (12, 2), "canonical": True},
    "query": {"path": "/query-apis", "id": "queryApiId", "skipped": SKIPPED_CONTEXTS,
              "expect": (8, 6), "canonical": True},
    "adc": {"path": "/aggregate-designs", "id": "aggregateDesignId", "skipped": SKIPPED_CONTEXTS,
            "expect": (4, 10), "canonical": False},
    "mv": {"path": "/materialized-views", "id": "materializedViewId",
           "skipped": {"Board", "Communication", "Analytics", "AppleHealthGateway",
                       "GarminGateway", "Portability"},
           "expect": (8, 2), "canonical": False},
}
# осознанные SKIP по DoR §3 — печатаются отдельным блоком и не краснеют
NO_MV_IN_SOURCE = {"Analytics", "AppleHealthGateway", "GarminGateway", "Portability"}

# @DO c303d42d / @LM 85814c83: карта = 21 объект — 16 контекстов 03-ddd + 5 DTF-канвасов.
# Канвасы живут отдельными designId (из Discovery 5f3d71fd) и BCC-документами;
# критерий «0 красных по карте» считается по всем 21, знаменатель называем вслух.
DTF_CANVASES = {
    "BoundedContextCanvas": "28dd01a4-e946-540b-a428-eddbb2dc77ea",
    "AggregateDesignCanvas": "16d57cfa-8034-5e9e-b6a7-e00424361388",
    "CommandApiCanvas": "21546843-194c-5360-bdb1-58c1e538c5ef",
    "QueryApiCanvas": "a14b7dca-ac23-551c-8287-bb43ca71ef28",
    "MaterializedViewsCanvas": "b2a5fe15-4290-5890-baff-98ceeb58b34f",
}


def load_key():
    try:
        with open(KEY_FILE, "r", encoding="utf-8") as fh:
            key = fh.read().strip()
    except OSError as exc:
        print(f"[exit 2] не смог прочитать файл ключа: {exc}")
        sys.exit(2)
    if not key:
        print("[exit 2] файл ключа пуст")
        sys.exit(2)
    return key


def get_json(path, key):
    url = f"{API_BASE}{path}"
    req = urllib.request.Request(
        url, headers={"Accept": "application/json", "X-Gravitee-Api-Key": key}
    )
    ctx = ssl.create_default_context()
    last_err = None
    for _attempt in range(2):  # один ретрай: транзиентный обрыв не должен выглядеть дефектом
        try:
            with urllib.request.urlopen(req, timeout=30, context=ctx) as resp:
                return json.loads(resp.read().decode("utf-8")), None
        except urllib.error.HTTPError as exc:
            last_err = f"HTTP {exc.code}"
            if exc.code < 500:
                break  # 4xx не ретраим: это ответ, а не сбой
        except Exception as exc:  # noqa: BLE001 - любая сетевая ошибка = «не смог посмотреть»
            last_err = str(exc)
    return None, last_err


def short_context(source_ref):
    return source_ref.split("/03-ddd/")[-1].replace("BC-", "")


def edition_key(row):
    """Ключ старшинства: modelEdition (MAJOR.MINOR) → легаси version → revision."""
    me = row.get("modelEdition")
    if isinstance(me, str) and re.fullmatch(r"\d+\.\d+", me):
        major, minor = me.split(".")
        return (int(major), int(minor))
    legacy = row.get("version")
    if isinstance(legacy, int):
        return (legacy, 0)
    revision = row.get("revision")
    if isinstance(revision, int):
        return (revision, 0)
    return (-1, -1)


def pick_active(rows):
    active = [r for r in rows if str(r.get("status", "")).lower() != "deprecated"]
    if not active:
        return None
    return max(active, key=edition_key)


def matrix_for_type(tkey, key, dtf_ctx, phase, baseline=None, require_project=False):
    """TE-004: матрица по одному типу артефакта (только GET). Ожидания — DoR
    docs/arch/design/migration/expected-detail-matrix.md §1–§3: Draft ≠ провал,
    красный только при потере Published и при нарушении формы/оси."""
    cfg = ARTIFACT_TYPES[tkey]
    expect_pub, expect_draft = cfg["expect"]
    print()
    print(f"{tkey.upper()}: документы по DTF-контекстам ({cfg['path']}/by-design/{{designId}})")
    head = (
        f"{'контекст':22} {'status':12} {'modelEdition':>12} {'revision':>8} "
        f"{'sfHash':>10} contentHash {'сценарий':10} id объекта"
    )
    print(head)
    print("-" * len(head))
    problems = []
    stats = {}
    seen_docs = 0
    unreachable = 0
    skipped_ctx = []
    status_by_ctx = {}
    for item in dtf_ctx:
        ctx = short_context(item["sourceRef"])
        if ctx in cfg["skipped"]:
            skipped_ctx.append(ctx)
            continue
        rows, err = get_json(f"{cfg['path']}/by-design/{item['designId']}", key)
        if err is not None or rows is None:
            unreachable += 1
            problems.append(f"{tkey}.{ctx}: by-design недоступен ({err})")
            continue
        if not isinstance(rows, list):
            problems.append(f"{tkey}.{ctx}: by-design вернул не массив")
            continue
        doc = pick_active(rows)
        if doc is None:
            problems.append(f"документ {tkey}.{ctx}: нет активной версии — ожидался документ по матрице §1")
            print(f"{ctx:22} {'— нет активного':12}")
            continue
        seen_docs += 1
        status = str(doc.get("status", "?"))
        stats[status] = stats.get(status, 0) + 1
        me = doc.get("modelEdition", MISSING)
        rev = doc.get("revision", MISSING)
        status_by_ctx[ctx] = {
            "status": status,
            "modelEdition": None if me is MISSING else me,
            "revision": None if rev is MISSING else rev,
        }
        sfh = doc.get("sourceFieldsHash", MISSING)
        ch = doc.get("contentHash", MISSING)
        src_fields = doc.get("sourceFields", MISSING)
        src_nonempty = isinstance(src_fields, dict) and len(src_fields) > 0
        # приёмка @LM 3588e083 (задача 1 @MRD): `project` в detail для ADC/Command/Query/MV,
        # вычисляется из sourceFields.project. Проверка включается флагом --require-project,
        # чтобы до реализации кейс не был красным по нереализованному контракту.
        if require_project:
            src_project = (src_fields or {}).get("project") if isinstance(src_fields, dict) else None
            detail_project = doc.get("project", MISSING)
            if detail_project is MISSING:
                problems.append(f"проект {tkey}.{ctx}: ключа `project` в detail нет")
            elif src_project:
                if not detail_project:
                    problems.append(
                        f"проект {tkey}.{ctx}: sourceFields.project={src_project!r}, а detail.project={show(detail_project)}"
                    )
                elif str(detail_project) != str(src_project):
                    problems.append(
                        f"проект {tkey}.{ctx}: detail.project={detail_project!r} ≠ sourceFields.project={src_project!r}"
                    )
        # сценарий по данным, не по имени объекта (@AR / @DO c73d0142)
        if src_nonempty:
            scenario = "annotation"
        elif cfg["canonical"] and (doc.get("uriName", MISSING) is not MISSING
                                   or doc.get("noEndpointsReason", MISSING) is not MISSING):
            scenario = "canonical"
        else:
            scenario = "read"
        if phase == "after":
            if not (isinstance(me, str) and re.fullmatch(r"\d+\.\d+", me)):
                problems.append(f"форма {tkey}.{ctx}: modelEdition={show(me)} — не MAJOR.MINOR")
            if not (isinstance(rev, int) and rev >= 1):
                problems.append(f"форма {tkey}.{ctx}: revision={show(rev)} — не int ≥ 1")
            # @AR 63a21a54: hash обязан быть не-null, если sourceFields непуст;
            # null при пустых sourceFields — легально (ADR-004 §читать как «аннотаций нет»)
            if sfh is MISSING:
                problems.append(f"форма {tkey}.{ctx}: sourceFieldsHash отсутствует (ключа нет)")
            elif sfh is None and src_nonempty:
                problems.append(
                    f"форма {tkey}.{ctx}: sourceFields непуст ({len(src_fields)} ключей), но sourceFieldsHash=null"
                )
            elif sfh is not None and not (isinstance(sfh, str) and re.fullmatch(r"[a-f0-9]{64}", sfh)):
                problems.append(f"форма {tkey}.{ctx}: sourceFieldsHash={show(sfh)[:12]} — не 64 hex")
            if ch is MISSING:
                problems.append(f"форма {tkey}.{ctx}: contentHash отсутствует на верхнем уровне")
            elif ch is not None and not (isinstance(ch, str) and re.fullmatch(r"[a-f0-9]{64}", ch)):
                problems.append(f"форма {tkey}.{ctx}: contentHash={show(ch)[:12]} — не 64 hex")
            if cfg["canonical"]:
                for name in ("uriName", "noEndpointsReason"):
                    if doc.get(name, MISSING) is MISSING:
                        problems.append(f"форма {tkey}.{ctx}: {name} — ключа нет (обязан быть, null допустим)")
            if baseline:
                was = baseline.get(tkey, {}).get(ctx)
                was_status = was.get("status") if isinstance(was, dict) else was
                if was_status == "Published" and status != "Published":
                    problems.append(f"регресс {tkey}.{ctx}: был Published, стал {status}")
                # массовая проверка инварианта ADR-005 (@AR ced2f675): аннотация не двигает
                # modelEdition/revision — сравниваем у ТОГО ЖЕ объекта до/после
                if isinstance(was, dict):
                    if was.get("modelEdition") is not None and me is not MISSING and was["modelEdition"] != me:
                        problems.append(
                            f"регресс {tkey}.{ctx}: modelEdition {was['modelEdition']}→{show(me)} (аннотация не должна двигать)"
                        )
                    if was.get("revision") is not None and rev is not MISSING and was["revision"] != rev:
                        problems.append(
                            f"регресс {tkey}.{ctx}: revision {was['revision']}→{show(rev)} (аннотация не должна двигать)"
                        )
        cell_me = show(me) if me is not MISSING else "~"
        cell_rev = show(rev)
        cell_sfh = (str(sfh)[:8] if isinstance(sfh, str) else show(sfh))
        cell_ch = "top" if ch is not MISSING else "~"
        doc_id = doc.get(cfg["id"]) or doc.get("id") or "—"
        print(
            f"{ctx:22} {status:12} {cell_me:>12} {cell_rev:>8} {str(cell_sfh):>10} "
            f"{cell_ch:11} {scenario:10} {doc_id}"
        )
    counts = ", ".join(f"{k}={v}" for k, v in sorted(stats.items()))
    published = stats.get("Published", 0)
    draft = stats.get("Draft", 0)
    print(f"  {tkey.upper()}: документов {seen_docs}, статусы: {counts or '—'}")
    print(f"  {tkey.upper()}: ожидание DoR §1 — Published {expect_pub}, Draft {expect_draft}")
    if phase == "after":
        if published < expect_pub:
            problems.append(
                f"матрица {tkey}: Published {published} < ожидаемых {expect_pub} (DoR §1: Draft ≠ провал, потеря Published = красный)"
            )
    else:
        # before: срез фиксируем как есть, красный только если осей нет вообще (не legacy-стенд)
        pass
    if skipped_ctx:
        print(f"  SKIP (DoR §3, не красный): {', '.join(sorted(skipped_ctx))}")
    if unreachable and seen_docs == 0:
        print(f"[exit 2] {tkey}: ни один документ не прочитан — НЕ ПРОВЕРЕНО")
        problems.append(f"{tkey}: не смог прочитать ни один документ (exit 2)")
    return problems, status_by_ctx

def list_project_check(tkey, key):
    """@AR 197ca283 / @LM 3588e083: `project` обязан быть в LIST у всех активных
    документов; у документов с непустым sourceFields.project значение обязано совпадать.
    Раньше мой слой проверял project только в detail — дыру нашёл @AR (Query 24/25)."""
    cfg = ARTIFACT_TYPES[tkey]
    path = cfg["path"]
    items = []
    page = 1
    while True:
        data, err = get_json(f"{path}?page={page}&pageSize=100", key)
        if err is not None or not isinstance(data, dict):
            return [f"{tkey}: список недоступен ({err})"], 0, 0
        chunk = data.get("items") or []
        items.extend(chunk)
        if len(chunk) < 100:
            break
        page += 1
    active = [it for it in items if str(it.get("status", "")).lower() != "deprecated"]
    missing = [it for it in active if "project" not in it]
    problems = []
    for it in missing:
        problems.append(
            f"list.project {tkey}: ключа нет у {it.get(cfg['id']) or it.get('id')} ({it.get('contextName') or it.get('name')})"
        )
    # значение: сверяем с detail только там, где в list.project пусто/null
    empty = [it for it in active if "project" in it and not it.get("project")]
    mismatched = 0
    for it in empty:
        doc_id = it.get(cfg["id"]) or it.get("id")
        detail, derr = get_json(f"{path}/{doc_id}", key)
        if derr is None and isinstance(detail, dict):
            src = (detail.get("sourceFields") or {}).get("project")
            if src:
                mismatched += 1
                problems.append(
                    f"list.project {tkey}: у {doc_id} пусто, а sourceFields.project={src!r} — не выведено"
                )
        if len(problems) > 20:
            break
    print(
        f"  LIST {tkey}: активных {len(active)}, project в list "
        f"{len(active) - len(missing)}/{len(active)}; пусто у {len(empty)}, из них с sourceFields.project: {mismatched}"
    )
    return problems, len(active) - len(missing), len(active)


def main():
    phase = "after"
    save_path = None
    sample = 0
    types = ["command"]
    baseline_types = None
    require_project = False
    for arg in sys.argv[1:]:
        if arg.startswith("--phase=") or arg.startswith("--mode="):
            phase = arg.split("=", 1)[1]
        if arg.startswith("--save="):
            save_path = arg.split("=", 1)[1]
        if arg.startswith("--baseline="):
            base_path = arg.split("=", 1)[1]
            try:
                with open(base_path, "r", encoding="utf-8") as fh:
                    baseline_types = (json.load(fh) or {}).get("types")
            except (OSError, json.JSONDecodeError) as exc:
                print(f"[exit 2] не смог прочитать baseline {base_path}: {exc}")
                sys.exit(2)
        if arg.startswith("--sample="):
            sample = int(arg.split("=", 1)[1])
        if arg == "--require-project":
            require_project = True
        if arg.startswith("--types="):
            types = [t.strip() for t in arg.split("=", 1)[1].split(",") if t.strip()]
    unknown = [t for t in types if t not in ARTIFACT_TYPES]
    if unknown:
        print(f"[exit 2] неизвестный тип: {unknown}; доступны: {sorted(ARTIFACT_TYPES)}")
        sys.exit(2)
    expect_published = 0 if phase == "before" else 12
    for arg in sys.argv[1:]:
        if arg.startswith("--expect-command="):
            expect_published = int(arg.split("=", 1)[1])
    snapshot_rows = []

    key = load_key()
    try:
        with open(IDENTITY_MAP, "r", encoding="utf-8") as fh:
            identities = json.load(fh)["identities"]
    except (OSError, KeyError, json.JSONDecodeError) as exc:
        print(f"[exit 2] не смог прочитать identity-map: {exc}")
        sys.exit(2)

    dtf = [i for i in identities if str(i.get("sourceRef", "")).startswith(DTF_PREFIXES)]
    dtf_ctx = [i for i in dtf if "/03-ddd/" in i["sourceRef"]]
    print(f"identity-map: {len(dtf)} DTF-записей, из них 03-ddd: {len(dtf_ctx)}")
    print(f"фаза: {phase} (ожидание Published = {expect_published})")
    print()

    problems = []
    unreachable = 0
    published = 0
    uri_ok = 0
    shells_ok = 0
    draft_seen = set()

    header = (
        f"{'контекст':22} {'status':10} {'modelEd':>10} {'revision':>8} {'sfHash':10} "
        f"{'uriName':16} {'endpoints':>9} noEndpointsReason"
    )
    print(header)
    print("-" * len(header))
    for item in dtf_ctx:
        ctx = short_context(item["sourceRef"])
        if ctx in SKIPPED_CONTEXTS:
            print(f"{ctx:22} {'SKIP':10} {'':>8} {'':>8} {'':10} {'':16} {0:>9} (нет 03-command-канваса)")
            continue
        rows, err = get_json(f"/command-apis/by-design/{item['designId']}", key)
        if err is not None or rows is None:
            unreachable += 1
            print(f"{ctx:22} {'ERR':10} {'':>8} {'':>8} {'':10} {'':16} {0:>9} {err}")
            continue
        if not isinstance(rows, list):
            problems.append(f"{ctx}: by-design вернул не массив ({type(rows).__name__})")
            continue
        doc = pick_active(rows)
        if doc is None:
            unreachable += 1
            print(f"{ctx:22} {'нет':10} {'':>8} {'':>8} {'':10} {'':16} {0:>9} (0..N без активной версии)")
            continue
        status = str(doc.get("status", "?"))
        # ADR-005 в ревизии @AR 7a7f1728 (решение владельца 2026-12-13): слово «version» для нашего
        # поля НЕ используется — поле документа называется `modelEdition` (MAJOR.MINOR).
        # EDM-агрегат `Version` (Unix ms timestamp) не пересматривается; документом не читается.
        # Пока @MRD не выкатил пакет, в рантайме ещё старое `version` — «НЕ НАБЛЮДАЕМ».
        model_edition = doc.get("modelEdition", MISSING)
        legacy_version = doc.get("version") if model_edition is MISSING else None
        revision = doc.get("revision", MISSING)
        if isinstance(legacy_version, int) and revision is MISSING:
            revision = legacy_version  # легаси-чтение: revision = прежний числовой version
        if model_edition is MISSING:
            me_shown = f"~legacy{legacy_version}" if legacy_version is not None else "~"
        else:
            me_shown = show(model_edition)
        sf_hash = doc.get("sourceFieldsHash", MISSING)
        uri_name = doc.get("uriName", MISSING)
        endpoints = doc.get("endpoints") or []
        reason = doc.get("noEndpointsReason", MISSING)
        uri_value = uri_name if isinstance(uri_name, str) else ""
        reason_value = reason if isinstance(reason, str) else ""
        if status.lower() == "published":
            published += 1
            if uri_value:
                if uri_value in REAL_URI_CONTEXTS and len(endpoints) > 0:
                    uri_ok += 1
                else:
                    problems.append(f"{ctx}: uriName={uri_value!r}, endpoints={len(endpoints)} — не по матрице")
            elif reason_value:
                if ctx in SHELL_CONTEXTS:
                    shells_ok += 1
                else:
                    problems.append(f"{ctx}: Published с noEndpointsReason, но не оболочка")
            else:
                problems.append(f"{ctx}: Published без uriName и без noEndpointsReason")
        elif status.lower() == "draft":
            draft_seen.add(ctx)
            if phase == "after" and ctx not in DRAFT_CONTEXTS:
                problems.append(f"{ctx}: Draft, хотя манифест ждёт Published")
        # @AR 0a0f051b: для Command/Query канонические поля обязаны присутствовать КЛЮЧОМ
        # в каждом detail-документе (null допустим, отсутствие ключа = нарушение)
        if phase == "after" and ARTIFACT_TYPES["command"]["canonical"]:
            for name in ("uriName", "noEndpointsReason"):
                if doc.get(name, MISSING) is MISSING:
                    problems.append(f"форма command.{ctx}: {name} — ключа нет (обязан быть, null допустим)")
        print(
            f"{ctx:22} {status:10} {me_shown:>12} {show(revision):>8}"
            f" {show(sf_hash)[:8]:10} {show(uri_name):16} {len(endpoints):>9} {show(reason)[:40]}"
        )
        snapshot_rows.append(
            {
                "context": ctx,
                "status": status,
                "modelEdition": None if model_edition is MISSING else model_edition,
                "modelEditionRaw": me_shown,
                "revision": None if revision is MISSING else revision,
                "sourceFieldsHash": None if sf_hash is MISSING else sf_hash,
                "uriName": None if uri_name is MISSING else uri_name,
                "endpoints": len(endpoints),
                "noEndpointsReason": None if reason is MISSING else reason,
            }
        )

    print()
    if unreachable and published == 0 and unreachable >= len(dtf_ctx) - len(SKIPPED_CONTEXTS):
        print("[exit 2] by-design недоступен ни у одного контекста — не смог посмотреть")
        sys.exit(2)

    type_status = {}
    for tkey in types:
        if tkey == "command":
            continue
        type_problems, type_status[tkey] = matrix_for_type(
            tkey, key, dtf_ctx, phase, baseline_types, require_project
        )
        problems.extend(type_problems)
        if require_project and phase == "after":
            list_problems, _ok, _total = list_project_check(tkey, key)
            problems.extend(list_problems)

    print(
        "BCC: ДВА независимых поля (list project — read-side расчёт сервиса; detail sourceFields.project — документ):"
    )
    list_project = {}
    page = 1
    while True:
        data, err = get_json(f"/bounded-contexts?page={page}&pageSize=100", key)
        if err is not None or data is None:
            print(f"  (list недоступен: {err})")
            break
        items = data.get("items") or []
        for it in items:
            list_project[it.get("id")] = it.get("project") or ""
        if len(items) < 100:
            break
        page += 1
    print("DETAIL по сервисам: наблюдаемость полей (форма detail различается — это надо видеть, а не находить при инциденте):")
    detail_checked = {}
    chosen = {}
    # Command: detail по commandApiId первого активного документа Messages
    rows, _err = get_json("/command-apis/by-design/55bfdaf2-f40d-533b-85f6-610c07d60648", key)
    if isinstance(rows, list) and rows:
        doc0 = pick_active(rows)
        if doc0 and doc0.get("commandApiId"):
            detail_checked["Command"] = get_json(f"/command-apis/{doc0['commandApiId']}", key)
            chosen["Command"] = doc0["commandApiId"]
    # Query: детерминированная выборка — активный документ с минимальным queryApiId
    # (иначе два прибора берут разные документы, и хеши выглядят как расхождение стенда)
    qlist, _qerr = get_json("/query-apis?page=1&pageSize=50", key)
    if isinstance(qlist, dict) and (qlist.get("items") or []):
        qitems = [
            it for it in qlist["items"] if str(it.get("status", "")).lower() != "deprecated"
        ]
        if not qitems:  # все в выдаче Deprecated — берём как есть, чтобы не терять замер
            qitems = list(qlist["items"])
        qitems.sort(key=lambda it: str(it.get("queryApiId") or it.get("id") or ""))
        qit = qitems[0]
        qid = qit.get("queryApiId") or qit.get("id")
        chosen["Query"] = qid
        detail_checked["Query"] = get_json(f"/query-apis/{qid}", key)
    # BCC: detail по designId первого контекста
    detail_checked["BCC"] = get_json(f"/bounded-contexts/{dtf_ctx[0]['designId']}", key)
    chosen["BCC"] = dtf_ctx[0]["designId"]

    axis_names = ("modelEdition", "revision", "sourceFieldsHash", "contentHash", "uriName", "noEndpointsReason", "sourceFields")
    dhead = f"{'сервис':10} " + " ".join(f"{n[:16]:>16}" for n in axis_names)
    print(dhead)
    print("-" * len(dhead))
    axis_seen = {n: [] for n in axis_names}
    forms = {}  # service -> axis -> (value, source) ; source = 'top' | 'pub' | None
    for service, (doc, err) in detail_checked.items():
        if err is not None or doc is None:
            print(f"{service:10} (detail недоступен: {err})")
            continue
        cells = []
        forms[service] = {}
        for name in axis_names:
            value = doc.get(name, MISSING)
            source = "top" if value is not MISSING else None
            if name == "contentHash" and value is MISSING:
                pub = doc.get("publication")
                if isinstance(pub, dict) and pub.get("contentHash", MISSING) is not MISSING:
                    value = pub.get("contentHash", MISSING)  # Command: хеш внутри publication
                    source = "pub"
            if name == "sourceFields" and value is not MISSING:
                value = "есть" if value else '""'  # содержимое не печатаем (объём), только факт
            if value is not MISSING:
                axis_seen[name].append(service)
            forms[service][name] = (value, source)
            text = show(value)
            if source == "pub":
                text = "pub:" + text  # видно, что поле не верхним уровнем
            elif source == "top" and name in ("contentHash", "sourceFieldsHash"):
                text = "top:" + text
            cells.append(f"{text[:16]:>16}")
        print(f"{service:10} " + " ".join(cells))
        if service == "Query":
            query_axis = doc.get("modelEdition", MISSING)
        if service == "Command":
            command_axis = doc.get("modelEdition", MISSING)

    print(
        "документы замера (фиксированы, чтобы хеши сравнивались посимвольно): "
        + "; ".join(f"{s}={chosen.get(s, '—')}" for s in ("Command", "Query", "BCC"))
    )
    print(
        "источники значений: без префикса — верхний уровень detail; pub: — внутри publication "
        "(Command); «~» — ключа нет (НЕ НАБЛЮДАЕМ); \"\" — ключ есть, значение пусто; "
        "sourceFields: «есть» = непустой, \"\" = пустой"
    )

    # Одиночный документ не показателен для «поле опускается?» — урок @LM d1c314d6:
    # пусть прибор умеет считать серию (--sample=N).
    if sample > 0:
        print()
        print(f"ПО СЕРИИ: опускание ключей на выборке {sample} объектов по сервису:")
        for service, list_path, id_field in (
            ("Command", "/command-apis", "commandApiId"),
            ("Query", "/query-apis", "queryApiId"),
        ):
            listing, err = get_json(f"{list_path}?page=1&pageSize=100", key)
            if err is not None or not isinstance(listing, dict):
                print(f"  {service}: список недоступен ({err})")
                continue
            items = [it for it in (listing.get("items") or [])]
            items = items[:sample]
            stats = {name: {"null": 0, "value": 0, "absent": 0} for name in ("uriName", "noEndpointsReason")}
            for it in items:
                doc_id = it.get(id_field) or it.get("id")
                doc, derr = get_json(f"{list_path}/{doc_id}", key)
                if derr is not None or doc is None:
                    continue
                for name in stats:
                    if name not in doc:
                        stats[name]["absent"] += 1
                    elif doc[name] is None:
                        stats[name]["null"] += 1
                    else:
                        stats[name]["value"] += 1
            line = "; ".join(
                f"{name}: null={s['null']} значение={s['value']} ОТСУТСТВУЕТ={s['absent']}"
                for name, s in stats.items()
            )
            print(f"  {service} (объектов {len(items)}): {line}")
            if phase == "after":
                for name, s in stats.items():
                    if s["absent"] and s["value"] == 0 and s["null"] == 0:
                        problems.append(f"серия: {service}.{name} опускается ВСЕГДА ({s['absent']}/{len(items)})")
                    elif s["absent"] and s["value"] + s["null"]:
                        problems.append(
                            f"серия: {service}.{name} опускается НЕПОСТОЯННО ({s['absent']} из {len(items)}) — форма зависит от данных"
                        )

    # Критерий @AR 88b11504: formchina норма — top-level contentHash обязателен у всех пяти
    # (у Draft допустим null); publication.contentHash — ДОПОЛНИТЕЛЬНЫЙ снимок, его наличие
    # или отсутствие расхождением НЕ является. Режимы (LM be48a309): before — legacy, exit 0;
    # after — обязательные оси/валидность/единый источник, exit 1.
    REQUIRED_AFTER = ("modelEdition", "revision", "sourceFieldsHash")
    HASH_RE = re.compile(r"^[a-f0-9]{64}$")

    def form_of(service, name):
        return forms.get(service, {}).get(name, (MISSING, None))

    if phase == "after":
        for name in REQUIRED_AFTER:
            for service in ("Command", "Query"):
                value, _source = form_of(service, name)
                if value is MISSING:
                    problems.append(f"форма: {service}.{name} отсутствует — ось обязана быть")
                elif name == "modelEdition" and not (isinstance(value, str) and re.fullmatch(r"\d+\.\d+", value)):
                    problems.append(f"форма: {service}.modelEdition={value!r} — не MAJOR.MINOR")
                elif name == "revision" and not (isinstance(value, int) and value >= 1):
                    problems.append(f"форма: {service}.revision={value!r} — не int >= 1")
                elif name == "sourceFieldsHash" and value is not None and not (
                    isinstance(value, str) and HASH_RE.match(value)
                ):
                    # ADR-004: null = «аннотаций нет» — законно; красный только кривой хеш
                    problems.append(f"форма: {service}.sourceFieldsHash={value!r} — не 64 hex")
        # источник одного и того же поля обязан совпадать: top vs pub — это разные контракты
        # (для contentHash проверка снята @AR 88b11504: top обязателен, pub — не расхождение)
        for name in ("modelEdition", "revision", "sourceFieldsHash"):
            sources = {s: form_of(s, name)[1] for s in ("Command", "Query")}
            if len({v for v in sources.values() if v}) > 1:
                problems.append(f"форма: источник {name} различается по сервисам: {sources}")
        for service in ("Command", "Query"):
            value, source = form_of(service, "contentHash")
            if source != "top":
                problems.append(
                    f"форма: {service}.contentHash не на верхнем уровне ({'в publication' if source == 'pub' else 'отсутствует'}) — top-level обязателен по схемам"
                )
    elif phase == "before":
        # проверка «срез не legacy» по умолчанию выключена: после выкатки стенд обязан отдавать оси,
        # и before-срез тогда фиксирует «до миграции», а не «до выкатки». Включается --expect-legacy.
        expect_legacy = any(a == "--expect-legacy" for a in sys.argv[1:])
        if expect_legacy:
            for service in ("Command", "Query"):
                if service in axis_seen.get("modelEdition", []):
                    problems.append(f"{service} detail уже отдаёт modelEdition — стенд не на legacy-срезе?")

    bcc_ok = 0
    bcc_list_ok = 0
    bcc_rows = []
    for item in dtf_ctx:
        ctx = short_context(item["sourceRef"])
        doc, err = get_json(f"/bounded-contexts/{item['designId']}", key)
        if err is not None or doc is None:
            bcc_rows.append((ctx, "ERR", "", ""))
            continue
        src = doc.get("sourceFields") or {}
        detail_project = (src or {}).get("project") or ""
        # list-слой: id документа = designId (миграционные документы совпадают), но
        # list может считать project из fallback sourceRef.repository — берём как есть
        lp = list_project.get(doc.get("id")) or list_project.get(item["designId"]) or ""
        if detail_project:
            bcc_ok += 1
        if lp:
            bcc_list_ok += 1
        status = str(doc.get("status", "?"))
        # правило @AR 63a21a54 для BCC: sourceFields непуст + hash=null → КРАСНОЕ;
        # null при пустых sourceFields — легально; не 64-hex — красное
        sfh = doc.get("sourceFieldsHash", MISSING)
        if phase == "after":
            if sfh is MISSING:
                problems.append(f"форма bcc.{ctx}: sourceFieldsHash отсутствует (ключа нет)")
            elif sfh is None and src:
                problems.append(
                    f"форма bcc.{ctx}: sourceFields непуст ({len(src)} ключей), но sourceFieldsHash=null"
                )
            elif sfh is not None and not (isinstance(sfh, str) and re.fullmatch(r"[a-f0-9]{64}", sfh)):
                problems.append(f"форма bcc.{ctx}: sourceFieldsHash={show(sfh)[:12]} — не 64 hex")
            if doc.get("contentHash", MISSING) is MISSING:
                problems.append(f"форма bcc.{ctx}: contentHash отсутствует на верхнем уровне")
        bcc_rows.append((ctx, status, detail_project, lp))
    for ctx, status, detail_project, lp in bcc_rows:
        print(f"  {ctx:22} {status:10} detail.sourceFields.project={detail_project!r:8} list.project={lp!r}")
    print(f"  итог: detail.sourceFields.project непуст {bcc_ok}/{len(dtf_ctx)}, list.project непуст {bcc_list_ok}/{len(dtf_ctx)}")

    # 5 DTF-канвасов — вторая половина знаменателя (карта = 16 контекстов + 5 канвасов)
    print()
    print("BCC-канвасы DTF (вторая половина карты, @DO c303d42d / @LM 85814c83):")
    canvas_ok = 0
    canvas_red = 0
    for name, canvas_id in DTF_CANVASES.items():
        doc, err = get_json(f"/bounded-contexts/{canvas_id}", key)
        if err is not None or doc is None:
            print(f"  {name:22} (detail недоступен: {err})")
            continue
        src = doc.get("sourceFields") or {}
        sfh = doc.get("sourceFieldsHash", MISSING)
        status = str(doc.get("status", "?"))
        hash_shown = str(sfh)[:8] if isinstance(sfh, str) else show(sfh)
        me_c = doc.get("modelEdition", MISSING)
        rev_c = doc.get("revision", MISSING)
        print(
            f"  {name:22} {status:12} sourceFields={len(src)} ключей  sfHash={hash_shown}"
            f"  modelEdition={show(me_c)} revision={show(rev_c)}"
        )
        if phase == "after":
            if sfh is MISSING:
                problems.append(f"форма canvas.{name}: sourceFieldsHash отсутствует (ключа нет)")
                canvas_red += 1
            elif sfh is None and src:
                problems.append(
                    f"форма canvas.{name}: sourceFields непуст ({len(src)} ключей), но sourceFieldsHash=null"
                )
                canvas_red += 1
            elif sfh is not None and not (isinstance(sfh, str) and re.fullmatch(r"[a-f0-9]{64}", sfh)):
                problems.append(f"форма canvas.{name}: sourceFieldsHash={show(sfh)[:12]} — не 64 hex")
                canvas_red += 1
            else:
                canvas_ok += 1
    if phase == "after":
        print(f"  итог карты: 16 контекстов 03-ddd + 5 канвасов; канвасов чисто {canvas_ok}/{len(DTF_CANVASES)}")
    else:
        print(f"  (before: срез как есть, красных по канвасам не считаем)")

    print()
    summary_cmd = (
        f"COMMAND: Published {published}/14, uriName {uri_ok}/8, "
        f"noEndpointsReason {shells_ok}/4, Draft {len(draft_seen)}/14 (манифест)"
    )
    summary_bcc = f"BCC: project {bcc_ok}/{len(dtf_ctx)}"
    print(summary_cmd)
    print(summary_bcc)

    if published != expect_published:
        problems.append(f"Published={published}, ожидалось {expect_published} (фаза {phase})")
    if phase == "after":
        if uri_ok != 8:
            problems.append(f"uriName 8 ожидалось, получено {uri_ok}")
        if shells_ok != 4:
            problems.append(f"noEndpointsReason 4 ожидалось, получено {shells_ok}")
        if not DRAFT_CONTEXTS.issubset(draft_seen):
            problems.append(f"Draft манифеста не найден: {sorted(DRAFT_CONTEXTS - draft_seen)}")
        if bcc_ok != len(dtf_ctx):
            problems.append(f"BCC project {bcc_ok}/{len(dtf_ctx)} — ожидалось {len(dtf_ctx)}/{len(dtf_ctx)}")

    print()
    if save_path:
        payload = {
            "phase": phase,
            "savedAt": __import__("datetime").datetime.now(
                __import__("datetime").timezone.utc
            ).isoformat(),
            "command": snapshot_rows,
            "types": type_status,
            "bcc": [
                {"context": c, "status": s, "detailSourceFieldsProject": d, "listProject": l}
                for c, s, d, l in bcc_rows
            ],
        }
        try:
            with open(save_path, "w", encoding="utf-8") as fh:
                json.dump(payload, fh, ensure_ascii=False, indent=2)
            print(f"срез сохранён: {save_path}")
        except OSError as exc:
            problems.append(f"не удалось сохранить срез: {exc}")

    if problems:
        print(f"[exit 1] расхождения ({len(problems)}):")
        for p in problems:
            print(f"  - {p}")
        sys.exit(1)
    print("[exit 0] матрица совпала с ожиданиями @AR")
    sys.exit(0)


if __name__ == "__main__":
    main()


