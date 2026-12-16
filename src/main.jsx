import React from "react";
import ReactDOM from "react-dom/client";
import LiveDma from "./canvases/LiveDma";
import { createLiveSession } from "./lib/live-session";
import "./index.css";

const session = createLiveSession();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <LiveDma apiOrigin={import.meta.env.VITE_DMA_LIVE_API_ORIGIN} session={session} />
  </React.StrictMode>,
);
