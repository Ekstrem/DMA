import React from "react";
import ReactDOM from "react-dom/client";
import LiveDma from "./canvases/LiveDma";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <LiveDma apiOrigin={import.meta.env.VITE_DMA_LIVE_API_ORIGIN} />
  </React.StrictMode>,
);
