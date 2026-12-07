import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import "./assets/fonts/vins-sans/vins-sans.css";
import "./App.css";

// The floating quick-capture box is a second webview on the same bundle; it
// loads only its own small chunk, never the whole app.
const windowKind = new URLSearchParams(window.location.search).get('window') === 'quick-capture' ? 'quick-capture' : 'main';
document.documentElement.dataset.caltempWindow = windowKind;

const Root = windowKind === 'quick-capture'
  ? lazy(() => import("./QuickCaptureWindow"))
  : lazy(() => import("./App"));

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      <Root />
    </Suspense>
  </React.StrictMode>,
);
