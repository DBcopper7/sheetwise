# Verification notes

Validation recorded on **4 December 2026**. All jobs, business names, and rates used for these checks were demonstration data.

## Automated checks

The final Node test run passed **28 tests** covering packing, quotations, input validation, local persistence, file exports, and the development server. The syntax check reported zero errors across nine JavaScript files, and the clean static build succeeded after the final interface fixes.

```sh
npm run check
npm test
npm run build
```

## Browser checks

Checked in Chrome at a **1,363 px desktop viewport** and in a **390 px iframe with a 375 CSS px content viewport**. The final narrow layout had no horizontal document overflow. No application-origin console errors were observed; browser-extension messages were excluded.

| Scenario | Observed result |
| --- | --- |
| Initial example | 46 pieces on 1 sheet, 78.5% utilization, ₹4,975 estimated quotation. |
| Change sheet price | Increasing ₹2,400 to ₹2,500 changed the quotation to ₹5,100. |
| Quotation preview | Showed the fictional business name `Sample Sign Studio`, the correct 46 pieces, and the updated total. |
| Increase quantity | Changing Main sign quantity from 2 to 12 produced 56 pieces across 3 sheets; selecting Sheet 03 worked, and CSV contained all 56 placements. |
| Oversized part | A Main sign width of 20,000 mm left 44 of 46 pieces placed and disabled quotation creation. |
| Invalid sheet | A sheet width of 0 displayed a validation banner and disabled save, exports, and quotation creation. |
| Save and reopen | Saving, reloading the page, and opening the saved job retained the ₹2,500 sheet price. |
| JSON round trip | Export and import restored the job; saving the imported job created a new local entry. |
| Piece inspection | Clicking a placed piece displayed its correct dimensions, including rotation. |
| Narrow quotation | The quotation preview was 359 px wide inside the 375 px content viewport. |

## Download checks

- **DXF:** parsed as AC1024, millimetre units (`$INSUNITS = 4`), with 47 entities: 46 parts and the stock outline. The `ezdxf` audit reported zero errors and zero repairs.
- **SVG:** physical dimensions were `2440mm × 1220mm`, with the matching viewBox.
- **CSV:** the initial example contained 46 placement rows; the expanded example contained 56.
- **Quotation HTML:** the downloaded quotation contained the updated ₹5,100 total.

Actual browser captures are included as `preview.jpg`, `mobile-layout.jpg`, and `mobile-quote.jpg` in this directory.

## Verification limits

The narrow layout check used an iframe, not a physical phone. Native print/PDF dialogs, other browser engines, CorelDRAW import on a production workstation, and physical cutting machines were not tested. DXF validation confirms file structure and dimensions; the export remains a rectangular planning layout, not a machine toolpath.
