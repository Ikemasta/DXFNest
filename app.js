"use strict";

const byId = id => document.getElementById(id);
const form = byId("settings");
const fileInput = byId("files");
const clearFiles = byId("clear-files");
const inputs = ["width", "height", "gap", "inset"].map(byId);
const run = byId("run");
const save = byId("save");
const saveRd = byId("save-rd");
const rdSettings = () => ({
  origin: byId("machine-origin").value,
  speed: byId("cut-speed").valueAsNumber,
  power: byId("cut-power").valueAsNumber,
  air: byId("air-assist").checked
});
const status = byId("status");
const sheet = byId("sheet-preview");
const size = byId("sheet-size");
const list = byId("parts");
const colors = ["#48b9a4", "#77a7ea", "#eab36f", "#d397dc", "#a9c770", "#e99489"];
const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const dimensions = (w, h) => `${format.format(w)} \u00d7 ${format.format(h)} mm`;
const parts = [];
const MAX_COPIES = 200;
let nextId = 0, busy = false;
let currentLayout;

function updateSaveButtons() {
  save.disabled = busy || !currentLayout;
  saveRd.disabled = save.disabled || !RuidaExport.settingsValid(rdSettings());
}

function svg(tag, attributes) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function outline(loops, color, title) {
  const d = loops.map(loop => `M${loop.map(p => `${p.x},${p.y}`).join(" L")} Z`).join(" ");
  const path = svg("path", { d, fill: color, "fill-rule": "evenodd", stroke: "#18353c", "stroke-width": "1", "vector-effect": "non-scaling-stroke" });
  if (title) {
    const label = svg("title", {});
    label.textContent = title;
    path.append(label);
  }
  return path;
}

function messages(id, entries) {
  const target = byId(id);
  target.replaceChildren(...entries.map(text => {
    const item = document.createElement("li");
    item.textContent = text;
    return item;
  }));
  target.hidden = !entries.length;
}

function renderSheet(placements = []) {
  const [w, h] = inputs.map(input => input.valueAsNumber);
  sheet.replaceChildren();
  if (inputs.slice(0, 2).some(input => !input.validity.valid)) {
    size.textContent = "Invalid sheet size";
    return;
  }
  size.textContent = dimensions(w, h);
  const pad = Math.max(w, h) * .025;
  sheet.setAttribute("viewBox", `${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}`);
  sheet.append(svg("rect", { width: w, height: h, fill: "#fff", stroke: "#35515a", "stroke-width": "1.5", "vector-effect": "non-scaling-stroke" }));
  for (const { x, y, shape, part } of placements) {
    const path = outline(shape.loops, part.color, `${part.name} | ${dimensions(shape.width, shape.height)} | ${shape.angle}\u00b0`);
    path.setAttribute("transform", `translate(${x} ${y})`);
    sheet.append(path);
  }
}

function invalidateLayout() {
  const [width, height, , inset] = inputs;
  inset.setCustomValidity(inset.valueAsNumber >= Math.min(width.valueAsNumber, height.valueAsNumber)
    ? "The inset must be smaller than both workspace dimensions." : "");
  currentLayout = undefined;
  updateSaveButtons();
  renderSheet();
  messages("unplaced", []);
  status.textContent = parts.length ? "Ready to nest. Set quantities and click Nest parts." : "Add DXF files to get started.";
}

function setBusy(value) {
  busy = value;
  fileInput.disabled = value;
  clearFiles.disabled = value || (!parts.length && byId("errors").hidden);
  for (const input of inputs) input.disabled = value;
  for (const control of list.querySelectorAll("input, button")) control.disabled = value;
  run.disabled = value || !parts.length;
  updateSaveButtons();
}

function partRow(part) {
  const row = document.createElement("li");
  row.className = "part";
  const pad = Math.max(part.width, part.height) * .1;
  const drawing = svg("svg", { viewBox: `${-pad} ${-pad} ${part.width + pad * 2} ${part.height + pad * 2}`, "aria-hidden": "true" });
  drawing.append(outline(part.loops, part.color));
  const info = document.createElement("div");
  const name = document.createElement("strong");
  name.className = "part-name";
  name.textContent = part.name;
  const measure = document.createElement("p");
  measure.className = "hint";
  measure.textContent = dimensions(part.width, part.height) + (part.unitless ? " (assumed)" : "");
  const remove = document.createElement("button");
  remove.className = "remove";
  remove.type = "button";
  remove.setAttribute("aria-label", `Remove ${part.name}`);
  remove.textContent = "Remove";
  remove.addEventListener("click", () => {
    parts.splice(parts.indexOf(part), 1);
    row.remove();
    setBusy(false);
    invalidateLayout();
  });
  info.append(name, measure, remove);
  const label = document.createElement("label");
  label.textContent = "Qty";
  const qty = document.createElement("input");
  qty.type = "number";
  qty.min = "0";
  qty.max = String(MAX_COPIES);
  qty.step = "1";
  qty.value = "1";
  qty.required = true;
  qty.setAttribute("aria-label", `Quantity for ${part.name}`);
  qty.addEventListener("input", invalidateLayout);
  part.input = qty;
  label.append(qty);
  row.append(drawing, info, label);
  return row;
}

clearFiles.addEventListener("click", () => {
  parts.length = 0;
  nextId = 0;
  fileInput.value = "";
  list.replaceChildren();
  messages("errors", []);
  invalidateLayout();
  setBusy(false);
  fileInput.focus();
});

fileInput.addEventListener("change", async () => {
  if (busy) return;
  const files = [...fileInput.files];
  if (!files.length) return;
  setBusy(true);
  fileInput.value = "";
  status.textContent = "Reading DXF files...";
  const errors = [];
  try {
    for (const file of files) {
      try {
        if (file.size > 10 * 1024 * 1024) throw new Error("File exceeds the 10 MB import limit.");
        const part = { ...Nesting.parseDxf(await file.text()), name: file.name, color: colors[nextId++ % colors.length] };
        parts.push(part);
        list.append(partRow(part));
      } catch (error) {
        errors.push(`${file.name}: ${error.message}`);
      }
    }
  } finally {
    messages("errors", errors);
    setBusy(false);
    invalidateLayout();
  }
});

form.addEventListener("input", invalidateLayout);
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (busy || !parts.length) return;
  if (parts.some(part => !part.input.reportValidity())) return;
  const requests = parts.map(part => ({ ...part, quantity: part.input.valueAsNumber })).filter(part => part.quantity > 0);
  const total = requests.reduce((count, part) => count + part.quantity, 0);
  if (!total || total > MAX_COPIES) {
    status.textContent = total ? `Reduce the total quantity to ${MAX_COPIES} copies or fewer.` : "Set at least one part quantity above zero.";
    return;
  }
  const [w, h, gap, inset] = inputs.map(input => input.valueAsNumber);
  currentLayout = undefined;
  setBusy(true);
  renderSheet();
  messages("unplaced", []);
  status.textContent = `Searching for a layout for ${total} ${total === 1 ? "copy" : "copies"}...`;
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const { placed, unplaced } = await Nesting.nest(requests, w, h, gap, inset);
    renderSheet(placed);
    if (placed.length) currentLayout = { width: w, height: h, placed };
    status.textContent = `${placed.length} of ${total} placed.${unplaced.length ? " Some copies did not fit in the layout found." : ""}`;
    messages("unplaced", unplaced.map(({ part, quantity }) => `${part.name}: ${quantity} not placed`));
  } catch (error) {
    status.textContent = `Nesting failed: ${error.message}`;
    console.error(error);
  } finally {
    setBusy(false);
  }
});

byId("rd-settings").addEventListener("input", updateSaveButtons);

function downloadLayout(extension, type, encode) {
  try {
    const url = URL.createObjectURL(new Blob([encode()], { type }));
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    const link = document.createElement("a");
    link.href = url;
    link.download = `nested-layout.${extension}`;
    link.click();
  } catch (error) {
    status.textContent = `${extension.toUpperCase()} export failed: ${error.message}`;
    console.error(error);
  }
}

save.addEventListener("click", () => {
  if (!save.disabled) downloadLayout("dxf", "application/dxf", () => Nesting.exportDxf(currentLayout));
});
saveRd.addEventListener("click", () => {
  if (!saveRd.disabled) downloadLayout("rd", "application/octet-stream", () => RuidaExport.encode(currentLayout, rdSettings()));
});

invalidateLayout();
