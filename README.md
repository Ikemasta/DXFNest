# DXF Sheet Nester

Open `index.html` in Edge, Chrome, or another modern browser. No installation, server, or internet connection is needed. Keep the HTML, CSS, and JavaScript files in the same folder.

1. Enter the machine workspace width and height, the minimum gap between parts, and the top/right inset, in millimeters. Set the inset to zero to align the layout flush to the top-right.
2. Select one or more DXF files. Each file is treated as one part. The list shows its outline and overall width and height. Set the quantity for each file; zero skips it.
3. Click **Nest parts**. The sheet preview shows the placed copies and lists any that were not placed. Hover over a part on the sheet to see its filename, dimensions, and rotation.
4. Click **Save DXF** to download `nested-layout.dxf`. It contains only placed outlines, including holes, on `PART_OUTLINES`. The workspace rectangle is shown only in the preview. Changing sheet settings or parts clears the layout; nest again before saving.

Click **Clear all files** to remove the imported parts and reset the preview without changing the sheet settings. The original DXF files are not deleted.

## Ruida RDC6442S

After nesting, verify the workspace dimensions, cut settings, and physical homing corner, then click **Save RD** to download `nested-layout.rd`. The homing corner defaults to Top-right. The experimental export uses absolute coordinates, cuts only placed outlines, and orders inner contours first. It targets a standard Cartesian, single-tube Ruida setup. The default 10 mm/s, 80% power (applied to both minimum and maximum on tube 1), and air assist on are editable, not recommendations for a given material or laser. The browser does not send the job to the machine.

The Ruida controller's [Back Position user parameter](https://www.manualslib.com/manual/3388162/Ruida-Technology-Rdc6442s-G.html?page=55) controls where the head parks after a job. To return to the point saved with the controller's **Origin** button instead of machine 0,0, select **Origin** (relative/user origin) rather than **Absolute Origin**. This is separate from the homing corner and does not require changing the exported layout.

Hardware compatibility is not verified. Before cutting, verify bounds and origin with a beam-disabled frame check following the machine's instructions. Confirm extraction separately from air assist. If the controller rejects or mispositions the RD file, import the outline-only DXF in millimeters into RDWorks or LightBurn using your existing device profile, verify absolute placement, set cut parameters there, and save the RD file from that software. DXF does not carry cut settings.

## DXF preparation

- Export an **ASCII DXF** with closed 2D cut contours in model space and the default +Z orientation. `LINE`, `ARC`, `CIRCLE`, `LWPOLYLINE`, and 2D `POLYLINE` are supported, including bulged segments. Endpoints of separate segments must meet. Flatten blocks and convert unsupported curves such as splines and ellipses to closed polylines before exporting. Annotations, hatches, and paper-space objects are ignored.
- Units are read from `$INSUNITS` and converted to millimeters. Unitless DXFs are assumed to be in millimeters.
- The tool checks the contours, not just their bounding rectangles. The search tries 0°, 90°, 180°, and 270° rotations and may miss arrangements that would fit. Parts are not placed inside holes. Curves are approximated within 0.05 mm and get extra clearance. At zero gap, the tool still keeps a tiny separation between parts.
- The DXF download uses closed polylines in millimeters and represents curves as straight segments. It is a CAD layout, not machine-ready output. The tool accepts up to 200 copies per run.

## Extract 4 mm plates from Inventor

1. Open the `.ipt` in Inventor. For STEP, start a new part and import the STEP as a multibody part, keeping the plates as separate solids.
2. In Inventor, open the **iLogic** browser, go to **External Rules**, and add `Export4mmPlates.iLogicVb` (or add this folder to the external rule directories).
3. Save the IPT if it hasn't been saved yet, then run **Export4mmPlates**. The rule saves DXFs and the report in a folder next to the IPT named after the file without its extension (for example, `BaseRev2.ipt` exports to `BaseRev2\`). Import the resulting DXFs into the nester.

The rule checks every solid body, regardless of its orientation. It writes one millimeter DXF per recognized plate (4.00 ± 0.05 mm), with the outer profile and holes as closed XY polylines. Curves are approximated to a 0.01 mm chord tolerance. The rule leaves the IPT unchanged, does not overwrite existing exports, and writes a report listing exported and skipped bodies.

Keep each plate as a separate solid. Bent pieces, fused plates, surface-only bodies, and bodies with bevels, blind holes, or unsupported side-wall geometry are not unfolded or split by this rule. Review the report and check the exported contours before cutting.
