import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Window } from "happy-dom";

let window;
let server;
let cacheDir;
let root;
let React;
let fields;
let Button;
let Slider;
let UIProvider;
let Portal;
const originalGlobals = new Map();

before(async () => {
  window = new Window({ url: "http://localhost/" });
  const globals = {
    window, document: window.document, navigator: window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const key of ["HTMLElement", "Element", "Node", "NodeFilter", "Document", "DOMRect", "HTMLInputElement", "HTMLButtonElement", "MutationObserver", "ResizeObserver", "IntersectionObserver", "KeyboardEvent", "MouseEvent", "Event", "CustomEvent", "InputEvent", "FocusEvent"]) globals[key] = window[key];
  for (const key of ["requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle"]) globals[key] = window[key].bind(window);
  for (const [key, value] of Object.entries(globals)) {
    originalGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  React = await import("react");
  const { createRoot } = await import("react-dom/client");
  ({ Portal } = await import("@fluentui/react-components"));
  const { createServer } = await import("vite");
  // Never let a test optimizer replace the running development server's cache.
  cacheDir = await mkdtemp(join(tmpdir(), "gfxutl-ui-test-"));
  server = await createServer({
    configFile: false,
    cacheDir,
    server: { middlewareMode: true, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
  });
  fields = await server.ssrLoadModule("/components/ui/fields.tsx");
  ({ Button } = await server.ssrLoadModule("/components/ui/button.tsx"));
  ({ Slider } = await server.ssrLoadModule("/components/ui/slider.tsx"));
  ({ UIProvider } = await server.ssrLoadModule("/components/ui/provider.tsx"));
  const style = window.document.createElement("style");
  style.textContent = (await readFile(new URL("../styles.css", import.meta.url), "utf8")).replace(/^@import[^;]+;/gm, "");
  window.document.head.append(style);
  const main = window.document.createElement("div");
  main.id = "main";
  window.document.body.append(main);
  root = createRoot(main);
});

after(async () => {
  if (root) await React.act(async () => root.unmount());
  await server?.close();
  await window?.happyDOM.abort();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  for (const [key, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

async function render(children) {
  await React.act(async () => root.render(React.createElement(UIProvider, null, children)));
}

async function inputValue(element, value) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set;
  await React.act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

test("Fluent portals inherit the theme without covering the editor viewport", async () => {
  await render(React.createElement(Portal, null, React.createElement("div", { id: "overlay-content" })));
  const provider = window.document.querySelector("#main > .app-provider");
  const portal = window.document.querySelector("[data-portal-node]");
  assert.ok(provider);
  assert.ok(portal?.contains(window.document.getElementById("overlay-content")));
  assert.equal(window.getComputedStyle(provider).height, "100%");
  assert.notEqual(window.getComputedStyle(portal).height, "100%");
  assert.notEqual(window.getComputedStyle(portal).width, "100%");
  assert.equal(provider.lang, "ja");
});

test("numeric inputs preserve zero, input refs, focus, and native change values", async () => {
  const ref = React.createRef();
  let nextValue;
  await render(React.createElement(fields.Input, { ref, type: "number", value: 0, name: "width", "aria-label": "Width", onChange: (event) => { nextValue = Number(event.target.value); } }));
  assert.equal(ref.current.tagName, "INPUT");
  assert.equal(ref.current.value, "0");
  assert.equal(ref.current.name, "width");
  ref.current.focus();
  assert.equal(window.document.activeElement, ref.current);
  await inputValue(ref.current, "1280");
  assert.equal(nextValue, 1280);
});

test("selects and textareas keep native refs, form semantics, and change handlers", async () => {
  const selectRef = React.createRef();
  const textareaRef = React.createRef();
  const changes = [];
  await render(React.createElement("form", null,
    React.createElement(fields.Select, { ref: selectRef, name: "format", defaultValue: "mp4", onChange: (event) => changes.push(event.target.value) },
      React.createElement("option", { value: "mp4" }, "MP4"), React.createElement("option", { value: "webm" }, "WebM")),
    React.createElement(fields.Textarea, { ref: textareaRef, name: "text", defaultValue: "first\nsecond", onChange: (event) => changes.push(event.target.value) }),
  ));
  assert.equal(selectRef.current.tagName, "SELECT");
  assert.equal(selectRef.current.value, "mp4");
  assert.equal(textareaRef.current.tagName, "TEXTAREA");
  assert.equal(textareaRef.current.value, "first\nsecond");
  await React.act(async () => {
    selectRef.current.value = "webm";
    selectRef.current.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await inputValue(textareaRef.current, "updated");
  assert.deepEqual(changes, ["webm", "updated"]);
});

test("Fluent checkboxes and sliders preserve editor values and native events", async () => {
  const changes = [];
  await render(React.createElement("div", null,
    React.createElement(fields.Checkbox, { defaultChecked: false, label: "Enabled", onChange: (event) => changes.push(event.target.checked) }),
    React.createElement(Slider, { defaultValue: -12, min: -60, max: 12, step: 0.5, "aria-label": "Gain", onChange: (event) => changes.push(Number(event.target.value)) }),
  ));
  const checkbox = window.document.querySelector('input[type="checkbox"]');
  const slider = window.document.querySelector('input[type="range"]');
  assert.equal(slider.value, "-12");
  assert.equal(slider.step, "0.5");
  await React.act(async () => checkbox.click());
  await inputValue(slider, "-6.5");
  assert.deepEqual(changes, [true, -6.5]);
});

test("action buttons do not submit forms implicitly and disabled actions stay disabled", async () => {
  let clicks = 0;
  let submits = 0;
  await render(React.createElement("form", { onSubmit: (event) => { event.preventDefault(); submits++; } },
    React.createElement(Button, { onClick: () => clicks++ }, "Action"),
    React.createElement(Button, { disabled: true, onClick: () => clicks++ }, "Disabled"),
    React.createElement(Button, { type: "submit" }, "Confirm"),
  ));
  const buttons = window.document.querySelectorAll("#main button");
  await React.act(async () => { buttons[0].click(); buttons[1].click(); });
  assert.equal(clicks, 1);
  assert.equal(submits, 0);
  await React.act(async () => buttons[2].click());
  assert.equal(submits, 1);
});

test("the transport exposes all eight actions without a fixed-width clipping region", async () => {
  const { TimelineTransport } = await server.ssrLoadModule("/components/timeline-transport.tsx");
  const calls = [];
  const props = {
    duration: 15, durationLabel: "00:00:15", playing: false, loopPlayback: false,
    onSeek: (value) => calls.push(["seek", value]),
    onNudge: (value) => calls.push(["nudge", value]),
    onTogglePlayback: () => calls.push(["play"]),
    onToggleLoop: () => calls.push(["loop"]),
    onPreviewAction: (value) => calls.push(["preview", value]),
  };
  await render(React.createElement(TimelineTransport, props, React.createElement("time", null, "00:00:00")));
  const pillStyle = window.getComputedStyle(window.document.querySelector('.timeline-transport-pill'));
  assert.equal(pillStyle.paddingLeft, "11px");
  assert.equal(pillStyle.paddingRight, "11px");
  const buttons = [...window.document.querySelectorAll('.timeline-transport-pill button')];
  assert.equal(buttons.length, 8);
  assert.ok(buttons.every((button) => button.getAttribute("aria-label") && button.querySelector("svg")));
  assert.ok(buttons.every((button) => window.getComputedStyle(button).minWidth === "28px"));
  await React.act(async () => buttons[0].focus());
  assert.equal(window.document.activeElement, buttons[0]);
  // Happy DOM has no :hover/:focus-within layout. Inspect the expansion rule
  // while exercising the actual controls and their focus/handlers below.
  const expansionRule = [...window.document.styleSheets].flatMap((sheet) => [...sheet.cssRules])
    .find((rule) => rule.selectorText?.includes(".timeline-transport-pill:focus-within .timeline-pill-expanded"));
  assert.equal(expansionRule.style.width, "max-content");
  assert.equal(expansionRule.style.opacity, "1");
  for (const button of buttons) await React.act(async () => button.click());
  assert.deepEqual(calls, [["seek", 0], ["nudge", -1], ["play"], ["nudge", 1], ["seek", 15], ["loop"], ["preview", "popout"], ["preview", "fullscreen"]]);
  await render(React.createElement(TimelineTransport, { ...props, playing: true, loopPlayback: true }, React.createElement("time", null, "00:00:01")));
  assert.ok(window.document.querySelector('button[aria-label="一時停止"]'));
  assert.equal(window.document.querySelector('button[aria-label="出力範囲をループ"]').getAttribute("aria-pressed"), "true");
});

test("the font combobox filters fonts and selects their stable IDs through its portal", async () => {
  const { FontPicker } = await server.ssrLoadModule("/components/font-picker.tsx");
  const changes = [];
  let opens = 0;
  const fonts = [
    { postscriptName: "Alpha-Regular", family: "Alpha", style: "Regular", source: "local" },
    { postscriptName: "Beta-Regular", family: "Beta", style: "Regular", source: "google" },
  ];
  await render(React.createElement(FontPicker, {
    fonts, value: "Alpha-Regular", onChange: (value) => changes.push(value),
    onOpen: () => opens++, loadPreview: async () => undefined,
  }));
  const combobox = window.document.querySelector('[role="combobox"]');
  assert.equal(combobox.value, "Alpha Regular");
  await React.act(async () => {
    combobox.focus();
    combobox.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  assert.equal(opens, 1);
  await inputValue(combobox, "Beta");
  assert.equal(window.document.querySelectorAll('[role="option"]').length, 1);
  const option = window.document.querySelector('[data-font-id="Beta-Regular"]');
  assert.ok(option.closest("[data-portal-node]"));
  await React.act(async () => option.click());
  assert.deepEqual(changes, ["Beta-Regular"]);
  assert.equal(combobox.getAttribute("aria-expanded"), "false");
});

test("preview tabs keep fixed positions, equal label metrics, and a separate close action", async () => {
  const { Tab, TabList } = await import("@fluentui/react-components");
  let closed = 0;
  function PreviewTabs() {
    const [selected, setSelected] = React.useState("inspector");
    const icon = React.createElement("svg", { viewBox: "0 0 16 16" });
    return React.createElement("section", { className: "preview-panel" },
      React.createElement(TabList, { className: "preview-tabs", size: "small", selectedValue: selected, onTabSelect: (_, data) => setSelected(data.value) },
        React.createElement("div", { className: "preview-tab-object preview-tab-composite" },
          React.createElement(Tab, { value: "inspector", icon, className: "preview-tab" }, "Inspector")),
        React.createElement("div", { className: "preview-tab-object preview-tab-camera" },
          React.createElement(Tab, { value: "camera", icon, className: "preview-tab" }, "Camera")),
        React.createElement("div", { className: "preview-tab-object" },
          React.createElement(Tab, { value: "clip", className: "preview-tab" }, "A long clip name.jpg"),
          React.createElement(Button, { size: "icon", variant: "ghost", "aria-label": "Close clip", onClick: () => closed++ }, "×")),
      ));
  }
  await render(React.createElement(PreviewTabs));
  const inspector = window.document.querySelector('.preview-tabs [value="inspector"]');
  const camera = window.document.querySelector('.preview-tabs [value="camera"]');
  const tabList = window.document.querySelector('.preview-tabs');
  assert.ok([...tabList.children].every((child) => child.matches('div.preview-tab-object')));
  const metrics = () => {
    assert.equal(window.getComputedStyle(inspector.parentElement).position, "sticky");
    assert.equal(window.getComputedStyle(inspector.parentElement).width, "108px");
    assert.equal(window.getComputedStyle(camera.parentElement).position, "sticky");
    assert.equal(window.getComputedStyle(camera.parentElement).left, "108px");
    for (const tab of window.document.querySelectorAll('.preview-tab[aria-selected="false"]')) {
      const label = tab.querySelector(".fui-Tab__content");
      const reserved = tab.querySelector(".fui-Tab__content--reserved-space");
      assert.equal(window.getComputedStyle(reserved).fontSize, window.getComputedStyle(label).fontSize);
      assert.equal(window.getComputedStyle(reserved).lineHeight, window.getComputedStyle(label).lineHeight);
      assert.equal(window.getComputedStyle(reserved).visibility, "hidden");
    }
  };
  metrics();
  await React.act(async () => camera.click());
  assert.equal(camera.getAttribute("aria-selected"), "true");
  metrics();
  const close = window.document.querySelector('[aria-label="Close clip"]');
  assert.equal(close.closest('[role="tab"]'), null);
  assert.equal(window.getComputedStyle(close).minWidth, "20px");
  await React.act(async () => close.click());
  assert.equal(closed, 1);
  assert.equal(camera.getAttribute("aria-selected"), "true");
});
