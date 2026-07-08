/** @vitest-environment jsdom */

import React from "react";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAuthStore } from "../src/renderer/stores/auth";

vi.mock("../src/renderer/components/TitleBar", () => ({
  default: () => React.createElement("div", { "data-testid": "mock-titlebar" }),
}));

describe("desktop personal local auth", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    useAuthStore.getState().clearSession();
  });

  afterEach(() => {
    cleanup();
  });

  it("creates an authenticated personal local session without cloud auth", async () => {
    const authenticated = await useAuthStore.getState().ensureAuthenticated();
    const state = useAuthStore.getState();

    expect(authenticated).toBe(true);
    expect(state.isAuthenticated).toBe(true);
    expect(state.session.user?.account).toBe("personal");
    expect(state.session.user?.displayName).toBe("个人用户");
    expect(state.session.user?.roles).toContain("personal");

    await expect(useAuthStore.getState().introspectSession()).resolves.toBe(true);
  });

  it("persists the current user avatar in the local auth session", async () => {
    await useAuthStore.getState().ensureAuthenticated();

    useAuthStore.getState().updateCurrentUserAvatar("data:image/png;base64,QUJD");

    expect(useAuthStore.getState().session.user?.avatarDataUrl).toBe("data:image/png;base64,QUJD");
    expect(localStorage.getItem("myclaw-personal-auth-session")).toContain("data:image/png;base64,QUJD");

    useAuthStore.getState().applyIntrospectResult({
      active: true,
      user: {
        account: "personal",
        displayName: "个人用户",
        roles: ["personal"],
      },
    });

    expect(useAuthStore.getState().session.user?.avatarDataUrl).toBe("data:image/png;base64,QUJD");
  });

  it("migrates a legacy desktop local session into the personal storage key", async () => {
    localStorage.setItem("myclaw-desktop-auth-session", JSON.stringify({
      accessToken: "guest-access-legacy",
      refreshToken: "guest-refresh-legacy",
      expiresIn: 60,
      loggedInAt: new Date().toISOString(),
      user: {
        account: "guest",
        displayName: "旧本地用户",
        roles: ["guest"],
        avatarDataUrl: "data:image/png;base64,TEVHQUNZ",
      },
    }));
    useAuthStore.getState().hydrateFromStorage(true);

    expect(useAuthStore.getState().session.user?.account).toBe("personal");
    expect(useAuthStore.getState().session.user?.avatarDataUrl).toBe("data:image/png;base64,TEVHQUNZ");
    expect(localStorage.getItem("myclaw-desktop-auth-session")).toBeNull();
    expect(localStorage.getItem("myclaw-personal-auth-session")).toContain("\"account\":\"personal\"");
  });
});
