/**
 * Объекты-значения формы агрегата (FE-016, пожелание владельца 2026-12-10: сгруппировать по объекту
 * и редактировать в модальном окне).
 *
 * Канон не меняется: в API уходит `sourceProps` ТЕКСТОМ и `isRoot` (вердикт @AR e470a14a — `attributes[]`
 * не заполняем, разбивку подтверждает человек). Поэтому структура («имя + тип» на атрибут) живёт ТОЛЬКО
 * в форме, а текст собирается из неё детерминированно и разбирается обратно без потерь для своего же формата.
 *
 * Чего здесь НЕТ: разбивки свободного текста, который не похож на «имя: тип» — такой фрагмент остаётся
 * одной строкой как есть (не выдумываем типы).
 */

const uid = () => Math.random().toString(36).slice(2, 9);

/** «product: string, role: string» → [{name:'product',type:'string'}, …]. */
export function parseAttributes(props) {
  const text = String(props ?? "").trim();
  if (!text) return [];
  return text
    .split(/[,;]\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = part.match(/^([^:]+?)\s*:\s*(.+)$/);
      return m ? { _id: uid(), name: m[1].trim(), type: m[2].trim() } : { _id: uid(), name: part, type: "" };
    });
}

/** Атрибуты → текст для `sourceProps` (пустой тип не дописывается). */
export function attributesToText(attributes) {
  return (attributes ?? [])
    .filter((a) => String(a.name ?? "").trim())
    .map((a) => (String(a.type ?? "").trim() ? `${a.name.trim()}: ${a.type.trim()}` : a.name.trim()))
    .join(", ");
}

/** Приводит VO к структурированному виду: атрибуты из `attributes`, иначе разбираем `props`. */
export function normalizeVo(vo) {
  const attributes = Array.isArray(vo.attributes) && vo.attributes.length ? vo.attributes : parseAttributes(vo.props);
  return { ...vo, attributes, props: attributesToText(attributes) };
}

/** Пустой объект-значение для модального окна. */
export function emptyVo() {
  return { _id: uid(), name: "", isRoot: "Нет", attributes: [], props: "" };
}

/** Пустой атрибут (строка внутри модального окна). */
export function emptyAttribute() {
  return { _id: uid(), name: "", type: "" };
}
