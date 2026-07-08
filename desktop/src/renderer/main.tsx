import React from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import { useAuthStore } from "./stores/auth";
import "./styles/global.css";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}

// 渲染前先恢复或创建个人版本地身份，避免个人版出现任何登录中间态。
useAuthStore.getState().hydrateFromStorage();
void useAuthStore.getState().ensureAuthenticated();

const root = createRoot(rootEl);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
