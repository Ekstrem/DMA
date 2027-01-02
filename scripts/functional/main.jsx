import React from "react";
import { createRoot } from "react-dom/client";
import { LiveDmaFrame, LiveDmaWorkspace } from "../../src/canvases/LiveDma.jsx";
import { documentId, readerForTransport } from "../../src/lib/live-dma-reader.js";
import { writerForTransport } from "../../src/lib/live-dma-writer.js";
import "../../src/index.css";
import { functionalTransport } from "./policy.mjs";

// This entry is never imported by src/main.jsx. No runtime switch in a deployed client.
const config = import.meta.env.DMA_INTERNAL_FUNCTIONAL;
if (import.meta.env.PROD && config && config.sha === import.meta.env.VITE_BUILD_SHA && window.top === window.self &&
    window.isSecureContext && !navigator.serviceWorker?.controller && location.href === `${config.origin}/DMA/`) {
  const transport = functionalTransport(config, location.href);
  const reader = readerForTransport(transport);
  const canWrite = Object.keys(config.drafts).length > 0;
  const commands = writerForTransport(transport, reader, canWrite);
  const writer = {
    execute(command) {
      const { action, kind, original } = command;
      if (action !== "save" || !original || config.drafts[kind] !== documentId(kind, original)) {
        throw new Error("В тестовом запуске разрешено только сохранение указанных одноразовых черновиков.");
      }
      return commands.execute(command);
    },
  };
  createRoot(document.getElementById("root")).render(
    <LiveDmaFrame>
      <div role="note" data-functional-e2e="dtf-test" className="bg-amber-400 px-4 py-3 text-sm font-bold">
        dtf-test · Функциональная проверка без входа · {canWrite ? "Только сохранение разрешённых черновиков" : "Без записи"}
      </div>
      <LiveDmaWorkspace user={{ name: "CI", canWrite }} reader={reader} writer={writer} />
    </LiveDmaFrame>,
  );
}
