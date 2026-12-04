# SheetWise

**Less sheet waste. Clearer quotations.**

SheetWise helps a print, signage, or fabrication shop plan rectangular pieces on stock sheets and turn that layout into an editable cost estimate. Enter the piece sizes and quantities, choose the sheet dimensions, and compare the material required before quoting a job.

![SheetWise layout planner and quotation workspace](docs/preview.jpg)

## Run it

Install **Node.js 22 or newer**, then:

```sh
git clone https://github.com/DBcopper7/sheetwise.git
cd sheetwise
npm start
```

Open **http://localhost:8080**. No dependency installation, API key, or build step is required.

If that port is in use, run `PORT=8081 npm start`. In Windows PowerShell, use `$env:PORT=8081; npm start`.

## Plan a job

1. Set the material, stock sheet width and height, and price per sheet.
2. Add the rectangular parts: a label, width, height, and quantity for each.
3. Set the edge margin and spacing between parts. Allow rotation when the material and design permit it.
4. Calculate the layout and inspect each sheet, including any pieces that could not fit.
5. Enter your shop's setup, machine, labour, design, markup, discount, and tax inputs to prepare the quotation.

All dimensions are in **millimetres**. Prices use **INR**. The included materials, prices, and example jobs are demonstration data—replace the rates with your supplier and shop costs. A tax percentage is an editable input; the app does not choose an applicable tax rate.

## Features

| Tool | What it does |
| --- | --- |
| Sheet layout | Places rectangular pieces across multiple sheets, respecting the edge margin, part spacing, and rotation settings. |
| Material summary | Shows the sheets required, placed pieces, unused area, and material utilization. |
| Unplaced-piece report | Identifies requested pieces that cannot fit or exceed the supported sheet limit. |
| Quotation builder | Adds configurable shop costs, markup, a discount, and optional tax. |
| Saved jobs | Keeps job inputs in the current browser so they can be loaded and recalculated. |
| JSON import/export | Transfers a job between browsers or keeps a file backup. |
| CSV export | Produces a placement cut list with spreadsheet-safe text fields. |
| DXF export | Exports a sheet and its placed rectangles in millimetres for layout review in CorelDRAW or CAD software. |
| SVG and print | Exports a vector sheet view and prepares a printable quotation. |

## How the calculation works

### Layout

The engine uses deterministic **MaxRects-style rectangular packing**, trying multiple placement orders and choosing the better result. This is a practical heuristic; it does not prove that a layout uses the mathematically smallest possible number of sheets.

The layout supports up to **40 part types, 500 total pieces, and 50 sheets**. A part can be rotated by 90° only when both the job and that part permit rotation. The gap is the minimum spacing between parts; the sheet margin is reserved separately.

Utilization is the sum of the placed rectangle areas divided by the full area of the sheets used. Margins, spacing, and remaining offcuts therefore count as unused area. An oversized or otherwise unplaced piece is reported rather than silently omitted.

### Quotation

The estimate starts with the whole sheets required by the layout:

```text
material = sheets used × price per sheet
machine = sheets used × minutes per sheet × price per minute
base cost = material + machine + setup + labour + design
subtotal = base cost + markup − discount
total = subtotal + tax
```

Markup applies to the base cost. The discount applies before tax and cannot reduce the subtotal below zero. Calculations round money to paise. Machine time is a configurable per-sheet estimate, so it should reflect your own process and machine.

## Scope

SheetWise arranges **rectangular bounding pieces**. It does not nest arbitrary letter shapes or artwork contours, generate a cutting sequence, set laser power, or produce machine-specific toolpaths. A DXF export is a dimensional layout for review and further preparation. Check the resulting dimensions and spacing in your normal production workflow.

Saved jobs use browser `localStorage`. There is no application server, account system, cloud synchronization, customer database, or multi-user workflow. Jobs remain in that browser profile and site address; export JSON before moving to another device or clearing browser data. The app does not send job details to an external service.

## Development

```sh
npm run check
npm test
npm run build
```

The 28 tests use Node's built-in test runner and cover packing, quotations, validation, persistence, exports, and the local server. GitHub Actions runs the syntax check, tests, and static build for pushes to `main` and for pull requests. See [verification notes](docs/TESTING.md) for the browser workflows and export checks completed for this release.

The optional build command copies only the static application assets into a clean `dist/` directory. The app uses standard HTML, CSS, browser JavaScript modules, and SVG; it has no runtime dependencies.

| File | Responsibility |
| --- | --- |
| `index.html`, `styles.css` | Responsive interface and controls |
| `src/app.js` | Job editing, layout rendering, and user actions |
| `src/engine.js` | Input validation, packing, estimates, and DXF output |
| `src/storage.js` | Local saved jobs, JSON, and CSV exports |
| `scripts/` | Local server, syntax checks, and static asset build |
| `tests/` | Automated regression tests |

### Static hosting

For GitHub Pages, choose **Settings → Pages → Deploy from a branch → main → / (root)** and save, following [GitHub's publishing-source guide](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site). All browser assets use relative paths, and the included `.nojekyll` file keeps the source static. Other static hosts can serve `dist/` after `npm run build`.

## Contributing

Useful additions include supplier-specific material libraries, explicit offcut reuse, more packing heuristics, and a separate authenticated team backend. For layout changes, include a small reproducible job and tests that check spacing, sheet bounds, and piece counts. Run the checks before submitting a pull request.

## License

[MIT](LICENSE) © 2026 DBcopper7.
