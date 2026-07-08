/** @vitest-environment jsdom */

import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";

import ResourcesPage from "../src/renderer/pages/ResourcesPage";

describe("ResourcesPage", () => {
  afterEach(() => {
    cleanup();
  });

  it("aggregates personal resources and separates extension entry points", () => {
    render(
      <MemoryRouter>
        <ResourcesPage />
      </MemoryRouter>,
    );

    const page = screen.getByTestId("resources-page");

    expect(within(page).getByRole("heading", { name: "资源库" })).toBeTruthy();
    expect(screen.getByTestId("resource-link-learning").getAttribute("href")).toBe("/learning-inbox");
    expect(screen.getByTestId("resource-link-memory").getAttribute("href")).toBe("/memory");
    expect(screen.getByTestId("resource-link-files").getAttribute("href")).toBe("/files");
    expect(screen.getByTestId("resource-link-meetings").getAttribute("href")).toBe("/meetings");
    expect(screen.queryByTestId("resource-link-extensions")).toBeNull();

    const extensionPanel = screen.getByTestId("resources-extension-panel");
    expect(within(extensionPanel).getByRole("heading", { name: "扩展能力" })).toBeTruthy();
    expect(within(extensionPanel).getByTestId("resource-extension-tools").getAttribute("href")).toBe("/tools");
    expect(within(extensionPanel).getByTestId("resource-extension-mcp").getAttribute("href")).toBe("/mcp");
    expect(within(extensionPanel).getByTestId("resource-extension-skills").getAttribute("href")).toBe("/skills");
  });
});
