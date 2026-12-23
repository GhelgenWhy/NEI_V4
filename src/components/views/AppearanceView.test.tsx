import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../../App";
import { useAppearanceStore } from "../../state/appearanceStore";
import { useUiStore } from "../../state/uiStore";

describe("Appearance Page & Live Customization", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAppearanceStore.getState().resetAllDefaults();
    useUiStore.setState({
      activeSection: "appearance",
      theme: "dark",
      leftOpen: true,
      leftWidth: 220,
      rightOpen: true,
      rightWidth: 320,
      commandPaletteOpen: false,
      quickCaptureOpen: false,
      proposalsModalOpen: false,
      pendingProposalsCount: 0,
      vaultModalOpen: false,
      vaultInfo: null,
      vaultError: null,
      selectedEntityId: null,
      activeWorkspaceId: "default-global",
      focusRootId: null,
      focusLabel: null,
      graphNavStack: [],
      pendingRestoreViewport: null,
      dataVersion: 0,
    });
  });

  it("renders standalone Appearance page, switches presets, customizes tokens, imports JSON, and resets", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole("heading", { level: 1, name: "Appearance" })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Live preview" })).toBeInTheDocument();

    const presetRegion = screen.getByRole("region", { name: "Built-in theme presets" });

    // Switch to Midnight preset
    await user.click(within(presetRegion).getByRole("button", { name: /Midnight/i }));
    expect(document.documentElement.getAttribute("data-theme-preset")).toBe("midnight");

    // Switch to VS Code & DSH ported presets
    await user.click(within(presetRegion).getByRole("button", { name: /^Andromeda\b/i }));
    expect(document.documentElement.getAttribute("data-theme-preset")).toBe("andromeda");
    await user.click(within(presetRegion).getByRole("button", { name: /^Monokai\b/i }));
    expect(document.documentElement.getAttribute("data-theme-preset")).toBe("monokai");
    await user.click(within(presetRegion).getByRole("button", { name: /^DSH Default\b/i }));
    expect(document.documentElement.getAttribute("data-theme-preset")).toBe("dsh-default");
    await user.click(within(presetRegion).getByRole("button", { name: /^Claude Dark\b/i }));
    expect(document.documentElement.getAttribute("data-theme-preset")).toBe("claude-dark");

    // Switch to Light preset
    await user.click(within(presetRegion).getByRole("button", { name: /^Light\b/i }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(document.documentElement.getAttribute("data-theme-preset")).toBe("light");

    // Customize accent hex and entity color
    const accentHex = screen.getByLabelText("Accent hex");
    await user.clear(accentHex);
    await user.type(accentHex, "#1188ff");
    expect(useAppearanceStore.getState().config.palette.accent).toBe("#1188ff");

    // Customize node shape, edge style, and opacity
    await user.click(screen.getByRole("button", { name: "pill" }));
    expect(document.documentElement.style.getPropertyValue("--node-radius")).toBe("16px");

    await user.click(screen.getByRole("button", { name: "orthogonal" }));
    expect(useAppearanceStore.getState().config.edge.style).toBe("orthogonal");

    const opacitySlider = screen.getByLabelText("Edge opacity");
    fireEvent.change(opacitySlider, { target: { value: "0.55" } });
    expect(useAppearanceStore.getState().config.edge.opacity).toBe(0.55);

    const nearZoomSlider = screen.getByLabelText("Detailed card zoom threshold");
    fireEvent.change(nearZoomSlider, { target: { value: "1.4" } });
    expect(useAppearanceStore.getState().config.graph.nearZoomThreshold).toBe(1.4);

    // Import JSON validation + valid apply
    const jsonBox = screen.getByLabelText("Theme JSON input");
    await user.type(jsonBox, "invalid-json");
    await user.click(screen.getByRole("button", { name: "Apply JSON" }));
    expect(screen.getByRole("status")).toHaveTextContent(/Invalid JSON/i);

    const validJson = JSON.stringify({
      preset: "midnight",
      palette: { accent: "#22cc88" },
      edge: { style: "straight" },
    });
    fireEvent.change(jsonBox, { target: { value: validJson } });
    await user.click(screen.getByRole("button", { name: "Apply JSON" }));
    expect(useAppearanceStore.getState().config.palette.accent).toBe("#22cc88");
    expect(useAppearanceStore.getState().config.edge.style).toBe("straight");

    // Reset all defaults
    await user.click(screen.getByRole("button", { name: "Reset All Defaults" }));
    expect(useAppearanceStore.getState().config.preset).toBe("graphite");
    expect(useAppearanceStore.getState().config.edge.style).toBe("bezier");
  });
});
